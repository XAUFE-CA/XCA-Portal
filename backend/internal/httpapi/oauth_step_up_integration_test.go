//go:build integration

package httpapi

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/emailcode"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/oauth"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/passkey"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/session"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/config"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/httpapi/authhttp"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/testpasskey"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	bindGitHub   = `{"purpose":"bind"}`
	githubChange = "c8003aee-33ad-4c4c-a61e-29514d9641e5"
)

type oauthBrowser struct {
	h             http.Handler
	user          string
	portal, proof *http.Cookie
}

func newOAuthBrowser(t *testing.T, pool *pgxpool.Pool, cfg config.Config, codes *emailcode.Service, user string, cookie *http.Cookie) oauthBrowser {
	t.Helper()
	h, err := NewAuthHandler(pool, codes, cfg)
	if err != nil {
		t.Fatal(err)
	}
	return oauthBrowser{h: h, user: user, portal: cookie}
}

func (b oauthBrowser) call(t *testing.T, path, body string, want int, extra ...*http.Cookie) *httptest.ResponseRecorder {
	t.Helper()
	r := httptest.NewRequest(http.MethodGet, path, strings.NewReader(body))
	if body != "" {
		r.Method = http.MethodPost
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Origin", adminOrigin)
	}
	if path == authhttp.OAuthUnbind {
		r.Header.Set("X-XCA-Auth-Operation", githubChange)
	} else if path == authhttp.OAuthFinish {
		r.Header.Set("X-XCA-Auth-Operation", "12dad95a-aeb3-412d-855c-05ea16e41569")
	}
	r.Header.Set("X-XCA-Expected-User", b.user)
	r.AddCookie(b.portal)
	if b.proof != nil {
		r.AddCookie(b.proof)
	}
	for _, c := range extra {
		r.AddCookie(c)
	}
	w := httptest.NewRecorder()
	b.h.ServeHTTP(w, r)
	if w.Code != want || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("%s: status %d, want %d with no-store", path, w.Code, want)
	}
	if want == 403 && !strings.Contains(w.Body.String(), `"step_up_required"`) {
		t.Fatal("missing recoverable verification error")
	}
	if want >= 400 && w.Header().Get("Set-Cookie") != "" {
		t.Fatal("rejection replaced a cookie")
	}
	return w
}

func (b *oauthBrowser) verify(t *testing.T, path, body string) {
	t.Helper()
	name := "xca_github_verify_dev"
	if path == authhttp.QQStepUpVerify {
		name = "xca_qq_verify_dev"
	}
	w := b.call(t, path, body, 204)
	cookies := w.Result().Cookies()
	if w.Body.Len() != 0 || len(cookies) != 1 || cookies[0].Name != name || !cookies[0].HttpOnly || cookies[0].Secure ||
		cookies[0].SameSite != http.SameSiteLaxMode || cookies[0].Path != "/" || cookies[0].Domain != "" || cookies[0].MaxAge != 300 {
		t.Fatal("expected a scoped proof cookie, not a login or a JSON token")
	}
	b.proof = cookies[0]
}

func (b oauthBrowser) methods(t *testing.T, want oauth.VerificationMethods) {
	t.Helper()
	w := b.call(t, authhttp.OAuthBindings, "", 200)
	var list struct {
		Verification *oauth.VerificationMethods `json:"verification"`
	}
	if json.Unmarshal(w.Body.Bytes(), &list) != nil || list.Verification == nil || *list.Verification != want {
		t.Fatal("offered methods do not match the live enrollment and deployment switches")
	}
}

func githubConfig() config.Config {
	return config.Config{Environment: "test", PublicOrigin: adminOrigin, MaxBodyBytes: 8192, SessionTTL: time.Hour,
		GitHubClientID: "local-test", GitHubClientSecret: "test-only", RateLimitHMACKey: make([]byte, 32),
		Passkeys: config.PasskeyConfig{RecentOTP: 5 * time.Minute}}
}

func ageLogin(t *testing.T, db *pgxpool.Pool, user string) {
	t.Helper()
	if _, err := db.Exec(t.Context(), `UPDATE sessions SET created_at=now()-interval '1 hour',
		otp_verified_at=CASE WHEN authentication_method='email_otp' THEN now()-interval '6 minutes' END WHERE user_id=$1`, user); err != nil {
		t.Fatal(err)
	}
}

func TestGitHubEmailStepUpAndBinding(t *testing.T) {
	s := newProfileCodeServer(t)
	ctx := t.Context()
	cookie, user := accountFixture(t, s.pool, "github-member")
	b := newOAuthBrowser(t, s.pool, githubConfig(), s.codes, user, cookie)
	other := b
	other.portal = accountSession(t, s.pool, user)
	b.methods(t, oauth.VerificationMethods{})
	b.call(t, authhttp.GitHubStart, bindGitHub, 200)
	ageLogin(t, s.pool, user)
	b.call(t, authhttp.GitHubStart, bindGitHub, 403)
	other.user = githubChange
	other.call(t, authhttp.GitHubStepUpOptions, `{"method":"email"}`, 401)
	other.user = user
	w := b.call(t, authhttp.GitHubStepUpOptions, `{"method":"email"}`, 202)
	var accepted struct {
		FlowID string `json:"flow_id"`
	}
	if json.Unmarshal(w.Body.Bytes(), &accepted) != nil || accepted.FlowID == "" || w.Header().Get("Retry-After") == "" {
		t.Fatal("missing email challenge or cooldown")
	}
	code := s.messages.deliveredCode(t, s.pool, accepted.FlowID, "github-member@example.invalid")
	if err := s.codes.WithVerifiedChallenge(ctx, accepted.FlowID, code, func(context.Context, pgx.Tx, auth.Identity) error {
		t.Fatal("step-up code authorized a new login")
		return nil
	}); !errors.Is(err, emailcode.ErrInvalidCode) {
		t.Fatalf("login accepted a step-up challenge: %v", err)
	}
	payload := fmt.Sprintf(`{"method":"email","flow_id":%q,"code":%q}`, accepted.FlowID, code)
	other.call(t, authhttp.GitHubStepUpVerify, payload, 400)
	wrong := string('0'+(code[0]-'0'+1)%10) + code[1:]
	b.call(t, authhttp.GitHubStepUpVerify, strings.Replace(payload, `"code":"`+code, `"code":"`+wrong, 1), 400)
	b.verify(t, authhttp.GitHubStepUpVerify, payload)
	b.call(t, authhttp.GitHubStepUpVerify, payload, 400)
	other.proof = b.proof
	other.call(t, authhttp.GitHubStart, bindGitHub, 403)
	b.call(t, authhttp.GitHubStart, bindGitHub, 403, b.proof)
	w = b.call(t, authhttp.GitHubStart, bindGitHub, 200)
	flow := w.Result().Cookies()[0]
	handle, result, err := session.NewToken()
	if err != nil {
		t.Fatal(err)
	}
	browser := sha256.Sum256([]byte(flow.Value))
	if _, err := s.pool.Exec(ctx, `UPDATE oauth_flows SET claimed=true,result_digest=$1,subject='24136' WHERE browser_digest=$2`, result[:], browser[:]); err != nil {
		t.Fatal(err)
	}
	finish := fmt.Sprintf(`{"purpose":"bind","handle":%q}`, handle)
	missing := b
	missing.proof = nil
	missing.call(t, authhttp.OAuthFinish, finish, 403, flow)
	w = b.call(t, authhttp.OAuthFinish, finish, 204, flow)
	if w.Header().Get("Set-Cookie") != "" {
		t.Fatal("confirmation replaced a portal session")
	}
	var unchanged bool
	if err := s.pool.QueryRow(ctx, `SELECT count(*)=2 AND bool_and(otp_verified_at < now()-interval '5 minutes') FROM sessions WHERE user_id=$1`, user).Scan(&unchanged); err != nil || !unchanged {
		t.Fatalf("GitHub verification changed global email privileges: %v", err)
	}
	var id string
	if err := s.pool.QueryRow(ctx, `SELECT id FROM oauth_bindings WHERE user_id=$1`, user).Scan(&id); err != nil {
		t.Fatal(err)
	}
	if _, err := s.pool.Exec(ctx, `UPDATE passkey_step_up SET expires_at=now() WHERE purpose='github_manage'`); err != nil {
		t.Fatal(err)
	}
	b.call(t, authhttp.OAuthUnbind, fmt.Sprintf(`{"binding_id":%q}`, id), 403)
}

func TestQQDisabledEmailStepUpAndProviderIsolation(t *testing.T) {
	s := newProfileCodeServer(t)
	ctx := t.Context()
	cookie, user := accountFixture(t, s.pool, "qq-member")
	ageLogin(t, s.pool, user)
	b := newOAuthBrowser(t, s.pool, githubConfig(), s.codes, user, cookie)
	if _, err := s.pool.Exec(ctx, `INSERT INTO oauth_bindings(user_id,provider,namespace,subject) VALUES
		($1,'github','github.com','118'),($1,'qq','123456','0123456789ABCDEF0123456789ABCDEF')`, user); err != nil {
		t.Fatal(err)
	}
	bindings := func() oauth.Bindings {
		t.Helper()
		var list oauth.Bindings
		w := b.call(t, authhttp.OAuthBindings, "", 200)
		if json.Unmarshal(w.Body.Bytes(), &list) != nil || list.UserID != user || !list.Enabled ||
			list.Binding == nil || list.Binding.Provider != "github" {
			t.Fatal("missing GitHub binding")
		}
		return list
	}
	list := bindings()
	if list.QQ == nil || list.QQ.Enabled || list.QQ.Binding == nil || list.QQ.Binding.Provider != "qq" {
		t.Fatal("disabled QQ binding is not visible")
	}
	remove := fmt.Sprintf(`{"provider":"qq","binding_id":%q}`, list.QQ.Binding.ID)
	b.call(t, authhttp.QQStart, `{"purpose":"bind"}`, 404)
	b.call(t, authhttp.OAuthUnbind, remove, 403)
	w := b.call(t, authhttp.QQStepUpOptions, `{"method":"email"}`, 202)
	var accepted struct {
		FlowID string `json:"flow_id"`
	}
	if json.Unmarshal(w.Body.Bytes(), &accepted) != nil || accepted.FlowID == "" {
		t.Fatal("missing QQ email challenge")
	}
	code := s.messages.deliveredCode(t, s.pool, accepted.FlowID, "qq-member@example.invalid")
	payload := fmt.Sprintf(`{"method":"email","flow_id":%q,"code":%q}`, accepted.FlowID, code)
	b.call(t, authhttp.GitHubStepUpVerify, payload, 400)
	b.verify(t, authhttp.QQStepUpVerify, payload)
	other := b
	other.proof = &http.Cookie{Name: "xca_github_verify_dev", Value: b.proof.Value}
	other.call(t, authhttp.OAuthUnbind, fmt.Sprintf(`{"provider":"github","binding_id":%q}`, list.Binding.ID), 403)
	b.call(t, authhttp.OAuthUnbind, fmt.Sprintf(`{"provider":"qq","binding_id":%q}`, list.Binding.ID), 409)
	w = b.call(t, authhttp.OAuthUnbind, remove, 204)
	if w.Header().Get("Set-Cookie") != "" {
		t.Fatal("unlink replaced an unrelated email session")
	}
	after := bindings()
	if after.QQ != nil || after.Binding.ID != list.Binding.ID {
		t.Fatal("unlink affected a different provider or left a disabled QQ entry")
	}
	b.call(t, authhttp.QQStepUpOptions, `{"method":"email"}`, 400)
}

func TestGitHubPasskeyStepUp(t *testing.T) {
	f := adminSetup(t)
	cfg := githubConfig()
	cfg.Passkeys.AuthenticationEnabled, cfg.Passkeys.RPID, cfg.Passkeys.RPName = true, "localhost", "test"
	b := newOAuthBrowser(t, f.pool, cfg, nil, f.accessID, f.access)
	b.methods(t, oauth.VerificationMethods{})
	device, id, handle := registerAdminPasskey(t, f)
	b.methods(t, oauth.VerificationMethods{Passkey: true})
	if _, err := f.pool.Exec(t.Context(), `UPDATE sessions SET created_at=clock_timestamp(),otp_verified_at=NULL,authentication_method='passkey' WHERE user_id=$1`, f.accessID); err != nil {
		t.Fatal(err)
	}
	b.call(t, authhttp.GitHubStart, bindGitHub, 200)
	ageLogin(t, f.pool, f.accessID)
	b.call(t, authhttp.GitHubStart, bindGitHub, 403)
	w := b.call(t, authhttp.GitHubStepUpOptions, `{"method":"passkey"}`, 200)
	var opts passkey.PasskeyAuthenticationOptions
	if err := json.Unmarshal(w.Body.Bytes(), &opts); err != nil {
		t.Fatal(err)
	}
	assertion := device.Assertion(t, opts.PublicKey.Challenge.String(), "localhost", adminOrigin, id, handle, testpasskey.AssertionOptions{SignCount: 1})
	payload, err := json.Marshal(map[string]any{"method": "passkey", "flow_id": opts.FlowID, "credential": assertion})
	if err != nil {
		t.Fatal(err)
	}
	other := b
	other.portal = accountSession(t, f.pool, f.accessID)
	other.call(t, authhttp.GitHubStepUpVerify, string(payload), 400)
	b.verify(t, authhttp.GitHubStepUpVerify, string(payload))
	b.call(t, authhttp.GitHubStepUpVerify, string(payload), 400)
	b.call(t, authhttp.GitHubStart, bindGitHub, 200)
	if _, err := f.pool.Exec(t.Context(), `UPDATE passkey_credentials SET revoked_at=now() WHERE user_id=$1`, f.accessID); err != nil {
		t.Fatal(err)
	}
	b.methods(t, oauth.VerificationMethods{})
	b.call(t, authhttp.GitHubStart, bindGitHub, 403)
}

func TestGitHubRecentTOTPLoginAndCredentialRemoval(t *testing.T) {
	a := enrolled(t)
	cfg := a.cfg
	cfg.GitHubClientID, cfg.GitHubClientSecret = "local-test", "test-only"
	b := newOAuthBrowser(t, a.pool, cfg, nil, a.accessID, a.access)
	r := httptest.NewRequest(http.MethodPost, authhttp.TOTPLogin, strings.NewReader(
		fmt.Sprintf(`{"email":"access-manager@example.invalid","code":%q}`, a.code(t, 0))))
	r.Header.Set("Origin", adminOrigin)
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("X-XCA-Auth-Operation", githubChange)
	w := httptest.NewRecorder()
	b.h.ServeHTTP(w, r)
	if w.Code != 200 || len(w.Result().Cookies()) != 1 {
		t.Fatal("missing TOTP login")
	}
	primary := b
	primary.portal = w.Result().Cookies()[0]
	primary.call(t, authhttp.GitHubStart, bindGitHub, 200)
	ageLogin(t, a.pool, a.accessID)
	primary.call(t, authhttp.GitHubStart, bindGitHub, 403)
	b.verify(t, authhttp.GitHubStepUpVerify, fmt.Sprintf(`{"method":"totp","code":%q}`, a.code(t, 1)))
	b.call(t, authhttp.GitHubStart, bindGitHub, 200)
	a.access = accountSession(t, a.pool, a.accessID)
	a.post(t, authhttp.TOTPDisable, fmt.Sprintf(`{"code":%q}`, a.recovery), 204)
	b.call(t, authhttp.GitHubStart, bindGitHub, 403)
	primary.call(t, authhttp.GitHubStart, bindGitHub, 401)
}

func TestGitHubTOTPUnlinkReplacesOnlyVerifiedBrowser(t *testing.T) {
	a := enrolled(t)
	ctx := t.Context()
	var binding string
	if err := a.pool.QueryRow(ctx, `INSERT INTO oauth_bindings(user_id, subject) VALUES ($1,'118') RETURNING id`, a.accessID).Scan(&binding); err != nil {
		t.Fatal(err)
	}
	login := func() *http.Cookie {
		t.Helper()
		token, digest, err := session.NewToken()
		if err != nil {
			t.Fatal(err)
		}
		if _, err := a.pool.Exec(ctx, `INSERT INTO sessions(session_digest,user_id,expires_at,authentication_method,oauth_binding_id)
			VALUES ($1,$2,now()+interval '12 minutes','oauth_github',$3)`, digest[:], a.accessID, binding); err != nil {
			t.Fatal(err)
		}
		return &http.Cookie{Name: "xca_session_dev", Value: token}
	}
	b := oauthBrowser{h: a.h, user: a.accessID, portal: login()}
	second := login()
	b.methods(t, oauth.VerificationMethods{TOTP: true})
	remove := fmt.Sprintf(`{"binding_id":%q}`, binding)
	b.call(t, authhttp.OAuthUnbind, remove, 403)
	b.call(t, authhttp.GitHubStepUpVerify, fmt.Sprintf(`{"method":"totp","code":%q}`, a.recovery), 400)
	payload := fmt.Sprintf(`{"method":"totp","code":%q}`, a.code(t, 0))
	b.verify(t, authhttp.GitHubStepUpVerify, payload)
	b.call(t, authhttp.GitHubStepUpVerify, payload, 400)
	w := b.call(t, authhttp.OAuthUnbind, remove, 204)
	cookies := w.Result().Cookies()
	if len(cookies) != 1 || cookies[0].Name != b.portal.Name || cookies[0].Value == b.portal.Value || !cookies[0].HttpOnly {
		t.Fatal("missing replacement session after revoking the login source")
	}
	store := session.NewSessions(a.pool, time.Hour)
	for token, want := range map[string]bool{b.portal.Value: false, second.Value: false, a.access.Value: true, cookies[0].Value: true} {
		if active, err := store.Active(ctx, token); err != nil || active != want {
			t.Fatalf("wrong session revocation: %v, want %t", err, want)
		}
	}
	var limited bool
	digest, _ := session.Digest(cookies[0].Value)
	old, _ := session.Digest(b.portal.Value)
	if err := a.pool.QueryRow(ctx, `SELECT n.expires_at=o.expires_at AND n.otp_verified_at IS NULL AND n.authentication_method='totp'
		FROM sessions n,sessions o WHERE n.session_digest=$1 AND o.session_digest=$2`, digest, old).Scan(&limited); err != nil || !limited {
		t.Fatal("session replacement extended lifetime or elevated privileges")
	}
	next := b
	next.portal = cookies[0]
	next.call(t, authhttp.GitHubStepUpOptions, `{"method":"email"}`, 400)
	if _, err := store.Abandon(ctx, githubChange, b.portal.Value, false); err != nil {
		t.Fatal(err)
	}
	if active, err := store.Active(ctx, cookies[0].Value); err != nil || active {
		t.Fatal("cancellation did not fence the replacement session")
	}
}
