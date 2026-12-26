package totp

import (
	"context"
	"crypto/sha256"
	"errors"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/session"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/config"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	ErrInvalidCode = errors.New("invalid_or_expired_code")
	ErrNotReady    = errors.New("totp_not_ready")
	ErrConflict    = errors.New("totp_conflict")
	ErrRecent      = errors.New("recent_otp_required")
	ErrSession     = errors.New("authentication_required")
)

type Service struct {
	pool         *pgxpool.Pool
	key, rateKey []byte
	recent, ttl  time.Duration
}

func New(pool *pgxpool.Pool, cfg *config.Config) *Service {
	return &Service{pool: pool, key: cfg.TOTPEncryptionKey, rateKey: cfg.RateLimitHMACKey, recent: cfg.Passkeys.RecentOTP, ttl: cfg.SessionTTL}
}

type Status struct {
	Enabled bool `json:"enabled"`
	Bound   bool `json:"bound"`
	Ready   bool `json:"high_risk_ready"`
}

type Setup struct {
	Secret string `json:"secret"`
	URI    string `json:"uri"`
}

func (s *Service) Status(ctx context.Context, token, expected string) (Status, error) {
	out := Status{Enabled: len(s.key) == 32}
	digest, ok := session.Digest(token)
	if !ok {
		return Status{}, ErrSession
	}
	err := s.pool.QueryRow(ctx, `SELECT c.confirmed_at IS NOT NULL, COALESCE(c.confirmed_at <= clock_timestamp()-interval '24 hours',false)`+session.PrincipalSourceSQL+
		`LEFT JOIN totp_credentials c ON c.user_id=u.id`+session.ActivePrincipalWhereSQL+` AND u.id=$2`, digest, expected).Scan(&out.Bound, &out.Ready)
	if errors.Is(err, pgx.ErrNoRows) {
		return Status{}, ErrSession
	}
	if err != nil {
		return Status{}, auth.ErrUnavailable
	}
	return out, nil
}

func (s *Service) manage(ctx context.Context, token, expected string, change func(pgx.Tx, string, string) error) error {
	digest, ok := session.Digest(token)
	if !ok {
		return ErrSession
	}
	if len(s.key) != 32 {
		return auth.ErrUnavailable
	}
	current, err := session.NewSessions(s.pool, s.ttl).ResolvePrincipal(ctx, token)
	if err != nil {
		return err
	}
	if current == nil || current.UserID != expected {
		return ErrSession
	}
	if err := s.reserve(ctx, "manage", expected, ""); err != nil {
		return err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return auth.ErrUnavailable
	}
	defer tx.Rollback(context.Background())
	owner, err := session.LockPrincipal(ctx, tx, digest)
	if err != nil {
		return err
	}
	if owner == nil || owner.UserID != expected {
		return ErrSession
	}
	var sid, label string
	var fresh bool
	check := func() error {
		err := tx.QueryRow(ctx, `SELECT s.id::text,u.login_name, COALESCE(s.authentication_method='email_otp' AND s.otp_verified_at<=clock_timestamp()
			AND s.otp_verified_at>clock_timestamp()-make_interval(secs=>$2),false)`+session.PrincipalSourceSQL+session.ActivePrincipalWhereSQL, digest, s.recent.Seconds()).Scan(&sid, &label, &fresh)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrSession
		}
		if err != nil {
			return auth.ErrUnavailable
		}
		if !fresh {
			return ErrRecent
		}
		return nil
	}
	if err := check(); err != nil {
		return err
	}
	if err := change(tx, sid, label); err != nil {
		return err
	}
	if err := check(); err != nil {
		return err
	}
	if tx.Commit(ctx) != nil {
		return auth.ErrUnavailable
	}
	return nil
}

func (s *Service) Setup(ctx context.Context, token, user string) (Setup, error) {
	var out Setup
	err := s.manage(ctx, token, user, func(tx pgx.Tx, sid, label string) error {
		if len(label) > 64 {
			label = user
		}
		setup, sealed, err := setupSecret(s.key, user, label)
		if err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, `INSERT INTO totp_credentials(user_id,sealed_secret,setup_session_id) VALUES($1,$2,$3)
			ON CONFLICT(user_id) DO UPDATE SET id=excluded.id,sealed_secret=excluded.sealed_secret,setup_session_id=excluded.setup_session_id,created_at=clock_timestamp()
			WHERE totp_credentials.confirmed_at IS NULL`, user, sealed, sid)
		if err != nil {
			return auth.ErrUnavailable
		}
		if tag.RowsAffected() != 1 {
			return ErrConflict
		}
		out = setup
		return nil
	})
	if err != nil {
		return Setup{}, err
	}
	return out, nil
}

func (s *Service) Confirm(ctx context.Context, token, user, code string) ([]string, error) {
	if !ValidCode(code) {
		return nil, ErrInvalidCode
	}
	var result []string
	err := s.manage(ctx, token, user, func(tx pgx.Tx, sid, _ string) error {
		var sealed []byte
		var now time.Time
		err := tx.QueryRow(ctx, `SELECT sealed_secret,clock_timestamp() FROM totp_credentials WHERE user_id=$1 AND setup_session_id=$2
			AND confirmed_at IS NULL AND created_at>clock_timestamp()-interval '10 minutes' FOR UPDATE`, user, sid).Scan(&sealed, &now)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrConflict
		}
		if err != nil {
			return auth.ErrUnavailable
		}
		step, err := verify(s.key, sealed, user, code, 0, now)
		if err != nil {
			return err
		}
		codes, digests := recoveryCodes()
		_, err = tx.Exec(ctx, `UPDATE totp_credentials SET setup_session_id=NULL,confirmed_at=clock_timestamp(),last_step=$2,recovery_digests=$3 WHERE user_id=$1`, user, step, digests)
		if err != nil {
			return auth.ErrUnavailable
		}
		result = codes
		return nil
	})
	if err != nil {
		return nil, err
	}
	return result, nil
}

func (s *Service) Disable(ctx context.Context, token, user, code string) error {
	return s.manage(ctx, token, user, func(tx pgx.Tx, _, _ string) error {
		var recovery []byte
		switch {
		case ValidCode(code):
			if _, err := Accept(ctx, tx, s.key, user, code, false); err != nil {
				return err
			}
		case len(code) == 20:
			digest := sha256.Sum256([]byte(code))
			recovery = digest[:]
		default:
			return ErrInvalidCode
		}
		tag, err := tx.Exec(ctx, `DELETE FROM totp_credentials WHERE user_id=$1 AND confirmed_at IS NOT NULL AND ($2::bytea IS NULL OR $2=ANY(recovery_digests))`, user, recovery)
		if err != nil {
			return auth.ErrUnavailable
		}
		if tag.RowsAffected() != 1 {
			return ErrInvalidCode
		}
		_, err = tx.Exec(ctx, `UPDATE sessions SET revoked_at=clock_timestamp() WHERE user_id=$1 AND authentication_method='totp' AND revoked_at IS NULL`, user)
		if err != nil {
			return auth.ErrUnavailable
		}
		return nil
	})
}

// Accept serializes all uses of a credential, including login and action proofs.
// 登录和操作证明共用时间步，锁定凭据后再核对数据库时间。
func Accept(ctx context.Context, tx pgx.Tx, key []byte, user, code string, highRisk bool) (string, error) {
	var id string
	var sealed []byte
	var last int64
	var confirmed, now time.Time
	err := tx.QueryRow(ctx, `SELECT id::text,sealed_secret,last_step,confirmed_at FROM totp_credentials WHERE user_id=$1 AND confirmed_at IS NOT NULL FOR UPDATE`, user).Scan(&id, &sealed, &last, &confirmed)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotReady
	}
	if err != nil || tx.QueryRow(ctx, `SELECT clock_timestamp()`).Scan(&now) != nil {
		return "", auth.ErrUnavailable
	}
	if highRisk && now.Sub(confirmed) < 24*time.Hour {
		return "", ErrNotReady
	}
	step, err := verify(key, sealed, user, code, last, now)
	if err != nil {
		return "", err
	}
	if _, err := tx.Exec(ctx, `UPDATE totp_credentials SET last_step=$2 WHERE user_id=$1`, user, step); err != nil {
		return "", auth.ErrUnavailable
	}
	return id, nil
}
