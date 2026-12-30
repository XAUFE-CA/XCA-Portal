package authhttp

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/netip"
	"strconv"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/oauth"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/ratelimit"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/session"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/config"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/httpapi/internal/transport"
)

const (
	OAuthBindings  = "/api/v1/auth/oauth/bindings"
	GitHubStart    = "/api/v1/auth/oauth/github/start"
	GitHubCallback = oauth.GitHubCallback
	QQStart        = "/api/v1/auth/oauth/qq/start"
	QQCallback     = oauth.QQCallback
	OAuthFinish    = "/api/v1/auth/oauth/finish"
	OAuthUnbind    = "/api/v1/auth/oauth/unbind"
)

type oauthHandler struct {
	github, qq oauthProvider
	sessions   *session.Sessions
	cfg        *config.Config
	cookie     transport.SessionCookie
	budget     SessionBudget
}

type oauthProvider struct {
	name     string
	enabled  bool
	service  *oauth.Service
	verifier *oauth.Verifier
	flow     http.Cookie
	proof    http.Cookie
	maxBody  int64
}

func NewOAuth(service *oauth.Service, verifier *oauth.Verifier, sessions *session.Sessions, cfg *config.Config, cookie transport.SessionCookie) http.Handler {
	secure := cfg.Environment == "production"
	window := cfg.Passkeys.RecentOTP
	if window == 0 {
		window = 5 * time.Minute
	}
	provider := func(name string, enabled bool, s *oauth.Service, v *oauth.Verifier) oauthProvider {
		makeCookie := func(suffix string, ttl time.Duration) http.Cookie {
			key := "xca_" + name + suffix
			if secure {
				key = "__Host-" + key
			} else {
				key += "_dev"
			}
			return http.Cookie{Name: key, Secure: secure, Path: "/", HttpOnly: true, SameSite: http.SameSiteLaxMode, MaxAge: int(ttl.Seconds())}
		}
		return oauthProvider{
			name: name, enabled: enabled, service: s, verifier: v, maxBody: cfg.MaxBodyBytes,
			flow: makeCookie("", 5*time.Minute), proof: makeCookie("_verify", window),
		}
	}
	return &oauthHandler{
		sessions: sessions, cfg: cfg, cookie: cookie,
		github: provider("github", cfg.GitHubClientID != "" && cfg.GitHubClientSecret != "", service, verifier),
		qq:     provider("qq", cfg.QQClientID != "" && cfg.QQClientSecret != "", service.ForQQ(), verifier.ForQQ()),
	}
}

func (h *oauthHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	transport.SetSecurityHeaders(w)
	w.Header().Set("Referrer-Policy", "no-referrer")
	path := r.URL.Path
	p := &h.github
	switch path {
	case QQStart, QQCallback, QQStepUpOptions, QQStepUpVerify:
		p = &h.qq
	}
	callback := path == GitHubCallback || path == QQCallback
	if (callback || path == GitHubStart || path == QQStart) && !p.enabled ||
		path == OAuthFinish && !h.github.enabled && !h.qq.enabled {
		transport.WriteError(w, 404, "invalid_request")
		return
	}
	method := http.MethodPost
	if path == OAuthBindings || callback {
		method = http.MethodGet
	}
	if r.Method != method {
		w.Header().Set("Allow", method)
		transport.WriteError(w, 405, "invalid_request")
		return
	}
	if r.ContentLength > h.cfg.MaxBodyBytes {
		transport.WriteError(w, 413, "invalid_request")
		return
	}
	origins := r.Header.Values("Origin")
	if !callback && (method == http.MethodPost || len(origins) > 0) &&
		(len(origins) != 1 || h.cfg.PublicOrigin == "" || origins[0] != h.cfg.PublicOrigin) {
		transport.WriteError(w, 403, "invalid_request")
		return
	}
	if !callback && r.URL.RawQuery != "" || method == http.MethodGet && (r.ContentLength != 0 || len(r.TransferEncoding) > 0) {
		oauthError(w, auth.ErrInvalidRequest)
		return
	}
	ip, err := transport.SourceIP(r, h.cfg.TrustedProxies)
	if err != nil {
		oauthError(w, auth.ErrUnavailable)
		return
	}
	if after := h.budget.Admit(ip, time.Now()); after > 0 {
		oauthError(w, &ratelimit.Error{RetryAfterSeconds: after})
		return
	}
	if callback {
		p.callback(w, r)
		return
	}
	h.portal(w, r, ip, p)
}

func (h *oauthHandler) portal(w http.ResponseWriter, r *http.Request, ip netip.Addr, p *oauthProvider) {
	var purpose, handle, bindingID, operation, user, request string
	provider := p.name
	switch r.URL.Path {
	case GitHubStart, QQStart:
		var oidc *string
		if !transport.DecodeObject(w, r, h.cfg.MaxBodyBytes, map[string]any{
			"purpose": &purpose, "oidc_request": transport.Optional{Target: &oidc},
		}) {
			return
		}
		if oidc != nil {
			if purpose != "login" || !oauthHandle(*oidc) {
				oauthError(w, auth.ErrInvalidRequest)
				return
			}
			request = *oidc
		}
	case OAuthFinish:
		if !transport.DecodeObject(w, r, h.cfg.MaxBodyBytes, map[string]any{
			"purpose": &purpose, "handle": &handle, "provider": transport.Optional{Target: &provider},
		}) {
			return
		}
		if !oauthHandle(handle) {
			oauthError(w, auth.ErrInvalidRequest)
			return
		}
	case OAuthUnbind:
		if !transport.DecodeObject(w, r, h.cfg.MaxBodyBytes, map[string]any{
			"binding_id": &bindingID, "provider": transport.Optional{Target: &provider},
		}) {
			return
		}
		if !session.ValidOperationID(bindingID) {
			oauthError(w, auth.ErrInvalidRequest)
			return
		}
	}
	if r.URL.Path == OAuthFinish || r.URL.Path == OAuthUnbind {
		switch provider {
		case h.qq.name:
			p = &h.qq
		case h.github.name:
			p = &h.github
		default:
			oauthError(w, auth.ErrInvalidRequest)
			return
		}
		if r.URL.Path == OAuthFinish && !p.enabled {
			transport.WriteError(w, 404, "invalid_request")
			return
		}
		ops := r.Header.Values("X-XCA-Auth-Operation")
		if len(ops) != 1 || !session.ValidOperationID(ops[0]) {
			oauthError(w, auth.ErrInvalidRequest)
			return
		}
		operation = ops[0]
	}
	if (r.URL.Path == GitHubStart || r.URL.Path == QQStart || r.URL.Path == OAuthFinish) && purpose != "login" && purpose != "bind" {
		oauthError(w, auth.ErrInvalidRequest)
		return
	}
	expected := r.Header.Values("X-XCA-Expected-User")
	if purpose == "login" {
		if len(expected) != 0 {
			oauthError(w, auth.ErrInvalidRequest)
			return
		}
		if !transport.RequireGuest(w, r, h.sessions, h.cookie) {
			return
		}
	} else {
		if len(expected) != 1 || !session.ValidOperationID(expected[0]) {
			oauthError(w, auth.ErrInvalidRequest)
			return
		}
		user = expected[0]
	}
	ctx, token := r.Context(), h.cookie.Token(r)
	var result any
	var err error
	switch r.URL.Path {
	case GitHubStepUpOptions, GitHubStepUpVerify, QQStepUpOptions, QQStepUpVerify:
		if len(r.Header.Values("X-XCA-Auth-Operation")) != 0 {
			oauthError(w, auth.ErrInvalidRequest)
			return
		}
		if r.URL.Path == GitHubStepUpOptions || r.URL.Path == QQStepUpOptions {
			p.stepUpOptions(w, r, token, user, ip)
		} else {
			p.stepUpVerify(w, r, token, user)
		}
		return
	case OAuthBindings:
		result, err = p.service.Bindings(ctx, token, user)
	case OAuthUnbind:
		var replacement string
		replacement, err = p.verified(r).Unbind(ctx, token, user, bindingID, operation)
		if err == nil && replacement != "" {
			http.SetCookie(w, h.cookie.Cookie(replacement, false))
		}
	case GitHubStart, QQStart:
		var authorizationURL string
		flow := p.flow
		authorizationURL, flow.Value, err = p.verified(r).Start(ctx, purpose, token, user, transport.CookieValue(r, flow.Name), request, ip)
		if err == nil {
			http.SetCookie(w, &flow)
			result = struct {
				URL string `json:"authorization_url"`
			}{authorizationURL}
		}
	case OAuthFinish:
		var identity auth.Identity
		token, identity, request, err = p.verified(r).Finish(ctx, purpose, token, user, transport.CookieValue(r, p.flow.Name), handle, operation)
		if err == nil && purpose == "login" {
			http.SetCookie(w, h.cookie.Cookie(token, false))
			transport.WriteLogin(w, &identity, request)
			return
		}
	}
	if err != nil {
		oauthError(w, err)
	} else if result == nil {
		w.WriteHeader(http.StatusNoContent)
	} else {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_ = json.NewEncoder(w).Encode(result)
	}
}

func (h *oauthProvider) verified(r *http.Request) *oauth.Service {
	return h.service.WithVerification(transport.CookieValue(r, h.proof.Name))
}

func oauthError(w http.ResponseWriter, err error) {
	var limit *ratelimit.Error
	switch {
	case errors.As(err, &limit):
		w.Header().Set("Retry-After", strconv.Itoa(limit.RetryAfterSeconds))
		transport.WriteError(w, 429, "rate_limited")
	case errors.Is(err, auth.ErrInvalidRequest), errors.Is(err, auth.ErrOperationAbandoned):
		transport.WriteError(w, 400, "invalid_request")
	case errors.Is(err, oauth.ErrInvalid):
		transport.WriteError(w, 400, "invalid_or_expired_authentication")
	case errors.Is(err, oauth.ErrSession):
		transport.WriteError(w, 401, "authentication_required")
	case errors.Is(err, oauth.ErrRecent):
		transport.WriteError(w, 403, "step_up_required")
	case errors.Is(err, oauth.ErrConflict):
		transport.WriteError(w, 409, "oauth_conflict")
	default:
		transport.WriteError(w, 503, "service_unavailable")
	}
}
