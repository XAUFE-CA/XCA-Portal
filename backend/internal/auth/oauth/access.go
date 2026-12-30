package oauth

import (
	"context"
	"encoding/hex"
	"errors"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/session"
	"github.com/jackc/pgx/v5"
)

type managementAccess struct {
	sid, method, email            string
	githubSession                 bool
	expires, deadline, verifiedAt time.Time
}

// A GitHub login cannot authorize its own removal. Only independent factors establish freshness.
// GitHub 登录本身不能授权解绑，只有独立凭据可以证明近期验证。
func (s *Service) lockRecent(ctx context.Context, tx pgx.Tx, digest []byte, user string) (managementAccess, error) {
	var access managementAccess
	owner, err := session.LockPrincipal(ctx, tx, digest)
	if err != nil {
		return access, err
	}
	if owner == nil || owner.UserID != user {
		return access, ErrSession
	}
	var now time.Time
	var verified *time.Time
	err = tx.QueryRow(ctx, `SELECT s.id::text,s.oauth_binding_id IS NOT NULL,s.expires_at,u.email,clock_timestamp(),
		CASE WHEN s.authentication_method='email_otp' THEN s.otp_verified_at
		WHEN s.authentication_method='totp' AND $2 AND EXISTS (SELECT FROM totp_credentials c
			WHERE c.user_id=u.id AND c.confirmed_at<=s.created_at FOR SHARE) THEN s.created_at
		WHEN s.authentication_method='passkey' AND $3 AND EXISTS (SELECT FROM passkey_credentials c
			WHERE c.user_id=u.id AND c.rp_id=$4 AND c.revoked_at IS NULL AND c.created_at<=s.created_at FOR SHARE)
			AND NOT EXISTS (SELECT FROM passkey_credentials c WHERE c.user_id=u.id AND c.rp_id=$4
				AND c.revoked_at>=s.created_at) THEN s.created_at END`+session.PrincipalSourceSQL+session.ActivePrincipalWhereSQL,
		digest, s.methods.TOTP, s.methods.Passkey, s.rpID).Scan(&access.sid, &access.githubSession, &access.expires, &access.email, &now, &verified)
	if errors.Is(err, pgx.ErrNoRows) {
		return access, ErrSession
	}
	if err != nil {
		return access, auth.ErrUnavailable
	}
	if verified != nil && !verified.After(now) && verified.After(now.Add(-s.recent)) {
		access.deadline = verified.Add(s.recent)
		return access, nil
	}
	if s.proof == nil {
		return access, ErrRecent
	}
	target := s.target(digest, user, access.email)
	err = tx.QueryRow(ctx, `SELECT g.expires_at,(g.session_data->>'verified_at')::timestamptz,CASE WHEN g.verified_by_otp THEN 'email_otp'
		WHEN g.credential_id IS NOT NULL THEN 'passkey' ELSE 'totp' END FROM passkey_step_up g
		WHERE g.flow_id=$1 AND g.session_id=$2 AND g.user_id=$3 AND g.purpose='github_manage'
		AND g.rp_id=$4 AND g.origin=$5 AND g.operation_target=$6 AND g.expires_at>clock_timestamp()
		AND (g.verified_by_otp OR ($7 AND EXISTS (SELECT FROM passkey_credentials c WHERE c.id=g.credential_id
			AND c.user_id=g.user_id AND c.rp_id=g.rp_id AND c.revoked_at IS NULL FOR SHARE))
			OR ($8 AND EXISTS (SELECT FROM totp_credentials c WHERE c.id=g.totp_id
			AND c.user_id=g.user_id AND c.confirmed_at IS NOT NULL FOR SHARE))) FOR SHARE OF g`,
		s.proof, access.sid, user, s.rpID, s.origin, hex.EncodeToString(target[:]), s.methods.Passkey, s.methods.TOTP).Scan(&access.deadline, &access.verifiedAt, &access.method)
	if errors.Is(err, pgx.ErrNoRows) {
		return access, ErrRecent
	}
	if err != nil {
		return access, auth.ErrUnavailable
	}
	if limit := access.verifiedAt.Add(s.recent); limit.Before(access.deadline) {
		access.deadline = limit
	}
	return access, access.checkTime(ctx, tx)
}

// Principal and factor rows remain locked; elapsed time must still be checked after any wait.
// 已锁定账户、会话和验证凭据，等待其他写入后仍须复核有效期。
func (a managementAccess) checkTime(ctx context.Context, tx pgx.Tx) error {
	var now time.Time
	if err := tx.QueryRow(ctx, `SELECT clock_timestamp()`).Scan(&now); err != nil {
		return auth.ErrUnavailable
	}
	if !a.expires.After(now) {
		return ErrSession
	}
	if a.verifiedAt.After(now) || !a.deadline.After(now) {
		return ErrRecent
	}
	return nil
}

// Replace only the reauthenticated browser's session, without extending its lifetime or granting recent email privileges.
// 只为重新验证的浏览器签发替代会话，不延长原有效期，也不授予近期邮箱验证权限。
func (s *Service) replaceSession(ctx context.Context, tx pgx.Tx, a managementAccess, operation, user string) (string, error) {
	token, digest, err := session.NewToken()
	if err != nil {
		return "", err
	}
	if err := session.ClaimOperation(ctx, tx, operation, "verify", digest[:]); err != nil {
		return "", err
	}
	target := s.target(digest[:], user, a.email)
	tag, err := tx.Exec(ctx, `WITH replacement AS (
		INSERT INTO sessions(session_digest,user_id,expires_at,authentication_method,created_at)
		SELECT $1,$2,$3,$4,$5 WHERE $3::timestamptz>clock_timestamp() RETURNING id
	) UPDATE passkey_step_up SET session_id=replacement.id,operation_target=$6 FROM replacement
		WHERE flow_id=$7 AND session_id=$8 AND purpose='github_manage'`,
		digest[:], user, a.expires, a.method, a.verifiedAt, hex.EncodeToString(target[:]), s.proof, a.sid)
	if err != nil {
		return "", auth.ErrUnavailable
	}
	if tag.RowsAffected() != 1 {
		return "", ErrSession
	}
	return token, nil
}
