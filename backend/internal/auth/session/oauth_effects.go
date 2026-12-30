package session

import (
	"context"
	"errors"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth"
	"github.com/jackc/pgx/v5"
)

// RevokeOAuthBinding excludes new sessions before revoking the ones derived from this exact binding.
// 先阻止凭这条绑定创建新会话，再撤销此前通过它登录的会话。
func RevokeOAuthBinding(ctx context.Context, tx pgx.Tx, user, id, provider string) (bool, error) {
	tag, err := tx.Exec(ctx, `SELECT FROM oauth_bindings WHERE id=$1 AND user_id=$2 AND provider=$3 FOR UPDATE`, id, user, provider)
	if err != nil {
		return false, auth.ErrUnavailable
	}
	if tag.RowsAffected() == 0 {
		return false, nil
	}
	if _, err := tx.Exec(ctx, `UPDATE sessions SET revoked_at=clock_timestamp()
		WHERE oauth_binding_id=$1 AND revoked_at IS NULL`, id); err != nil {
		return false, auth.ErrUnavailable
	}
	if _, err := tx.Exec(ctx, `DELETE FROM oauth_bindings WHERE id=$1`, id); err != nil {
		return false, auth.ErrUnavailable
	}
	return true, nil
}

func abandonOAuthEffect(ctx context.Context, tx pgx.Tx, operation, token string) error {
	digest, ok := Digest(token)
	if !ok {
		return auth.ErrInvalidRequest
	}
	var binding, effect string
	var user, provider *string
	err := tx.QueryRow(ctx, `SELECT e.binding_id::text,e.effect,b.user_id::text,b.provider
		FROM oauth_operation_effects e LEFT JOIN oauth_bindings b ON b.id=e.binding_id
		WHERE e.operation_id=$1 AND e.actor_session_digest=$2`, operation, digest).Scan(&binding, &effect, &user, &provider)
	if errors.Is(err, pgx.ErrNoRows) {
		return auth.ErrInvalidRequest
	}
	if err != nil {
		return auth.ErrUnavailable
	}
	// Never restore an unlink or remove a later binding for the same external account.
	// 不恢复已解除的绑定，也不删除同一外部账户之后建立的新绑定。
	if effect == "bind" && user != nil {
		_, err = RevokeOAuthBinding(ctx, tx, *user, binding, *provider)
	}
	return err
}
