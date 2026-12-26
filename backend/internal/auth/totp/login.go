package totp

import (
	"context"
	"errors"
	"net/netip"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/account"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/ratelimit"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/session"
	"github.com/jackc/pgx/v5"
)

// Reserve before opening a verification transaction so a failed attempt still counts.
// 在验证事务外提交限流记录，验证失败不退还额度。
func (s *Service) reserve(ctx context.Context, kind, subject, ip string) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return auth.ErrUnavailable
	}
	defer tx.Rollback(context.Background())
	var now time.Time
	if tx.QueryRow(ctx, `SELECT clock_timestamp()`).Scan(&now) != nil {
		return auth.ErrUnavailable
	}
	charge := func(scope, value string, window time.Duration, limit int) error {
		start := now.UTC().Truncate(window)
		key := ratelimit.SubjectDigest(s.rateKey, scope, value)
		count, end, err := ratelimit.Count(ctx, tx, scope, key, now, start, start.Add(window), limit, false)
		if err != nil {
			return auth.ErrUnavailable
		}
		if count > limit {
			return &ratelimit.Error{RetryAfterSeconds: int((end.Sub(now) + time.Second - 1) / time.Second)}
		}
		return nil
	}
	if ip != "" {
		err = charge("totp_ip", ip, time.Minute, 30)
	}
	if err == nil {
		err = charge("totp_"+kind, subject, time.Minute, 6)
	}
	if err == nil {
		err = charge("totp_"+kind+"_hour", subject, time.Hour, 30)
	}
	if errors.Is(err, auth.ErrUnavailable) || tx.Commit(ctx) != nil {
		return auth.ErrUnavailable
	}
	return err
}

func (s *Service) Login(ctx context.Context, email, code, operation string, ip netip.Addr) (string, auth.Identity, error) {
	if len(s.key) != 32 || s.pool == nil {
		return "", auth.Identity{}, auth.ErrUnavailable
	}
	email, err := account.NormalizeEmail(email)
	if err != nil || !ValidCode(code) || !session.ValidOperationID(operation) || !ip.IsValid() {
		return "", auth.Identity{}, auth.ErrInvalidRequest
	}
	ip = ip.Unmap()
	if ip.Is6() {
		ip = netip.PrefixFrom(ip, 64).Masked().Addr()
	}
	if err := s.reserve(ctx, "login", email, ip.String()); err != nil {
		return "", auth.Identity{}, err
	}
	token, digest, err := session.NewToken()
	if err != nil {
		return "", auth.Identity{}, err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return "", auth.Identity{}, auth.ErrUnavailable
	}
	defer tx.Rollback(context.Background())
	if err := session.ClaimOperation(ctx, tx, operation, "verify", digest[:]); err != nil {
		return "", auth.Identity{}, err
	}
	var id auth.Identity
	err = tx.QueryRow(ctx, `SELECT u.id::text,u.login_name,u.display_name,`+session.ProfileSetupRequiredSQL+` FROM users u WHERE u.email=$1 AND u.status='active' FOR SHARE OF u`, email).Scan(&id.UserID, &id.LoginName, &id.DisplayName, &id.ProfileSetupRequired)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", auth.Identity{}, ErrInvalidCode
	}
	if err != nil {
		return "", auth.Identity{}, auth.ErrUnavailable
	}
	if _, err := Accept(ctx, tx, s.key, id.UserID, code, false); err != nil {
		if errors.Is(err, ErrNotReady) {
			err = ErrInvalidCode
		}
		return "", auth.Identity{}, err
	}
	// Never populate the independent recent-email proof for a TOTP session.
	// 动态码会话不产生近期邮箱验证记录。
	_, err = tx.Exec(ctx, `INSERT INTO sessions(session_digest,user_id,expires_at,authentication_method) VALUES($1,$2,clock_timestamp()+make_interval(secs=>$3),'totp')`, digest[:], id.UserID, s.ttl.Seconds())
	if err != nil || tx.Commit(ctx) != nil {
		return "", auth.Identity{}, auth.ErrUnavailable
	}
	return token, id, nil
}
