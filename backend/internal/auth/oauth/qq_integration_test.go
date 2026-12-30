//go:build integration

package oauth

import (
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/session"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/config"
	"github.com/jackc/pgx/v5"
)

func qqService(s *Service, appID string) *Service {
	q := newQQ(appID, "test-private-key", origin)
	q.client.Transport = providerTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Path == "/oauth2.0/token" {
			return response(200, "application/json", qqToken), nil
		}
		return response(200, "application/json", strings.Replace(qqIdentity, testQQID, appID, 1)), nil
	})
	opts := *s.settings
	opts.qq = q
	return (&Service{settings: &opts, provider: &opts.github}).ForQQ()
}

func bindQQ(t *testing.T, q *Service, a actor, f flow, n int) string {
	t.Helper()
	ctx := t.Context()
	if token, _, _, err := q.Finish(ctx, "bind", a.token, a.user, f.browser, f.handle, operation(n)); err != nil || token != "" {
		t.Fatalf("confirm QQ binding: %v", err)
	}
	list, err := q.Bindings(ctx, a.token, a.user)
	if err != nil || list.QQ == nil || !list.QQ.Enabled || list.QQ.Binding == nil || list.QQ.Binding.Provider != "qq" || list.QQ.Binding.LastUsedAt != nil {
		t.Fatalf("missing new QQ binding: %v", err)
	}
	return list.QQ.Binding.ID
}

func loginWith(t *testing.T, s *Service, a actor, n int) string {
	t.Helper()
	oidc := strings.Repeat("Q", 43)
	f := complete(t, s, start(t, s, actor{}, "login", "", oidc), "login")
	token, identity, continuation, err := s.Finish(t.Context(), "login", "", "", f.browser, f.handle, operation(n))
	if err != nil || token == "" || identity.UserID != a.user || continuation != oidc {
		t.Fatalf("%s login or OIDC continuation: %v", s.name, err)
	}
	return token
}

func TestQQAndGitHubHaveIndependentFlowsAndSessions(t *testing.T) {
	ctx := t.Context()
	s := setup(t)
	q := qqService(s, testQQID)
	a := account(t, s, "member")
	f := start(t, q, a, "bind", "", "")
	if _, _, err := s.Callback(ctx, f.browser, f.state, "code"); !errors.Is(err, ErrInvalid) {
		t.Fatalf("GitHub consumed QQ callback: %v", err)
	}
	f = complete(t, q, f, "bind")
	ghID := bind(t, s, a, 1)
	if _, _, _, err := s.Finish(ctx, "bind", a.token, a.user, f.browser, f.handle, operation(2)); !errors.Is(err, ErrInvalid) {
		t.Fatalf("GitHub consumed QQ confirmation: %v", err)
	}
	qqID := bindQQ(t, q, a, f, 3)
	if _, err := q.Unbind(ctx, a.token, a.user, ghID, operation(4)); err == nil {
		t.Fatal("QQ unlinked a GitHub binding")
	}
	ghToken := loginWith(t, s, a, 5)
	qqToken := loginWith(t, q, a, 6)
	digest, _ := session.Digest(qqToken)
	var tracked bool
	err := q.pool.QueryRow(ctx, `SELECT authentication_method='oauth_qq' AND otp_verified_at IS NULL AND oauth_binding_id=$2
		FROM sessions WHERE session_digest=$1`, digest, qqID).Scan(&tracked)
	if err != nil || !tracked {
		t.Fatalf("QQ authentication source or email verification recorded incorrectly: %v", err)
	}
	if _, err := q.Unbind(ctx, qqToken, a.user, qqID, operation(7)); !errors.Is(err, ErrRecent) {
		t.Fatalf("QQ sign-in alone authorized link management: %v", err)
	}
	v := NewVerifier(q, nil, nil)
	subject, err := v.subject(ctx, ghToken, a.user)
	if err != nil {
		t.Fatal(err)
	}
	proof, err := v.issue(ctx, subject, func(save saveProof) error {
		return pgx.BeginFunc(ctx, q.pool, func(tx pgx.Tx) error { return save(tx, nil, nil) })
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.WithVerification(proof).Unbind(ctx, ghToken, a.user, ghID, operation(8)); !errors.Is(err, ErrRecent) {
		t.Fatalf("QQ verification authorized GitHub management: %v", err)
	}
	if replacement, err := q.WithVerification(proof).Unbind(ctx, ghToken, a.user, qqID, operation(9)); err != nil || replacement != "" {
		t.Fatalf("unlinking QQ replaced an unrelated GitHub session: %v", err)
	}
	store := session.NewSessions(s.pool, time.Hour)
	for token, want := range map[string]bool{qqToken: false, ghToken: true, a.token: true} {
		if active, err := store.Active(ctx, token); err != nil || active != want {
			t.Fatalf("session revocation followed the wrong binding: got %v, want %v: %v", active, want, err)
		}
	}
	list, err := q.Bindings(ctx, ghToken, a.user)
	if err != nil || list.QQ == nil || list.QQ.Binding != nil || list.Binding == nil || list.Binding.ID != ghID {
		t.Fatalf("GitHub binding not preserved: %v", err)
	}
}

func TestQQOnlyRecognizesOpenIDWithinItsOwnApp(t *testing.T) {
	ctx := t.Context()
	s := setup(t)
	q := qqService(s, testQQID)
	a := account(t, s, "invited")
	unknown := func(app *Service) {
		t.Helper()
		f := start(t, app, actor{}, "login", "", "")
		if _, handle, err := app.Callback(ctx, f.browser, f.state, "code"); !errors.Is(err, ErrInvalid) || handle != "" {
			t.Fatalf("unbound OpenID received a login handle: %v", err)
		}
	}
	unknown(q)
	qqID := bindQQ(t, q, a, complete(t, q, start(t, q, a, "bind", "", ""), "bind"), 1)
	unknown(qqService(s, "100002"))
	var unchanged bool
	if err := q.pool.QueryRow(ctx, `SELECT (SELECT count(*) FROM users)=1 AND (SELECT count(*) FROM sessions)=1
		AND (SELECT count(*) FROM oauth_bindings)=1`).Scan(&unchanged); err != nil || !unchanged {
		t.Fatalf("unrecognized QQ identity changed portal records: %v", err)
	}
	token := loginWith(t, q, a, 2)
	off := New(s.pool, &config.Config{Passkeys: config.PasskeyConfig{RecentOTP: 5 * time.Minute}}).ForQQ()
	list, err := off.Bindings(ctx, a.token, a.user)
	if err != nil || list.QQ == nil || list.QQ.Enabled || list.QQ.Binding == nil || list.QQ.Binding.LastUsedAt == nil {
		t.Fatalf("disabled QQ hid an existing link or lost its last sign-in: %v", err)
	}
	if _, err := off.Unbind(ctx, a.token, a.user, qqID, operation(3)); err != nil {
		t.Fatal(err)
	}
	store := session.NewSessions(q.pool, time.Hour)
	if active, err := store.Active(ctx, token); err != nil || active {
		t.Fatalf("disabled QQ left a session active: %v", err)
	}
	if list, err = off.Bindings(ctx, a.token, a.user); err != nil || list.QQ != nil {
		t.Fatalf("disabled QQ still offered after unlinking: %v", err)
	}
}

func TestQQAbandonOnlyReversesItsOwnBinding(t *testing.T) {
	ctx := t.Context()
	s := setup(t)
	q := qqService(s, testQQID)
	a := account(t, s, "member")
	ghID := bind(t, s, a, 1)
	bindQQ(t, q, a, complete(t, q, start(t, q, a, "bind", "", ""), "bind"), 2)
	token := loginWith(t, q, a, 3)
	pending := complete(t, s, start(t, s, actor{}, "login", "", ""), "login")
	store := session.NewSessions(q.pool, time.Hour)
	if _, err := store.Abandon(ctx, operation(2), a.token, false); err != nil {
		t.Fatal(err)
	}
	if active, err := store.Active(ctx, token); err != nil || active {
		t.Fatalf("abandoned QQ binding retained a session: %v", err)
	}
	if _, _, _, err := s.Finish(ctx, "login", "", "", pending.browser, pending.handle, operation(4)); err != nil {
		t.Fatalf("abandoning QQ invalidated an unrelated GitHub login: %v", err)
	}
	list, err := q.Bindings(ctx, a.token, a.user)
	if err != nil || list.QQ == nil || list.QQ.Binding != nil || list.Binding == nil || list.Binding.ID != ghID {
		t.Fatalf("abandon changed an unrelated link: %v", err)
	}
}
