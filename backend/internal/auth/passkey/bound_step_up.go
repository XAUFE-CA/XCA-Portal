package passkey

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/session"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/totp"
	"github.com/go-webauthn/webauthn/protocol"
	"github.com/jackc/pgx/v5"
)

// ValidStepUpID checks the wire encoding before looking up an intent or waiting for locks.
// ValidStepUpID 在查询操作目标或等待数据库锁之前检查证明标识的编码。
func ValidStepUpID(encoded string) bool {
	_, err := decodeStepUpID(encoded)
	return err == nil
}

var ErrPasskeyRequired = errors.New("passkey_required")

const totpProof = "totp_proof"
const adminEmailProof = "admin_email_proof"

func highRisk(purpose string) bool {
	return purpose == "invitation_full_admin" || purpose == "rbac_full_admin" || purpose == "gallery_purge"
}

func validBoundIntent(purpose, target string) bool {
	if len(target) != 64 {
		return false
	}
	switch purpose {
	case "rbac_grant", "rbac_revoke", "membership_status", "invitation_create", "invitation_revoke",
		"activity_cancel", "activity_archive", "activity_organizer", "activity_attendance_override",
		"invitation_full_admin", "rbac_full_admin", "gallery_purge":
		var digest [32]byte
		_, err := hex.Decode(digest[:], []byte(target))
		return err == nil
	default:
		return false
	}
}

func (p *Passkeys) BoundStepUpOptions(ctx context.Context, token, purpose, target string) (*PasskeyAuthenticationOptions, error) {
	if !validBoundIntent(purpose, target) {
		return nil, auth.ErrInvalidRequest
	}
	return p.stepUpOptions(ctx, token, purpose, &target)
}

func (p *Passkeys) VerifyBoundStepUp(ctx context.Context, token, purpose, target, flowID string, credential *protocol.CredentialAssertionResponse) error {
	if !validBoundIntent(purpose, target) {
		return auth.ErrInvalidRequest
	}
	return p.verifyStepUp(ctx, token, purpose, flowID, credential, &target, nil)
}

// BoundCodeProof requires email for email-only and dual-factor intents, never for ordinary TOTP.
// 邮箱单因素与双因素操作要求近期邮箱验证，普通动态码操作不要求。
func (p *Passkeys) BoundCodeProof(ctx context.Context, token, purpose, target, email string, code *string) (string, error) {
	dual := highRisk(purpose)
	if !validBoundIntent(purpose, target) || dual && code == nil {
		return "", auth.ErrInvalidRequest
	}
	var flow [32]byte
	err := p.withCode(ctx, token, code, dual, email, func(tx pgx.Tx, actor passkeyActor, id string, grant emailGrant) error {
		rand.Read(flow[:])
		_, err := tx.Exec(ctx, `INSERT INTO passkey_step_up
		(flow_id,user_id,session_id,purpose,rp_id,origin,session_data,expires_at,operation_target,totp_id,verified_by_otp)
		SELECT $1,s.user_id,s.id,$3,$4,$5,
			CASE WHEN $8 THEN jsonb_build_object('admin_email',encode(sha256(convert_to(u.email,'UTF8')),'hex')) ELSE '{}'::jsonb END,
			LEAST(s.expires_at,$9::timestamptz,clock_timestamp()+make_interval(secs=>$10)),$6,NULLIF($7,'')::uuid,$7=''
		FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=$2
		ON CONFLICT(session_id,purpose) DO UPDATE SET flow_id=excluded.flow_id,rp_id=excluded.rp_id,
		origin=excluded.origin,session_data=excluded.session_data,expires_at=excluded.expires_at,
		operation_target=excluded.operation_target,credential_id=NULL,verified_by_otp=excluded.verified_by_otp,totp_id=excluded.totp_id`,
			flow[:], actor.sessionID, purpose, p.rpID, p.origin, target, id, grant.cookie, grant.until, passkeyChallengeTTL.Seconds())
		if err != nil {
			return auth.ErrUnavailable
		}
		return nil
	})
	if err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(flow[:]), nil
}

type emailGrant struct {
	until  *time.Time
	cookie bool
}

func (p *Passkeys) adminGrant(ctx context.Context, tx pgx.Tx, digest []byte, user, proof string, dual bool) (emailGrant, error) {
	var state session.ManagementState
	err := tx.QueryRow(ctx, `SELECT u.email,CASE WHEN NOT $3 OR s.authentication_method='email_otp' THEN s.otp_verified_at END,
		clock_timestamp()`+session.PrincipalSourceSQL+session.ActivePrincipalWhereSQL+` AND u.id=$2`,
		digest, user, dual).Scan(&state.Email, &state.Login, &state.Now)
	if errors.Is(err, pgx.ErrNoRows) {
		return emailGrant{}, ErrPasskeyUnauthenticated
	}
	if err != nil {
		return emailGrant{}, auth.ErrUnavailable
	}
	if until := p.adminEmail.ProofExpiry(state, digest, user, proof); !until.IsZero() {
		return emailGrant{until: &until, cookie: true}, nil
	}
	if state.Login == nil || state.Login.After(state.Now) || state.Now.Sub(*state.Login) >= p.recentOTP {
		return emailGrant{}, ErrPasskeyRecentOTP
	}
	until := state.Login.Add(p.recentOTP)
	return emailGrant{until: &until}, nil
}

// WithVerifiedTOTP shares the online attempt budget and counter with other step-up operations.
// 动态码二次验证共用尝试额度与凭据计数器。
func (p *Passkeys) WithVerifiedTOTP(ctx context.Context, token, code string, finish func(pgx.Tx, string, string) error) error {
	if finish == nil {
		return auth.ErrInvalidRequest
	}
	return p.withCode(ctx, token, &code, false, "", func(tx pgx.Tx, actor passkeyActor, id string, _ emailGrant) error {
		return finish(tx, actor.userID, id)
	})
}

func (p *Passkeys) withCode(ctx context.Context, token string, code *string, dual bool, email string, finish func(pgx.Tx, passkeyActor, string, emailGrant) error) error {
	scope := adminEmailProof
	if code != nil {
		if !totp.ValidCode(*code) {
			return auth.ErrInvalidRequest
		}
		if p == nil || len(p.totpKey) != 32 {
			return totp.ErrNotReady
		}
		scope = totpProof
	}
	if err := p.reserveStepUp(ctx, token, scope, "", nil); err != nil {
		return err
	}
	tx, digest, err := p.beginFor(ctx, token, scope)
	if err != nil {
		return err
	}
	defer tx.Rollback(context.Background())
	actor, err := p.lockActor(ctx, tx, digest, false)
	if err != nil {
		return err
	}
	var grant emailGrant
	var recheck func() error
	if code == nil || dual {
		grant, err = p.adminGrant(ctx, tx, digest, actor.userID, email, dual)
		if err != nil {
			return err
		}
		recheck = func() error {
			current, err := p.adminGrant(ctx, tx, digest, actor.userID, email, dual)
			if err != nil {
				return err
			}
			if current.cookie != grant.cookie || !current.until.Equal(*grant.until) {
				return ErrPasskeyRecentOTP
			}
			return nil
		}
	}
	var id string
	if code != nil {
		id, err = totp.Accept(ctx, tx, p.totpKey, actor.userID, *code, dual)
		if err != nil {
			return err
		}
	}
	if err := finish(tx, actor, id, grant); err != nil {
		return err
	}
	return p.commitAuthorized(ctx, tx, actor, recheck)
}

// ConsumeBoundStepUp consumes a verified intent inside the caller's business transaction.
// ConsumeBoundStepUp 在调用方的业务事务内使用已验证的操作证明。
func (p *Passkeys) ConsumeBoundStepUp(ctx context.Context, tx pgx.Tx, digest []byte, proof, purpose, target string) (auth.BoundProof, error) {
	var result auth.BoundProof
	flow, err := decodeStepUpID(proof)
	if err != nil || !validBoundIntent(purpose, target) || p == nil || (!p.ManagementEnabled() && len(p.totpKey) != 32) {
		return result, ErrPasskeyInvalidStepUp
	}
	actor, err := p.lockActor(ctx, tx, digest, false)
	if err != nil {
		return result, err
	}
	err = tx.QueryRow(ctx, `WITH passkey_proof AS MATERIALIZED (
		SELECT g.flow_id FROM passkey_step_up g JOIN passkey_credentials c ON c.id=g.credential_id
		WHERE g.flow_id=$1 AND c.user_id=$3 AND c.rp_id=$6 AND c.revoked_at IS NULL FOR SHARE OF c
	), totp_proof AS MATERIALIZED (
		SELECT g.flow_id FROM passkey_step_up g JOIN totp_credentials c ON c.id=g.totp_id
		WHERE g.flow_id=$1 AND c.user_id=$3 AND c.confirmed_at IS NOT NULL
		AND (NOT $9 OR c.confirmed_at<=clock_timestamp()-interval '24 hours') FOR SHARE OF c
	)
	DELETE FROM passkey_step_up g USING sessions s JOIN users u ON u.id=s.user_id
	WHERE g.flow_id=$1 AND g.session_id=$2 AND g.user_id=$3 AND g.purpose=$4 AND g.operation_target=$5
	  AND g.rp_id=$6 AND g.origin=$7 AND g.expires_at > clock_timestamp()
	  AND s.id=g.session_id AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp()
	  AND (($10 AND EXISTS (SELECT 1 FROM passkey_proof))
	    OR ($11 AND NOT $9 AND EXISTS (SELECT 1 FROM totp_proof))
	    OR (((NOT $9 AND g.verified_by_otp) OR ($9 AND $11 AND EXISTS (SELECT 1 FROM totp_proof)))
	      AND CASE WHEN g.session_data ? 'admin_email'
	        THEN g.session_data->>'admin_email'=encode(sha256(convert_to(u.email,'UTF8')),'hex')
	        ELSE (NOT $9 OR s.authentication_method='email_otp') AND s.otp_verified_at<=clock_timestamp()
	          AND s.otp_verified_at>clock_timestamp()-make_interval(secs => $8) END))
	RETURNING g.expires_at`, flow, actor.sessionID, actor.userID, purpose, target,
		p.rpID, p.origin, p.recentOTP.Seconds(), highRisk(purpose), p.ManagementEnabled(), len(p.totpKey) == 32).Scan(&result.ExpiresAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return result, ErrPasskeyInvalidStepUp
	}
	if err != nil {
		return result, auth.ErrUnavailable
	}
	return result, nil
}
