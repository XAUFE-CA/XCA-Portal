//go:build integration

package oauth

import (
	"errors"
	"fmt"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/session"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/config"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/testdb"
	"github.com/XAUFE-CA/XCA-Portal/backend/migrations"
	"github.com/jackc/pgx/v5/pgxpool"
)

var source = netip.MustParseAddr("192.0.2.13")

type actor struct{ token, user string }

type flow struct{ browser, state, handle string }

func setup(t *testing.T) *Service {
	t.Helper()
	dsn := testdb.New(t)
	if err := migrations.Up(dsn); err != nil {
		t.Fatal(err)
	}
	db, err := pgxpool.New(t.Context(), dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)
	s := New(db, &config.Config{
		PublicOrigin: origin, GitHubClientID: "client", GitHubClientSecret: "secret",
		RateLimitHMACKey: []byte(strings.Repeat("r", 32)), SessionTTL: time.Hour,
		Passkeys: config.PasskeyConfig{RecentOTP: 5 * time.Minute},
	})
	s.github.client.Transport = providerTransport(func(r *http.Request) (*http.Response, error) {
		switch r.URL.String() {
		case "https://github.com/login/oauth/access_token":
			return response(200, formType, tokenForm), nil
		case "https://api.github.com/user":
			return response(200, "application/json", `{"id":123456,"login":"alice","email":"alice@example.invalid"}`), nil
		default:
			return nil, fmt.Errorf("unexpected provider request: %s", r.URL)
		}
	})
	return s
}

func account(t *testing.T, s *Service, name string) actor {
	t.Helper()
	token, digest, err := session.NewToken()
	if err != nil {
		t.Fatal(err)
	}
	var user string
	err = s.pool.QueryRow(t.Context(), `WITH account AS (
		INSERT INTO users(email,login_name,display_name) VALUES ($1,$2,$2)
		ON CONFLICT (email) DO UPDATE SET login_name=excluded.login_name RETURNING id
	) INSERT INTO sessions(user_id,session_digest,expires_at,otp_verified_at,authentication_method)
		SELECT id,$3,now()+interval '1 hour',now(),'email_otp' FROM account RETURNING user_id::text`,
		name+"@example.invalid", name, digest[:]).Scan(&user)
	if err != nil {
		t.Fatal(err)
	}
	return actor{token, user}
}

func operation(n int) string { return fmt.Sprintf("11111111-1111-4111-8111-%012d", n) }

func start(t *testing.T, s *Service, a actor, purpose, previous, oidc string) flow {
	t.Helper()
	u, cookie, err := s.Start(t.Context(), purpose, a.token, a.user, previous, oidc, source)
	if err != nil {
		t.Fatalf("start %s: %v", purpose, err)
	}
	parsed, err := url.Parse(u)
	if err != nil || strings.Contains(u, cookie) || oidc != "" && strings.Contains(u, oidc) {
		t.Fatal("invalid redirect or exposed browser continuation")
	}
	return flow{browser: cookie, state: parsed.Query().Get("state")}
}

func complete(t *testing.T, s *Service, f flow, purpose string) flow {
	t.Helper()
	got, handle, err := s.Callback(t.Context(), f.browser, f.state, "private-code")
	if _, ok := session.Digest(handle); !ok || got != purpose || err != nil {
		t.Fatalf("callback %s: got %q, valid handle=%t, %v", purpose, got, ok, err)
	}
	f.handle = handle
	return f
}

func bind(t *testing.T, s *Service, a actor, n int) string {
	t.Helper()
	f := complete(t, s, start(t, s, a, "bind", "", ""), "bind")
	if token, _, _, err := s.Finish(t.Context(), "bind", a.token, a.user, f.browser, f.handle, operation(n)); err != nil || token != "" {
		t.Fatalf("confirm bind: %v", err)
	}
	b, err := s.Bindings(t.Context(), a.token, a.user)
	if err != nil || !b.Enabled || b.UserID != a.user || b.Binding == nil || b.Binding.Provider != "github" || b.Binding.LastUsedAt != nil {
		t.Fatalf("binding list: %+v %v", b, err)
	}
	return b.Binding.ID
}

func TestGitHubBindingAndSessionLifecycle(t *testing.T) {
	s := setup(t)
	ctx := t.Context()
	a := account(t, s, "alice")
	guest := actor{}
	unknown := start(t, s, guest, "login", "", "")
	if _, handle, err := s.Callback(ctx, unknown.browser, unknown.state, "code"); !errors.Is(err, ErrInvalid) || handle != "" {
		t.Fatalf("matched by email or username: %v", err)
	}
	var unchanged bool
	if err := s.pool.QueryRow(ctx, `SELECT (SELECT count(*) FROM users)=1 AND (SELECT count(*) FROM sessions)=1 AND NOT EXISTS(SELECT FROM oauth_bindings)`).Scan(&unchanged); err != nil || !unchanged {
		t.Fatalf("unknown identity changed accounts or sessions: %v", err)
	}
	before := start(t, s, guest, "login", "", "")
	id := bind(t, s, a, 1)
	if _, _, err := s.Callback(ctx, before.browser, before.state, "code"); !errors.Is(err, ErrInvalid) {
		t.Fatalf("accepted authorization begun before binding: %v", err)
	}
	oidc := strings.Repeat("A", 43)
	f := complete(t, s, start(t, s, guest, "login", "", oidc), "login")
	if _, _, _, err := s.Finish(ctx, "login", "", "", f.browser+"x", f.handle, operation(2)); !errors.Is(err, ErrInvalid) {
		t.Fatalf("wrong browser accepted: %v", err)
	}
	token, identity, continuation, err := s.Finish(ctx, "login", "", "", f.browser, f.handle, operation(3))
	if err != nil || identity.UserID != a.user || identity.LoginName != "alice" || continuation != oidc {
		t.Fatalf("login or OIDC continuation: %+v %v", identity, err)
	}
	digest, ok := session.Digest(token)
	var valid bool
	err = s.pool.QueryRow(ctx, `SELECT s.authentication_method='oauth_github' AND s.otp_verified_at IS NULL AND b.last_used_at IS NOT NULL
		FROM sessions s JOIN oauth_bindings b ON s.oauth_binding_id=b.id WHERE s.session_digest=$1 AND b.id=$2 AND b.user_id=s.user_id`, digest, id).Scan(&valid)
	if !ok || !valid || err != nil {
		t.Fatalf("incorrect login source or OTP proof: %v", err)
	}
	if _, _, _, err = s.Finish(ctx, "login", "", "", f.browser, f.handle, operation(4)); !errors.Is(err, ErrInvalid) {
		t.Fatalf("repeated login: %v", err)
	}
	if _, err = s.Unbind(ctx, token, a.user, id, operation(5)); !errors.Is(err, ErrRecent) {
		t.Fatalf("GitHub session acted as email verification: %v", err)
	}
	pending := complete(t, s, start(t, s, guest, "login", "", ""), "login")
	off := New(s.pool, &config.Config{Passkeys: config.PasskeyConfig{RecentOTP: 5 * time.Minute}})
	if list, err := off.Bindings(ctx, a.token, a.user); err != nil || list.Enabled || list.Binding == nil || list.Binding.LastUsedAt == nil {
		t.Fatalf("list when disabled: %+v %v", list, err)
	}
	if _, err = off.Unbind(ctx, a.token, a.user, id, operation(6)); err != nil {
		t.Fatal(err)
	}
	store := session.NewSessions(s.pool, time.Hour)
	for input, want := range map[string]bool{token: false, a.token: true} {
		if active, err := store.Active(ctx, input); err != nil || active != want {
			t.Fatalf("unexpected revocation: active=%t want=%t %v", active, want, err)
		}
	}
	newID := bind(t, s, a, 7)
	if newID == id {
		t.Fatal("reused deleted binding")
	}
	if _, _, _, err = s.Finish(ctx, "login", "", "", pending.browser, pending.handle, operation(8)); !errors.Is(err, ErrInvalid) {
		t.Fatalf("stale authorization followed replacement binding: %v", err)
	}
}
