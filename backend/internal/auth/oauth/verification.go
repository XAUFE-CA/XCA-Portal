package oauth

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/netip"
	"net/url"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/emailcode"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/passkey"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/session"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/config"
	"github.com/go-webauthn/webauthn/protocol"
	"github.com/jackc/pgx/v5"
)

type VerificationMethods struct {
	Passkey bool `json:"passkey"`
	TOTP    bool `json:"totp"`
}

type verificationPolicy struct {
	origin, rpID string
	methods      VerificationMethods
}

func policy(cfg *config.Config) verificationPolicy {
	p := verificationPolicy{origin: cfg.PublicOrigin, rpID: cfg.Passkeys.RPID, methods: VerificationMethods{
		Passkey: cfg.Passkeys.Enabled || cfg.Passkeys.AuthenticationEnabled,
		TOTP:    len(cfg.TOTPEncryptionKey) == 32,
	}}
	if p.rpID == "" {
		if origin, err := url.Parse(p.origin); err == nil {
			p.rpID = origin.Hostname()
		}
	}
	return p
}

// WithVerification keeps the browser proof local to this request, never on the shared service.
// 浏览器证明仅用于当前请求，不写入共享服务。
func (s *Service) WithVerification(cookie string) *Service {
	digest, ok := session.Digest(cookie)
	if !ok {
		return s
	}
	return &Service{settings: s.settings, provider: s.provider, proof: digest}
}

type Verifier struct {
	service  *Service
	codes    *emailcode.Service
	passkeys *passkey.Passkeys
}

func NewVerifier(s *Service, codes *emailcode.Service, passkeys *passkey.Passkeys) *Verifier {
	return &Verifier{service: s, codes: codes, passkeys: passkeys}
}

func (v *Verifier) ForQQ() *Verifier {
	return NewVerifier(v.service.ForQQ(), v.codes, v.passkeys)
}

func (s *Service) intent() string {
	return s.name + "_manage"
}

type verificationSubject struct {
	user, email string
	digest      []byte
	target      [32]byte
}

// Scope reauthentication to this session and deployment, independently of OIDC and login challenges.
// 二次验证只用于当前会话和站点，与 OIDC 重新认证和登录挑战隔离。
func (s *Service) target(digest []byte, user, email string) [32]byte {
	return sha256.Sum256([]byte("xca/" + s.name + "/manage/v1\x00" + s.origin + "\x00" + s.app.ClientID + "\x00" + user + "\x00" + email + "\x00" + string(digest)))
}

func (v *Verifier) subject(ctx context.Context, token, user string) (verificationSubject, error) {
	digest, ok := session.Digest(token)
	if !ok {
		return verificationSubject{}, ErrSession
	}
	a := verificationSubject{user: user, digest: digest}
	var available bool
	err := v.service.pool.QueryRow(ctx, `SELECT u.email,$3 OR EXISTS (
		SELECT FROM oauth_bindings WHERE user_id=u.id AND provider=$4)`+session.PrincipalSourceSQL+
		session.ActivePrincipalWhereSQL+` AND u.id=$2`, digest, user, v.service.enabled(), v.service.name).Scan(&a.email, &available)
	if errors.Is(err, pgx.ErrNoRows) {
		return a, ErrSession
	}
	if err != nil {
		return a, auth.ErrUnavailable
	}
	if !available {
		return a, auth.ErrInvalidRequest
	}
	a.target = v.service.target(digest, user, a.email)
	return a, nil
}

func (v *Verifier) RequestEmail(ctx context.Context, token, user string, ip netip.Addr) (emailcode.Challenge, error) {
	a, err := v.subject(ctx, token, user)
	if err != nil {
		return emailcode.Challenge{}, err
	}
	if v.codes == nil {
		return emailcode.Challenge{}, auth.ErrUnavailable
	}
	return v.codes.RequestReauthentication(ctx, a.email, ip, a.target[:])
}

func (v *Verifier) PasskeyOptions(ctx context.Context, token, user string) (*passkey.PasskeyAuthenticationOptions, error) {
	a, err := v.subject(ctx, token, user)
	if err != nil {
		return nil, err
	}
	if !v.service.methods.Passkey {
		return nil, passkey.ErrPasskeyInvalidStepUp
	}
	return v.passkeys.OAuthOptions(ctx, token, v.service.intent(), a.target)
}

func (v *Verifier) VerifyEmail(ctx context.Context, token, user, flowID, code string) (string, error) {
	a, err := v.subject(ctx, token, user)
	if err != nil {
		return "", err
	}
	return v.issue(ctx, a, func(save saveProof) error {
		return v.codes.VerifyReauthentication(ctx, flowID, code, a.target[:], func(ctx context.Context, tx pgx.Tx, id auth.Identity) error {
			owner, err := session.LockPrincipalSession(ctx, tx, a.digest, id.UserID)
			if err != nil {
				return err
			}
			if owner == nil || owner.UserID != user {
				return ErrSession
			}
			return save(tx, nil, nil)
		})
	})
}

func (v *Verifier) VerifyPasskey(ctx context.Context, token, user, flowID string, credential *protocol.CredentialAssertionResponse) (string, error) {
	a, err := v.subject(ctx, token, user)
	if err != nil {
		return "", err
	}
	if !v.service.methods.Passkey {
		return "", passkey.ErrPasskeyInvalidStepUp
	}
	return v.issue(ctx, a, func(save saveProof) error {
		return v.passkeys.VerifyOAuth(ctx, token, v.service.intent(), flowID, a.target, credential, func(tx pgx.Tx, _, id string) error {
			return save(tx, &id, nil)
		})
	})
}

func (v *Verifier) VerifyTOTP(ctx context.Context, token, user, code string) (string, error) {
	a, err := v.subject(ctx, token, user)
	if err != nil {
		return "", err
	}
	return v.issue(ctx, a, func(save saveProof) error {
		return v.passkeys.WithVerifiedTOTP(ctx, token, code, func(tx pgx.Tx, _, id string) error {
			return save(tx, nil, &id)
		})
	})
}

type saveProof func(tx pgx.Tx, passkeyID, totpID *string) error

// Commit the new cookie digest with consumption of the factor, without refreshing session-wide OTP.
// 在消费凭据的事务内写入新 Cookie 的摘要，不刷新会话的邮箱验证时间。
func (v *Verifier) issue(ctx context.Context, a verificationSubject, verify func(saveProof) error) (string, error) {
	cookie, proof, err := session.NewToken()
	if err != nil {
		return "", err
	}
	s := v.service
	err = verify(func(tx pgx.Tx, passkeyID, totpID *string) error {
		tag, err := tx.Exec(ctx, `INSERT INTO passkey_step_up
			(flow_id,user_id,session_id,purpose,rp_id,origin,session_data,expires_at,operation_target,credential_id,totp_id,verified_by_otp)
			SELECT $2,u.id,s.id,$12,$3,$4,jsonb_build_object('verified_at',statement_timestamp()),
				LEAST(s.expires_at,statement_timestamp()+make_interval(secs=>$5)),
				$6,$7,$8,$9`+session.PrincipalSourceSQL+session.ActivePrincipalWhereSQL+` AND u.id=$10 AND u.email=$11
			ON CONFLICT(session_id,purpose) DO UPDATE SET flow_id=excluded.flow_id, rp_id=excluded.rp_id,
				origin=excluded.origin, session_data=excluded.session_data, expires_at=excluded.expires_at,
				operation_target=excluded.operation_target, credential_id=excluded.credential_id,
				totp_id=excluded.totp_id, verified_by_otp=excluded.verified_by_otp`,
			a.digest, proof[:], s.rpID, s.origin, s.recent.Seconds(), hex.EncodeToString(a.target[:]), passkeyID, totpID,
			passkeyID == nil && totpID == nil, a.user, a.email, s.intent())
		if err != nil {
			return auth.ErrUnavailable
		}
		if tag.RowsAffected() != 1 {
			return ErrSession
		}
		return nil
	})
	if err != nil {
		return "", err
	}
	return cookie, nil
}
