//go:build integration

package oauth

import (
	"errors"
	"testing"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/ratelimit"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/session"
)

func TestGitHubBrowserAndSessionGuards(t *testing.T) {
	s := setup(t)
	ctx := t.Context()
	a := account(t, s, "alice")
	other := account(t, s, "alice")
	b := account(t, s, "bob")
	check := func(f flow, code string, want error) {
		t.Helper()
		if _, handle, err := s.Callback(ctx, f.browser, f.state, code); !errors.Is(err, want) || handle != "" {
			t.Fatalf("callback: %v want %v", err, want)
		}
	}
	old := start(t, s, a, "bind", "", "")
	current := start(t, s, a, "bind", old.browser, "")
	check(old, "code", ErrInvalid)
	check(flow{browser: old.browser, state: current.state}, "code", ErrInvalid)
	check(current, "", ErrDenied)
	check(current, "code", ErrInvalid)
	f := complete(t, s, start(t, s, a, "bind", "", ""), "bind")
	check(f, "code", ErrInvalid)
	if got, err := s.Bindings(ctx, a.token, a.user); err != nil || got.Binding != nil {
		t.Fatalf("callback committed a binding: %v", err)
	}
	if _, _, _, err := s.Finish(ctx, "login", "", "", f.browser, f.handle, operation(1)); !errors.Is(err, ErrInvalid) {
		t.Fatalf("bind handle used for login: %v", err)
	}
	for i, input := range []actor{other, b, {a.token, b.user}} {
		if _, _, _, err := s.Finish(ctx, "bind", input.token, input.user, f.browser, f.handle, operation(i+2)); !errors.Is(err, ErrInvalid) && !errors.Is(err, ErrSession) {
			t.Fatalf("cross-session confirmation: %v", err)
		}
	}
	if _, err := s.pool.Exec(ctx, `UPDATE sessions SET otp_verified_at=now()-interval '6 minutes' WHERE user_id=$1`, a.user); err != nil {
		t.Fatal(err)
	}
	if _, _, _, err := s.Finish(ctx, "bind", a.token, a.user, f.browser, f.handle, operation(5)); !errors.Is(err, ErrRecent) {
		t.Fatalf("stale verification at confirmation: %v", err)
	}
	if _, _, err := s.Start(ctx, "bind", a.token, a.user, "", "", source); !errors.Is(err, ErrRecent) {
		t.Fatalf("stale verification at start: %v", err)
	}
	f = complete(t, s, start(t, s, b, "bind", "", ""), "bind")
	late := start(t, s, b, "bind", "", "")
	if _, err := s.pool.Exec(ctx, `UPDATE oauth_flows SET created_at=now()-interval '6 minutes',expires_at=now()-interval '1 minute'`); err != nil {
		t.Fatal(err)
	}
	check(late, "code", ErrInvalid)
	if _, _, _, err := s.Finish(ctx, "bind", b.token, b.user, f.browser, f.handle, operation(6)); !errors.Is(err, ErrInvalid) {
		t.Fatalf("expired result accepted: %v", err)
	}
}

func TestGitHubConcurrentBindingAndAbandon(t *testing.T) {
	s := setup(t)
	ctx := t.Context()
	actors := []actor{account(t, s, "alice"), account(t, s, "bob")}
	flows := make([]flow, len(actors))
	for i, a := range actors {
		flows[i] = complete(t, s, start(t, s, a, "bind", "", ""), "bind")
	}
	store := session.NewSessions(s.pool, time.Hour)
	if _, err := store.Abandon(ctx, operation(1), actors[0].token, false); err != nil {
		t.Fatal(err)
	}
	if _, _, _, err := s.Finish(ctx, "bind", actors[0].token, actors[0].user, flows[0].browser, flows[0].handle, operation(1)); !errors.Is(err, auth.ErrOperationAbandoned) {
		t.Fatalf("late bind was not fenced: %v", err)
	}
	type outcome struct {
		index int
		err   error
	}
	results := make(chan outcome, 2)
	for i, a := range actors {
		go func() {
			_, _, _, err := s.Finish(ctx, "bind", a.token, a.user, flows[i].browser, flows[i].handle, operation(i+2))
			results <- outcome{i, err}
		}()
	}
	win, lose := <-results, <-results
	if win.err != nil {
		win, lose = lose, win
	}
	if win.err != nil || !(errors.Is(lose.err, ErrConflict) || errors.Is(lose.err, ErrInvalid)) {
		t.Fatalf("expected one winning binding: %v %v", win.err, lose.err)
	}
	a, b := actors[win.index], actors[lose.index]
	login := func(n int) string {
		t.Helper()
		f := complete(t, s, start(t, s, actor{}, "login", "", ""), "login")
		token, id, _, err := s.Finish(ctx, "login", "", "", f.browser, f.handle, operation(n))
		if err != nil || id.UserID != a.user {
			t.Fatalf("incorrect binding after race: %+v %v", id, err)
		}
		return token
	}
	first := login(4)
	if _, err := store.Abandon(ctx, operation(4), "", false); err != nil {
		t.Fatal(err)
	}
	if active, err := store.Active(ctx, first); err != nil || active {
		t.Fatalf("cancelled login retained a session: %v", err)
	}
	if _, err := store.Abandon(ctx, operation(win.index+2), b.token, false); err == nil {
		t.Fatal("different actor could abandon a binding")
	}
	token := login(5)
	if _, err := store.Abandon(ctx, operation(win.index+2), a.token, false); err != nil {
		t.Fatal(err)
	}
	if active, err := store.Active(ctx, token); err != nil || active {
		t.Fatalf("abandoned binding retained a session: %v", err)
	}
	stale := flows[lose.index]
	if _, _, _, err := s.Finish(ctx, "bind", b.token, b.user, stale.browser, stale.handle, operation(8)); !errors.Is(err, ErrInvalid) {
		t.Fatalf("a previous confirmation survived unlinking the winning account: %v", err)
	}
	id := bind(t, s, a, 6)
	if _, err := store.Abandon(ctx, operation(win.index+2), a.token, false); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Unbind(ctx, a.token, a.user, id, operation(7)); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Abandon(ctx, operation(7), a.token, false); err != nil {
		t.Fatal(err)
	}
	if result, err := s.Bindings(ctx, a.token, a.user); err != nil || result.Binding != nil {
		t.Fatalf("unlink was reversed: %v", err)
	}
}

func TestGitHubLogoutAndAccountDeactivation(t *testing.T) {
	s := setup(t)
	ctx := t.Context()
	a := account(t, s, "alice")
	f := complete(t, s, start(t, s, a, "bind", "", ""), "bind")
	if err := session.NewSessions(s.pool, time.Hour).Revoke(ctx, a.token); err != nil {
		t.Fatal(err)
	}
	if _, _, _, err := s.Finish(ctx, "bind", a.token, a.user, f.browser, f.handle, operation(1)); !errors.Is(err, ErrSession) {
		t.Fatalf("logged-out session could still bind: %v", err)
	}
	a = account(t, s, "alice")
	bind(t, s, a, 2)
	pending := complete(t, s, start(t, s, actor{}, "login", "", ""), "login")
	if _, err := s.pool.Exec(ctx, `UPDATE users SET status='disabled' WHERE id=$1`, a.user); err != nil {
		t.Fatal(err)
	}
	if token, _, _, err := s.Finish(ctx, "login", "", "", pending.browser, pending.handle, operation(3)); !errors.Is(err, ErrInvalid) || token != "" {
		t.Fatalf("login succeeded after account deactivation: %v", err)
	}
	disabled := start(t, s, actor{}, "login", "", "")
	if _, handle, err := s.Callback(ctx, disabled.browser, disabled.state, "code"); !errors.Is(err, ErrInvalid) || handle != "" {
		t.Fatalf("callback distinguished a disabled account from an unlinked one: %v", err)
	}
}

func TestGitHubRateLimitSpansInstances(t *testing.T) {
	s := setup(t)
	a := account(t, s, "alice")
	for range 6 {
		start(t, s, a, "bind", "", "")
	}
	other := *s
	var limit *ratelimit.Error
	if _, _, err := other.Start(t.Context(), "bind", a.token, a.user, "", "", source); !errors.As(err, &limit) || limit.RetryAfterSeconds < 1 {
		t.Fatalf("missing account throttle: %v", err)
	}
}
