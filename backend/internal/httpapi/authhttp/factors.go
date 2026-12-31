package authhttp

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/emailcode"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/ratelimit"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/session"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/totp"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/config"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/httpapi/internal/transport"
)

const (
	TOTPStatus      = "/api/v1/auth/totp/status"
	TOTPSetup       = "/api/v1/auth/totp/setup"
	TOTPConfirm     = "/api/v1/auth/totp/confirm"
	TOTPDisable     = "/api/v1/auth/totp/disable"
	TOTPLogin       = "/api/v1/auth/totp/login"
	TOTPEmailCode   = "/api/v1/auth/totp/email/code"
	TOTPEmailVerify = "/api/v1/auth/totp/email/verify"

	PasskeyEmailCode   = "/api/v1/auth/passkeys/email/code"
	PasskeyEmailVerify = "/api/v1/auth/passkeys/email/verify"
	AdminEmailCode     = "/api/v1/auth/admin/email/code"
	AdminEmailVerify   = "/api/v1/auth/admin/email/verify"
)

func NewFactors(service *totp.Service, codes *emailcode.Service, sessions *session.Sessions, cfg *config.Config, cookie transport.SessionCookie) http.Handler {
	var budget SessionBudget
	totpEmail := session.NewManagement(cfg, session.ManageTOTP)
	passkeyEmail := session.NewManagement(cfg, session.ManagePasskeys)
	totpCookie := cookie.ManagementCookie(session.ManageTOTP, cfg.Passkeys.RecentOTP)
	passkeyCookie := cookie.ManagementCookie(session.ManagePasskeys, cfg.Passkeys.RecentOTP)
	adminEmail := session.NewManagement(cfg, session.ManageAdmin)
	adminCookie := cookie.ManagementCookie(session.ManageAdmin, cfg.Passkeys.RecentOTP)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		transport.SetSecurityHeaders(w)
		management, proof := &totpEmail, &totpCookie
		if r.URL.Path == PasskeyEmailCode || r.URL.Path == PasskeyEmailVerify {
			if !cfg.Passkeys.Enabled {
				transport.WriteError(w, http.StatusNotFound, "invalid_request")
				return
			}
			management, proof = &passkeyEmail, &passkeyCookie
		} else if r.URL.Path == AdminEmailCode || r.URL.Path == AdminEmailVerify {
			management, proof = &adminEmail, &adminCookie
		}
		method := http.MethodPost
		if r.URL.Path == TOTPStatus {
			method = http.MethodGet
		}
		if r.Method != method {
			w.Header().Set("Allow", method)
			transport.WriteError(w, 405, "invalid_request")
			return
		}
		origins := r.Header.Values("Origin")
		if (method == http.MethodPost || len(origins) > 0) && (len(origins) != 1 || cfg.PublicOrigin == "" || origins[0] != cfg.PublicOrigin) {
			transport.WriteError(w, 403, "invalid_request")
			return
		}
		if r.URL.RawQuery != "" || method == http.MethodGet && (r.ContentLength != 0 || len(r.TransferEncoding) > 0) {
			transport.WriteError(w, 400, "invalid_request")
			return
		}
		ip, err := transport.SourceIP(r, cfg.TrustedProxies)
		if err != nil {
			factorError(w, auth.ErrUnavailable)
			return
		}
		if after := budget.Admit(ip, time.Now()); after > 0 {
			factorError(w, &ratelimit.Error{RetryAfterSeconds: after})
			return
		}
		ctx := r.Context()
		var code, email, flow string
		if method == http.MethodPost {
			fields := map[string]any{}
			switch r.URL.Path {
			case TOTPSetup, TOTPEmailCode, PasskeyEmailCode, AdminEmailCode:
			case TOTPLogin:
				fields["email"], fields["code"] = &email, &code
			case TOTPEmailVerify, PasskeyEmailVerify, AdminEmailVerify:
				fields["flow_id"], fields["code"] = &flow, &code
			default:
				fields["code"] = &code
			}
			if !transport.DecodeObject(w, r, cfg.MaxBodyBytes, fields) {
				return
			}
		}
		if r.URL.Path == TOTPLogin {
			ops := r.Header.Values("X-XCA-Auth-Operation")
			if len(ops) != 1 || !session.ValidOperationID(ops[0]) {
				factorError(w, auth.ErrInvalidRequest)
				return
			}
			if !transport.RequireGuest(w, r, sessions, cookie) {
				return
			}
			token, identity, err := service.Login(ctx, email, code, ops[0], ip)
			if err != nil {
				factorError(w, err)
				return
			}
			http.SetCookie(w, cookie.Cookie(token, false))
			transport.WriteIdentity(w, &identity)
			return
		}
		expected := r.Header.Values("X-XCA-Expected-User")
		if len(expected) != 1 || !session.ValidOperationID(expected[0]) {
			factorError(w, auth.ErrInvalidRequest)
			return
		}
		token, user := cookie.Token(r), expected[0]
		switch r.URL.Path {
		case TOTPEmailCode, PasskeyEmailCode, AdminEmailCode:
			challenge, err := codes.RequestManagementEmail(ctx, management, token, user, ip)
			if err != nil {
				factorError(w, err)
				return
			}
			writeEmailChallenge(w, challenge)
			return
		case TOTPEmailVerify, PasskeyEmailVerify, AdminEmailVerify:
			c := *proof
			c.Value, err = codes.VerifyManagementEmail(ctx, management, token, user, flow, code)
			if err != nil {
				factorError(w, err)
				return
			}
			http.SetCookie(w, &c)
			w.WriteHeader(http.StatusNoContent)
			return
		}
		b := totp.Browser{Token: token, User: user, Proof: transport.CookieValue(r, totpCookie.Name)}
		var data any
		switch r.URL.Path {
		case TOTPStatus:
			data, err = service.Status(ctx, b)
		case TOTPSetup:
			data, err = service.Setup(ctx, b)
		case TOTPConfirm:
			var codes []string
			codes, err = service.Confirm(ctx, b, code)
			data = struct {
				Codes []string `json:"recovery_codes"`
			}{codes}
		case TOTPDisable:
			err = service.Disable(ctx, b, code)
		}
		if err != nil {
			factorError(w, err)
			return
		}
		if data == nil {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_ = json.NewEncoder(w).Encode(data)
	})
}

func factorError(w http.ResponseWriter, err error) {
	var limit *ratelimit.Error
	switch {
	case errors.As(err, &limit):
		w.Header().Set("Retry-After", strconv.Itoa(limit.RetryAfterSeconds))
		transport.WriteError(w, 429, "rate_limited")
	case errors.Is(err, auth.ErrInvalidRequest), errors.Is(err, auth.ErrOperationAbandoned):
		transport.WriteError(w, 400, "invalid_request")
	case errors.Is(err, totp.ErrInvalidCode), errors.Is(err, totp.ErrNotReady), errors.Is(err, emailcode.ErrInvalidCode):
		transport.WriteError(w, 400, "invalid_or_expired_code")
	case errors.Is(err, totp.ErrSession), errors.Is(err, emailcode.ErrSession):
		transport.WriteError(w, 401, "authentication_required")
	case errors.Is(err, totp.ErrRecent):
		transport.WriteError(w, 403, "recent_otp_required")
	case errors.Is(err, totp.ErrConflict):
		transport.WriteError(w, 409, "totp_conflict")
	default:
		transport.WriteError(w, 503, "service_unavailable")
	}
}
