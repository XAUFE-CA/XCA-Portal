package authhttp

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/netip"
	"regexp"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/emailcode"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/oauth"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/passkey"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/totp"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/httpapi/internal/transport"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/httpapi/passkeyhttp"
)

const (
	GitHubStepUpOptions = "/api/v1/auth/oauth/github/step-up/options"
	GitHubStepUpVerify  = "/api/v1/auth/oauth/github/step-up/verify"
	QQStepUpOptions     = "/api/v1/auth/oauth/qq/step-up/options"
	QQStepUpVerify      = "/api/v1/auth/oauth/qq/step-up/verify"
)

var emailFlowID = regexp.MustCompile(`^[A-Za-z0-9_-]{32,128}$`)

func (h *oauthProvider) stepUpOptions(w http.ResponseWriter, r *http.Request, token, user string, ip netip.Addr) {
	var method string
	if !transport.DecodeObject(w, r, h.maxBody, map[string]any{"method": &method}) {
		return
	}
	switch method {
	case "email":
		challenge, err := h.verifier.RequestEmail(r.Context(), token, user, ip)
		if err != nil {
			stepUpError(w, err)
			return
		}
		writeEmailChallenge(w, challenge)
	case "passkey":
		options, err := h.verifier.PasskeyOptions(r.Context(), token, user)
		if err != nil {
			stepUpError(w, err)
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_ = json.NewEncoder(w).Encode(options)
	default:
		oauthError(w, auth.ErrInvalidRequest)
	}
}

func (h *oauthProvider) stepUpVerify(w http.ResponseWriter, r *http.Request, token, user string) {
	var method string
	var flow, code *string
	var credential json.RawMessage
	if !transport.DecodeObject(w, r, h.maxBody, map[string]any{
		"method": &method, "flow_id": transport.Optional{Target: &flow},
		"code": transport.Optional{Target: &code}, "credential": transport.Optional{Target: &credential},
	}) {
		return
	}
	var proof string
	var err error
	switch {
	case method == "email" && credential == nil && flow != nil && emailFlowID.MatchString(*flow) && code != nil && totp.ValidCode(*code):
		proof, err = h.verifier.VerifyEmail(r.Context(), token, user, *flow, *code)
	case method == "totp" && credential == nil && flow == nil && code != nil && totp.ValidCode(*code):
		proof, err = h.verifier.VerifyTOTP(r.Context(), token, user, *code)
	case method == "passkey" && code == nil && flow != nil && oauthHandle(*flow) && credential != nil:
		assertion, ok := passkeyhttp.DecodeBoundAssertion(credential)
		if !ok || assertion.Type != "public-key" {
			oauthError(w, auth.ErrInvalidRequest)
			return
		}
		proof, err = h.verifier.VerifyPasskey(r.Context(), token, user, *flow, assertion)
	default:
		oauthError(w, auth.ErrInvalidRequest)
		return
	}
	if err != nil {
		stepUpError(w, err)
		return
	}
	cookie := h.proof
	cookie.Value = proof
	http.SetCookie(w, &cookie)
	w.WriteHeader(http.StatusNoContent)
}

func stepUpError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, emailcode.ErrInvalidCode), errors.Is(err, totp.ErrInvalidCode):
		transport.WriteError(w, 400, "invalid_or_expired_code")
	case errors.Is(err, passkey.ErrPasskeyUnauthenticated):
		oauthError(w, oauth.ErrSession)
	case errors.Is(err, passkey.ErrPasskeyInvalidStepUp), errors.Is(err, passkey.ErrPasskeyRecentOTP), errors.Is(err, totp.ErrNotReady), errors.Is(err, oauth.ErrRecent):
		transport.WriteError(w, 400, "invalid_or_expired_step_up")
	default:
		oauthError(w, err)
	}
}
