package authhttp

import (
	"errors"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/emailcode"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/oauth"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/passkey"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/ratelimit"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/totp"
)

func TestOAuthCallbackFields(t *testing.T) {
	state := strings.Repeat("A", 43)
	const issuer = "iss=https%3A%2F%2Fgithub.com%2Flogin%2Foauth"
	for _, tc := range []struct{ suffix, wantCode string }{
		{"code=abc-123", "abc-123"},
		{"code=abc-123&" + issuer, "abc-123"},
		{"error=access_denied", ""},
		{"error=access_denied&error_description=cancelled+by+user&error_uri=https%3A%2F%2Fgithub.com", ""},
		{issuer + "&error=access_denied&error_description=cancelled+by+user&error_uri=https%3A%2F%2Fgithub.com", ""},
	} {
		got, code, ok := callbackFields("github", "state="+state+"&"+tc.suffix)
		if !ok || got != state || code != tc.wantCode {
			t.Errorf("rejected %s: %q %q %t", tc.suffix, got, code, ok)
		}
	}
	for _, suffix := range []string{
		"code=abc&error=access_denied", "code=abc&state=" + state, "code=abc&%63ode=def",
		"code=abc&error_description=ignored", "code=abc&redirect=https://example.invalid",
		"code=", "code=abc%0D%0A", "code=%ZZ", "code=" + strings.Repeat("a", 1025),
		"error=unknown", "error=access_denied&error=access_denied", "error=access_denied&error_uri=x&error_uri=y",
		"error=access_denied&error_description=" + strings.Repeat("%41", 1500),
		"code=abc&iss=", "code=abc&iss=https://github.com", "code=abc&" + issuer + "/",
		"code=abc&" + issuer + "&" + issuer, "code=abc&" + issuer + "&error=access_denied",
		"error=access_denied&iss=https://other.invalid/login/oauth",
	} {
		if _, _, ok := callbackFields("github", "state="+state+"&"+suffix); ok {
			t.Errorf("accepted ambiguous callback %.60s", suffix)
		}
	}
	if _, _, ok := callbackFields("qq", "state="+state+"&code=abc&"+issuer); ok {
		t.Error("QQ accepted the GitHub issuer")
	}
	for _, invalid := range []string{"", state + "=", state[:42] + "B", state[:42] + "%0A"} {
		if _, _, ok := callbackFields("github", "state="+invalid+"&code=abc"); ok {
			t.Errorf("accepted invalid state %q", invalid)
		}
	}
}

func TestOAuthCallbackRedirect(t *testing.T) {
	handle := strings.Repeat("A", 43)
	for _, tc := range []struct {
		purpose, value string
		err            error
		location       string
	}{
		{"login", handle, nil, "/#github=" + handle},
		{"bind", handle, nil, "/account?section=security#github=" + handle},
		{"bind", handle, oauth.ErrDenied, "/account?section=security#github=denied"},
		{"login", handle, auth.ErrUnavailable, "/#github=unavailable"},
		{"login", "private", nil, "/#github=invalid"},
		{"", handle, errors.New("private"), "/#github=invalid"},
	} {
		for _, name := range []string{"github", "qq"} {
			rr := httptest.NewRecorder()
			provider := oauthProvider{name: name}
			provider.callbackRedirect(rr, tc.purpose, tc.value, tc.err)
			location := strings.Replace(tc.location, "#github=", "#"+name+"=", 1)
			if rr.Code != 303 || rr.Header().Get("Location") != location || rr.Body.Len() != 0 || rr.Header().Get("Set-Cookie") != "" {
				t.Errorf("unexpected redirect: %d %v %s", rr.Code, rr.Header(), rr.Body.String())
			}
		}
	}
}

func TestGitHubStepUpErrors(t *testing.T) {
	for _, tc := range []struct {
		err    error
		status int
		code   string
	}{
		{passkey.ErrPasskeyUnauthenticated, 401, "authentication_required"},
		{emailcode.ErrInvalidCode, 400, "invalid_or_expired_code"},
		{totp.ErrInvalidCode, 400, "invalid_or_expired_code"},
		{totp.ErrNotReady, 400, "invalid_or_expired_step_up"},
		{passkey.ErrPasskeyInvalidStepUp, 400, "invalid_or_expired_step_up"},
		{passkey.ErrPasskeyRecentOTP, 400, "invalid_or_expired_step_up"},
		{oauth.ErrRecent, 400, "invalid_or_expired_step_up"},
		{auth.ErrUnavailable, 503, "service_unavailable"},
	} {
		rr := httptest.NewRecorder()
		stepUpError(rr, tc.err)
		if rr.Code != tc.status || rr.Header().Get("Set-Cookie") != "" || strings.TrimSpace(rr.Body.String()) != `{"error":{"code":"`+tc.code+`"}}` {
			t.Errorf("%v: %d %v %s", tc.err, rr.Code, rr.Header(), rr.Body.String())
		}
	}
}

func TestOAuthErrorHeaders(t *testing.T) {
	for _, tc := range []struct {
		err         error
		status      int
		code, retry string
	}{
		{auth.ErrOperationAbandoned, 400, "invalid_request", ""},
		{oauth.ErrInvalid, 400, "invalid_or_expired_authentication", ""},
		{oauth.ErrSession, 401, "authentication_required", ""},
		{oauth.ErrRecent, 403, "step_up_required", ""},
		{oauth.ErrConflict, 409, "oauth_conflict", ""},
		{&ratelimit.Error{RetryAfterSeconds: 23}, 429, "rate_limited", "23"},
		{errors.New("private provider failure"), 503, "service_unavailable", ""},
	} {
		rr := httptest.NewRecorder()
		oauthError(rr, tc.err)
		if rr.Code != tc.status || rr.Header().Get("Retry-After") != tc.retry || strings.TrimSpace(rr.Body.String()) != `{"error":{"code":"`+tc.code+`"}}` {
			t.Errorf("unexpected error response: %d %v %s", rr.Code, rr.Header(), rr.Body.String())
		}
	}
}
