package oauth

import (
	"context"
	"errors"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/session"
	"github.com/jackc/pgx/v5"
)

// Recheck expiry after any lock wait and consume in the same transaction as the mutation.
// 等待数据库锁后复核有效期，流程消费与身份变更在同一事务内完成。
func consume(ctx context.Context, tx pgx.Tx, result []byte) error {
	tag, err := tx.Exec(ctx, `DELETE FROM oauth_flows WHERE result_digest=$1 AND expires_at>clock_timestamp()`, result)
	if err != nil {
		return auth.ErrUnavailable
	}
	if tag.RowsAffected() != 1 {
		return ErrInvalid
	}
	return nil
}

func (s *Service) login(ctx context.Context, operation string, result, cookie []byte) (string, auth.Identity, error) {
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
	var binding string
	err = tx.QueryRow(ctx, `SELECT binding_id::text FROM oauth_flows WHERE result_digest=$1 AND browser_digest=$2
		AND client_id=$3 AND redirect_uri=$4 AND provider=$5 AND user_id IS NULL AND binding_id IS NOT NULL
		AND expires_at>clock_timestamp() FOR UPDATE`, result, cookie, s.app.ClientID, s.app.RedirectURL, s.name).Scan(&binding)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", auth.Identity{}, ErrInvalid
	}
	if err != nil {
		return "", auth.Identity{}, auth.ErrUnavailable
	}
	var id auth.Identity
	err = tx.QueryRow(ctx, `SELECT u.id::text,u.login_name,`+session.ProfileSetupRequiredSQL+`
		FROM users u JOIN oauth_bindings b ON u.id=b.user_id WHERE b.id=$1 AND b.provider=$2 AND b.namespace=$3
		AND u.status='active' FOR SHARE OF u`, binding, s.name, s.namespace).Scan(&id.UserID, &id.LoginName, &id.ProfileSetupRequired)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", auth.Identity{}, ErrInvalid
	}
	if err != nil {
		return "", auth.Identity{}, auth.ErrUnavailable
	}
	tag, err := tx.Exec(ctx, `UPDATE oauth_bindings SET last_used_at=clock_timestamp() WHERE id=$1 AND user_id=$2`, binding, id.UserID)
	if err != nil {
		return "", auth.Identity{}, auth.ErrUnavailable
	}
	if tag.RowsAffected() != 1 {
		return "", auth.Identity{}, ErrInvalid
	}
	_, err = tx.Exec(ctx, `INSERT INTO sessions(session_digest,user_id,expires_at,authentication_method,oauth_binding_id)
		VALUES ($1,$2,clock_timestamp()+make_interval(secs=>$3),$4,$5)`, digest[:], id.UserID, s.ttl.Seconds(), "oauth_"+s.name, binding)
	if err != nil {
		return "", auth.Identity{}, auth.ErrUnavailable
	}
	if err := consume(ctx, tx, result); err != nil {
		return "", auth.Identity{}, err
	}
	if tx.Commit(ctx) != nil {
		return "", auth.Identity{}, auth.ErrUnavailable
	}
	return token, id, nil
}
