package oauth

import (
	"context"
	"errors"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/session"
	"github.com/jackc/pgx/v5"
)

type Binding struct {
	ID         string     `json:"id"`
	Provider   string     `json:"provider"`
	CreatedAt  time.Time  `json:"created_at"`
	LastUsedAt *time.Time `json:"last_used_at"`
}

type Bindings struct {
	UserID       string              `json:"user_id"`
	Enabled      bool                `json:"enabled"`
	Binding      *Binding            `json:"binding"`
	Verification VerificationMethods `json:"verification"`
	QQ           *ProviderStatus     `json:"qq,omitempty"`
}

type ProviderStatus struct {
	Enabled bool     `json:"enabled"`
	Binding *Binding `json:"binding"`
}

func (s *Service) Bindings(ctx context.Context, token, user string) (Bindings, error) {
	digest, ok := session.Digest(token)
	if !ok {
		return Bindings{}, ErrSession
	}
	out := Bindings{Enabled: s.github.enabled()}
	var id, qqID *string
	var created, last, qqCreated, qqLast *time.Time
	err := s.pool.QueryRow(ctx, `SELECT u.id::text,b.id::text,b.created_at,b.last_used_at,q.id::text,q.created_at,q.last_used_at,
		$3 AND EXISTS (SELECT FROM passkey_credentials WHERE user_id=u.id AND rp_id=$4 AND revoked_at IS NULL),
		$5 AND EXISTS (SELECT FROM totp_credentials WHERE user_id=u.id AND confirmed_at IS NOT NULL)`+session.PrincipalSourceSQL+
		`LEFT JOIN oauth_bindings b ON b.user_id=u.id AND b.provider='github'
		LEFT JOIN oauth_bindings q ON q.user_id=u.id AND q.provider='qq'`+session.ActivePrincipalWhereSQL+` AND u.id=$2`,
		digest, user, s.methods.Passkey, s.rpID, s.methods.TOTP).Scan(&out.UserID, &id, &created, &last,
		&qqID, &qqCreated, &qqLast, &out.Verification.Passkey, &out.Verification.TOTP)
	if errors.Is(err, pgx.ErrNoRows) {
		return Bindings{}, ErrSession
	}
	if err != nil {
		return Bindings{}, auth.ErrUnavailable
	}
	if id != nil {
		out.Binding = &Binding{ID: *id, Provider: "github", CreatedAt: *created, LastUsedAt: last}
	}
	if enabled := s.qq.enabled(); enabled || qqID != nil {
		out.QQ = &ProviderStatus{Enabled: enabled}
		if qqID != nil {
			out.QQ.Binding = &Binding{ID: *qqID, Provider: "qq", CreatedAt: *qqCreated, LastUsedAt: qqLast}
		}
	}
	return out, nil
}

func (s *Service) manage(ctx context.Context, token, user, operation, unlinkID string, change func(pgx.Tx, string) (string, error)) (string, error) {
	digest, ok := session.Digest(token)
	if !ok {
		return "", ErrSession
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return "", auth.ErrUnavailable
	}
	defer tx.Rollback(context.Background())
	access, err := s.lockRecent(ctx, tx, digest, user)
	if err != nil {
		return "", err
	}
	effect, replacement := "bind", ""
	if unlinkID != "" {
		effect = "unbind"
	}
	if unlinkID != "" && access.bindingID == unlinkID {
		replacement, err = s.replaceSession(ctx, tx, access, operation, user)
	} else {
		err = session.ClaimOperation(ctx, tx, operation, "oauth_manage", nil)
	}
	if err != nil {
		return "", err
	}
	id, err := change(tx, access.sid)
	if err != nil {
		return "", err
	}
	_, err = tx.Exec(ctx, `INSERT INTO oauth_operation_effects(operation_id,actor_session_digest,binding_id,effect)
		VALUES ($1,$2,$3,$4)`, operation, digest, id, effect)
	if err != nil {
		return "", auth.ErrUnavailable
	}
	if err := access.checkTime(ctx, tx); err != nil {
		return "", err
	}
	if tx.Commit(ctx) != nil {
		return "", auth.ErrUnavailable
	}
	return replacement, nil
}

func (s *Service) bind(ctx context.Context, token, user, operation string, result, cookie []byte) error {
	_, err := s.manage(ctx, token, user, operation, "", func(tx pgx.Tx, sid string) (string, error) {
		var subject, id string
		// Let the unique constraints choose the winner before locking any competing result.
		// 先由唯一约束决定哪次绑定生效，再消费结果，避免并发确认相互等待。
		err := tx.QueryRow(ctx, `SELECT subject FROM oauth_flows WHERE result_digest=$1 AND browser_digest=$2
			AND client_id=$3 AND redirect_uri=$4 AND user_id=$5 AND session_id=$6 AND provider=$7 AND expires_at>clock_timestamp()`,
			result, cookie, s.app.ClientID, s.app.RedirectURL, user, sid, s.name).Scan(&subject)
		if errors.Is(err, pgx.ErrNoRows) {
			return "", ErrInvalid
		}
		if err != nil {
			return "", auth.ErrUnavailable
		}
		err = tx.QueryRow(ctx, `INSERT INTO oauth_bindings(user_id,provider,namespace,subject) VALUES ($1,$2,$3,$4)
			ON CONFLICT DO NOTHING RETURNING id::text`, user, s.name, s.namespace, subject).Scan(&id)
		if errors.Is(err, pgx.ErrNoRows) {
			return "", ErrConflict
		}
		if err != nil {
			return "", auth.ErrUnavailable
		}
		if err := consume(ctx, tx, result); err != nil {
			return "", err
		}
		// A different pending confirmation cannot replace this binding after a later unlink.
		// 其他待确认请求不能在本次绑定解除后继续生效。
		if _, err := tx.Exec(ctx, `DELETE FROM oauth_flows WHERE provider=$3 AND (user_id=$1 OR (client_id=$4 AND subject=$2))`,
			user, subject, s.name, s.app.ClientID); err != nil {
			return "", auth.ErrUnavailable
		}
		return id, nil
	})
	return err
}

func (s *Service) Unbind(ctx context.Context, token, user, bindingID, operation string) (string, error) {
	if !session.ValidOperationID(bindingID) || !session.ValidOperationID(operation) {
		return "", auth.ErrInvalidRequest
	}
	return s.manage(ctx, token, user, operation, bindingID, func(tx pgx.Tx, _ string) (string, error) {
		removed, err := session.RevokeOAuthBinding(ctx, tx, user, bindingID, s.name)
		if err != nil {
			return "", err
		}
		if !removed {
			return "", ErrConflict
		}
		return bindingID, nil
	})
}
