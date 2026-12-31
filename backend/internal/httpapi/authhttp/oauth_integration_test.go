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

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/oauth"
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

const qqOpenID = "0123456789ABCDEF0123456789ABCDEF"

type qqProvider struct{}

func (qqProvider) RoundTrip(r *http.Request) (*http.Response, error) {
	q := r.URL.Query()
	if r.Method != "GET" || r.URL.Scheme != "https" || r.URL.Host != "graph.qq.com" || q.Get("fmt") != "json" {
		return nil, http.ErrNotSupported
	}
	var body string
	switch r.URL.Path {
	case "/oauth2.0/token":
		if q.Get("client_id") != "123456" || q.Get("code") != "private-code" || q.Get("redirect_uri") != oauthOrigin+authhttp.QQCallback {
			return nil, http.ErrNotSupported
		}
		body = `{"access_token":"private-token","expires_in":7776000,"refresh_token":"private-refresh"}`
	case "/oauth2.0/me":
		if q.Get("access_token") != "private-token" {
			return nil, http.ErrNotSupported
		}
		body = `{"client_id":"123456","openid":"` + qqOpenID + `"}`
	default:
		return nil, http.ErrNotSupported
	}
	return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {"application/json"}}, Body: io.NopCloser(strings.NewReader(body))}, nil
}

type oauthCall func(path, body, owner, operation string, status int, cookies ...*http.Cookie) *httptest.ResponseRecorder

func newOAuthHTTP(t *testing.T, provider http.RoundTripper, qq bool) (oauthCall, string, *http.Cookie) {
	t.Helper()
	ctx := t.Context()
	dsn := testdb.New(t)
	if err := migrations.Up(dsn); err != nil {
		t.Fatal(err)
	}
	db, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)
	// These non-parallel tests replace only outbound provider HTTP, not the portal handler or database.
	// 这些用例不并行，只替换对外站的出站请求，实际调用门户处理器和数据库。
	previous := http.DefaultTransport
	http.DefaultTransport = provider
	t.Cleanup(func() { http.DefaultTransport = previous })
	cfg := config.Config{Environment: "production", PublicOrigin: oauthOrigin, MaxBodyBytes: 1024,
		GitHubClientID: "client", GitHubClientSecret: "private-secret", RateLimitHMACKey: []byte(strings.Repeat("r", 32)),
		Passkeys: config.PasskeyConfig{RecentOTP: 5 * time.Minute}, SessionTTL: time.Hour}
	if qq {
		cfg.QQClientID, cfg.QQClientSecret = "123456", "private-qq-secret"
	}
	h, err := httpapi.NewAuthHandler(db, nil, cfg)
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
		public := w.Body.String() + w.Header().Get("Location") + w.Header().Get("Set-Cookie")
		if strings.Contains(public, "private-") || strings.Contains(public, qqOpenID) {
			t.Fatal("exposed provider data")
		}
		if w.Code != status || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s: status %d, expected %d; body %s", strings.Split(path, "?")[0], w.Code, status, w.Body.String())
		}
		return w
	}
	return call, user, portal
}

func protectedCookie(t *testing.T, w *httptest.ResponseRecorder, name string) *http.Cookie {
	t.Helper()
	values := w.Result().Cookies()
	if len(values) != 1 || values[0].Name != name || !values[0].Secure || !values[0].HttpOnly || values[0].Domain != "" || values[0].Path != "/" || values[0].SameSite != http.SameSiteLaxMode || values[0].MaxAge <= 0 {
		t.Fatalf("expected one protected %s cookie", name)
	}
	return values[0]
}

func TestGitHubOAuthHTTPSequence(t *testing.T) {
	call, user, portal := newOAuthHTTP(t, githubProvider{}, false)
	start := func(purpose, owner string, active *http.Cookie) (string, *http.Cookie) {
		t.Helper()
		w := call(authhttp.GitHubStart, `{"purpose":"`+purpose+`"}`, owner, "", 200, active)
		browser := protectedCookie(t, w, "__Host-xca_github")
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
		return authhttp.GitHubCallback + "?iss=https%3A%2F%2Fgithub.com%2Flogin%2Foauth&state=" + u.Query().Get("state"), browser
	}
	returnFromGitHub := func(purpose, owner, prefix string, active *http.Cookie) (string, *http.Cookie) {
		t.Helper()
		path, browser := start(purpose, owner, active)
		w := call(path+"&code=private-code", "", "", "", 303, browser, active)
		handle, ok := strings.CutPrefix(w.Header().Get("Location"), prefix)
		if !ok || len(handle) != 43 || w.Header().Get("Set-Cookie") != "" || w.Body.Len() != 0 || w.Header().Get("Referrer-Policy") != "no-referrer" {
			t.Fatal("callback did not isolate authorization from the portal session")
		}
		return `{"purpose":"` + purpose + `","handle":"` + handle + `"}`, browser
	}
	call(authhttp.GitHubStart, `{"purpose":"login"}`, "", "", 409, portal)
	path, browser := start("bind", user, portal)
	denied := call(path+"&error=access_denied&error_description=cancelled&error_uri=https%3A%2F%2Fgithub.com", "", "", "", 303, browser, portal)
	if denied.Header().Get("Location") != "/account?section=security#github=denied" {
		t.Fatal("denied GitHub binding did not return to account security")
	}
	bind, flow := returnFromGitHub("bind", user, "/account?section=security#github=", portal)
	w := call(authhttp.OAuthFinish, bind, user, oauthUUID, 204, flow, portal)
	if w.Header().Get("Set-Cookie") != "" {
		t.Fatal("binding replaced the actor session")
	}
	login, flow := returnFromGitHub("login", "", "/#github=", nil)
	const op = "aabbccdd-1234-4abc-8abc-000000000002"
	call(authhttp.OAuthFinish, login, "", op, 409, flow, portal)
	w = call(authhttp.OAuthFinish, login, "", op, 200, flow)
	loggedIn := protectedCookie(t, w, "__Host-xca_session")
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

func TestQQOAuthHTTPSequence(t *testing.T) {
	call, user, portal := newOAuthHTTP(t, qqProvider{}, true)
	start := func(body, owner string, active *http.Cookie) (string, *http.Cookie) {
		t.Helper()
		w := call(authhttp.QQStart, body, owner, "", 200, active)
		browser := protectedCookie(t, w, "__Host-xca_qq")
		var result struct {
			URL string `json:"authorization_url"`
		}
		if json.Unmarshal(w.Body.Bytes(), &result) != nil || !strings.HasPrefix(result.URL, "https://graph.qq.com/oauth2.0/authorize?") ||
			strings.Contains(result.URL, oauthState) || browser.MaxAge != 300 {
			t.Fatal("unexpected QQ authorization URL or flow lifetime")
		}
		u, err := url.Parse(result.URL)
		if err != nil {
			t.Fatal(err)
		}
		q := u.Query()
		if len(q) != 4 || q.Get("redirect_uri") != oauthOrigin+authhttp.QQCallback || q.Get("response_type") != "code" ||
			q.Get("client_id") != "123456" || len(q.Get("state")) != 43 {
			t.Fatal("unexpected QQ authorization parameters")
		}
		return "?state=" + q.Get("state"), browser
	}
	callback := func(path, prefix string, cookies ...*http.Cookie) string {
		t.Helper()
		w := call(path, "", "", "", 303, cookies...)
		handle, ok := strings.CutPrefix(w.Header().Get("Location"), prefix)
		if !ok || w.Header().Get("Set-Cookie") != "" || w.Body.Len() != 0 || w.Header().Get("Referrer-Policy") != "no-referrer" {
			t.Fatal("unexpected QQ callback response")
		}
		return handle
	}
	const guest = `{"purpose":"login"}`
	const code = "&code=private-code"
	call(authhttp.QQStart, guest, "", "", 409, portal)
	state, flow := start(guest, "", nil)
	if callback(authhttp.QQCallback+state+"&error=access_denied", "/#qq=", flow) != "denied" ||
		callback(authhttp.QQCallback+state+code, "/#qq=", flow) != "invalid" {
		t.Fatal("QQ denial was not final")
	}
	state, flow = start(guest, "", nil)
	if callback(authhttp.QQCallback+state+code, "/#qq=", flow) != "invalid" {
		t.Fatal("unlinked QQ identity could sign in")
	}
	state, flow = start(`{"purpose":"bind"}`, user, portal)
	wrong := &http.Cookie{Name: "__Host-xca_github", Value: flow.Value}
	if callback(authhttp.QQCallback+state+code+"&error=access_denied", "/#qq=", flow) != "invalid" ||
		callback(authhttp.QQCallback+state+code, "/#qq=", wrong) != "invalid" ||
		callback(authhttp.GitHubCallback+state+code, "/#github=", wrong) != "invalid" {
		t.Fatal("mixed or cross-provider callback accepted")
	}
	handle := callback(authhttp.QQCallback+state+code, "/account?section=security#qq=", flow, portal)
	if len(handle) != 43 {
		t.Fatal("missing QQ binding result")
	}
	bind := `{"purpose":"bind","handle":"` + handle + `"`
	call(authhttp.OAuthFinish, bind+`}`, user, "aabbccdd-1234-4abc-8abc-000000000005", 400, wrong, portal)
	w := call(authhttp.OAuthFinish, bind+`,"provider":"qq"}`, user, oauthUUID, 204, flow, portal)
	if w.Header().Get("Set-Cookie") != "" {
		t.Fatal("QQ binding replaced the actor session")
	}
	state, flow = start(`{"purpose":"login","oidc_request":"`+oauthState+`"}`, "", nil)
	handle = callback(authhttp.QQCallback+state+code, "/#qq=", flow)
	login := `{"provider":"qq","purpose":"login","handle":"` + handle + `"}`
	const op = "aabbccdd-1234-4abc-8abc-000000000002"
	call(authhttp.OAuthFinish, login, "", op, 409, flow, portal)
	w = call(authhttp.OAuthFinish, login, "", op, 200, flow)
	loggedIn := protectedCookie(t, w, "__Host-xca_session")
	if !strings.Contains(w.Body.String(), `"user_id":"`+user+`"`) || !strings.Contains(w.Body.String(), `"oidc_request":"`+oauthState+`"`) || loggedIn.Value == portal.Value {
		t.Fatal("missing portal identity, OIDC continuation or session rotation")
	}
	w = call(authhttp.OAuthBindings, "", user, "", 200, loggedIn)
	var list oauth.Bindings
	if json.Unmarshal(w.Body.Bytes(), &list) != nil || list.UserID != user || list.Binding != nil || list.QQ == nil || !list.QQ.Enabled ||
		list.QQ.Binding == nil || list.QQ.Binding.Provider != "qq" || list.QQ.Binding.LastUsedAt == nil {
		t.Fatal("unexpected QQ binding metadata")
	}
	unbind := `{"provider":"qq","binding_id":"` + list.QQ.Binding.ID + `"}`
	w = call(authhttp.OAuthUnbind, unbind, user, "aabbccdd-1234-4abc-8abc-000000000003", 403, loggedIn)
	if !strings.Contains(w.Body.String(), `"step_up_required"`) || w.Header().Get("Set-Cookie") != "" {
		t.Fatal("QQ login authorized its own removal")
	}
	call(authhttp.OAuthUnbind, unbind, user, "aabbccdd-1234-4abc-8abc-000000000004", 204, portal)
	call(authhttp.OAuthBindings, "", user, "", 401, loggedIn)
}
