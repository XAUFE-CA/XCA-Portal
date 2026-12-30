//go:build integration

package authhttp_test

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/session"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/config"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/httpapi"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/httpapi/authhttp"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/testdb"
	"github.com/XAUFE-CA/XCA-Portal/backend/migrations"
	"github.com/jackc/pgx/v5/pgxpool"
)

type githubProvider struct{}

func (githubProvider) RoundTrip(r *http.Request) (*http.Response, error) {
	var body string
	switch r.URL.String() {
	case "https://github.com/login/oauth/access_token":
		body = `{"token_type":"bearer","scope":"","access_token":"private-token"}`
	case "https://api.github.com/user":
		body = `{"id":123456,"login":"private-login"}`
	default:
		return nil, http.ErrNotSupported
	}
	return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {"application/json"}}, Body: io.NopCloser(strings.NewReader(body))}, nil
}

func TestGitHubOAuthHTTPSequence(t *testing.T) {
	ctx := t.Context()
	dsn := testdb.New(t)
	if err := migrations.Up(dsn); err != nil {
		t.Fatal(err)
	}
	db, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	// This non-parallel test only replaces outbound GitHub HTTP, not the portal handler or database.
	// 此用例不并行，只替换对 GitHub 的出站请求，实际调用门户处理器和数据库。
	previous := http.DefaultTransport
	http.DefaultTransport = githubProvider{}
	defer func() { http.DefaultTransport = previous }()
	h, err := httpapi.NewAuthHandler(db, nil, config.Config{Environment: "production", PublicOrigin: oauthOrigin, MaxBodyBytes: 1024,
		GitHubClientID: "client", GitHubClientSecret: "private-secret", RateLimitHMACKey: []byte(strings.Repeat("r", 32)),
		Passkeys: config.PasskeyConfig{RecentOTP: 5 * time.Minute}, SessionTTL: time.Hour})
	if err != nil {
		t.Fatal(err)
	}
	token, digest, err := session.NewToken()
	if err != nil {
		t.Fatal(err)
	}
	var user string
	err = db.QueryRow(ctx, `WITH a AS (INSERT INTO users(email,login_name,display_name) VALUES ('account@example.invalid','member-test','Member') RETURNING id)
		INSERT INTO sessions(session_digest,user_id,expires_at,otp_verified_at,authentication_method)
		SELECT $1,id,now()+interval '1 hour',now(),'email_otp' FROM a RETURNING user_id::text`, digest[:]).Scan(&user)
	if err != nil {
		t.Fatal(err)
	}
	portal := &http.Cookie{Name: "__Host-xca_session", Value: token}
	call := func(path, body, owner, operation string, status int, cookies ...*http.Cookie) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest("GET", path, strings.NewReader(body))
		if body != "" {
			r.Method = "POST"
			r.Header.Set("Content-Type", "application/json")
			r.Header.Set("Origin", oauthOrigin)
		}
		if owner != "" {
			r.Header.Set("X-XCA-Expected-User", owner)
		}
		if operation != "" {
			r.Header.Set("X-XCA-Auth-Operation", operation)
		}
		for _, c := range cookies {
			if c != nil {
				r.AddCookie(c)
			}
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != status || w.Header().Get("Cache-Control") != "no-store" || strings.Contains(w.Body.String()+w.Header().Get("Location"), "private-") {
			t.Fatalf("%s: status %d, expected %d; body %s", strings.Split(path, "?")[0], w.Code, status, w.Body.String())
		}
		return w
	}
	cookie := func(w *httptest.ResponseRecorder, name string) *http.Cookie {
		t.Helper()
		values := w.Result().Cookies()
		if len(values) != 1 || values[0].Name != name || !values[0].Secure || !values[0].HttpOnly || values[0].Domain != "" || values[0].Path != "/" || values[0].SameSite != http.SameSiteLaxMode || values[0].MaxAge <= 0 {
			t.Fatalf("expected one protected %s cookie", name)
		}
		return values[0]
	}
	returnFromGitHub := func(purpose, owner, prefix string, active *http.Cookie) (string, *http.Cookie) {
		t.Helper()
		w := call(authhttp.GitHubStart, `{"purpose":"`+purpose+`"}`, owner, "", 200, active)
		browser := cookie(w, "__Host-xca_github")
		var start struct {
			URL string `json:"authorization_url"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &start); err != nil {
			t.Fatal(err)
		}
		u, err := url.Parse(start.URL)
		if err != nil || u.Query().Get("redirect_uri") != oauthOrigin+authhttp.GitHubCallback || browser.MaxAge != 300 {
			t.Fatal("unexpected redirect or flow lifetime")
		}
		path := authhttp.GitHubCallback + "?code=private-code&state=" + u.Query().Get("state")
		w = call(path, "", "", "", 303, browser, active)
		handle, ok := strings.CutPrefix(w.Header().Get("Location"), prefix)
		if !ok || len(handle) != 43 || w.Header().Get("Set-Cookie") != "" || w.Body.Len() != 0 || w.Header().Get("Referrer-Policy") != "no-referrer" {
			t.Fatal("callback did not isolate authorization from the portal session")
		}
		return `{"purpose":"` + purpose + `","handle":"` + handle + `"}`, browser
	}
	call(authhttp.GitHubStart, `{"purpose":"login"}`, "", "", 409, portal)
	bind, flow := returnFromGitHub("bind", user, "/account?section=security#github=", portal)
	w := call(authhttp.OAuthFinish, bind, user, oauthUUID, 204, flow, portal)
	if w.Header().Get("Set-Cookie") != "" {
		t.Fatal("binding replaced the actor session")
	}
	login, flow := returnFromGitHub("login", "", "/#github=", nil)
	const op = "aabbccdd-1234-4abc-8abc-000000000002"
	call(authhttp.OAuthFinish, login, "", op, 409, flow, portal)
	w = call(authhttp.OAuthFinish, login, "", op, 200, flow)
	loggedIn := cookie(w, "__Host-xca_session")
	if !strings.Contains(w.Body.String(), `"user_id":"`+user+`"`) || loggedIn.Value == portal.Value {
		t.Fatal("missing linked portal identity or session rotation")
	}
	w = call(authhttp.OAuthBindings, "", user, "", 200, loggedIn)
	var list struct {
		Binding struct {
			ID string `json:"id"`
		} `json:"binding"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &list); err != nil || list.Binding.ID == "" || strings.Contains(w.Body.String(), `"subject"`) {
		t.Fatal("unexpected public binding")
	}
	unbind := `{"binding_id":"` + list.Binding.ID + `"}`
	w = call(authhttp.OAuthUnbind, unbind, user, "aabbccdd-1234-4abc-8abc-000000000003", 403, loggedIn)
	if strings.TrimSpace(w.Body.String()) != `{"error":{"code":"step_up_required"}}` || w.Header().Get("Set-Cookie") != "" {
		t.Fatal("GitHub sign-in must require independent verification without changing cookies")
	}
	w = call(authhttp.OAuthUnbind, unbind, user, "aabbccdd-1234-4abc-8abc-000000000004", 204, portal)
	if w.Header().Get("Set-Cookie") != "" {
		t.Fatal("unlink replaced an unrelated email session")
	}
	call(authhttp.OAuthBindings, "", user, "", 401, loggedIn)
}
