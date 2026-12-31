package oauth

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"testing"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth"
	"golang.org/x/oauth2"
)

type providerTransport func(*http.Request) (*http.Response, error)

func (f providerTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func response(status int, contentType, body string) *http.Response {
	return &http.Response{StatusCode: status, Header: http.Header{"Content-Type": {contentType}}, Body: io.NopCloser(strings.NewReader(body))}
}

const (
	origin    = "https://portal.example.invalid"
	tokenForm = "access_token=private-token&scope=&token_type=bearer"
	formType  = "application/x-www-form-urlencoded"
)

func TestGitHubExchange(t *testing.T) {
	g := newGitHub("client", "private-secret", origin)
	state, browser := strings.Repeat("A", 43), strings.Repeat("B", 43)
	u, err := url.Parse(g.authorize(state, browser))
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()
	if u.Scheme != "https" || u.Host != "github.com" || u.Path != "/login/oauth/authorize" || q.Get("state") != state ||
		q.Get("client_id") != "client" || q.Get("redirect_uri") != origin+GitHubCallback || q.Get("response_type") != "code" ||
		q.Get("code_challenge_method") != "S256" || q.Get("prompt") != "select_account" || q.Get("allow_signup") != "false" ||
		q.Has("scope") || q.Has("code_verifier") || strings.Contains(u.String(), "private-secret") || strings.Contains(u.String(), browser) {
		t.Fatalf("unexpected public authorization request: %s", u)
	}
	for _, other := range []string{g.authorize(state, browser+"x"), g.authorize(state+"x", browser)} {
		if strings.Contains(other, q.Get("code_challenge")) {
			t.Fatal("challenge did not bind both browser and state")
		}
	}
	var requests int
	g.client.Transport = providerTransport(func(r *http.Request) (*http.Response, error) {
		requests++
		switch r.URL.String() {
		case "https://github.com/login/oauth/access_token":
			if err := r.ParseForm(); err != nil {
				t.Fatal(err)
			}
			v := r.PostForm.Get("code_verifier")
			if r.Method != "POST" || r.Header.Get("Authorization") != "" || len(v) != 43 || oauth2.S256ChallengeFromVerifier(v) != q.Get("code_challenge") ||
				r.PostForm.Get("client_id") != "client" || r.PostForm.Get("client_secret") != "private-secret" ||
				r.PostForm.Get("redirect_uri") != origin+GitHubCallback || r.PostForm.Get("code") != "private-code" {
				t.Fatal("exchange missing client credentials, redirect URI, code or PKCE proof")
			}
			return response(200, formType, tokenForm), nil
		case "https://api.github.com/user":
			if r.Method != "GET" || r.Header.Get("Authorization") != "Bearer private-token" || r.UserAgent() == "" {
				t.Fatal("invalid profile request")
			}
			return response(200, "application/json", `{"id":9007199254740993,"login":"renamed","email":"someone@example.invalid"}`), nil
		default:
			t.Fatalf("unexpected upstream request: %s", r.URL)
			return nil, nil
		}
	})
	subject, err := g.subject(t.Context(), state, browser, "private-code")
	if err != nil || subject != "9007199254740993" || requests != 2 {
		t.Fatalf("must use exact numeric ID, not a name or email: %q %d %v", subject, requests, err)
	}
}

func TestGitHubFailureLogs(t *testing.T) {
	var logs strings.Builder
	previous := slog.Default()
	t.Cleanup(func() { slog.SetDefault(previous) })
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
	g := newGitHub("client", "private-secret", origin)
	g.client.Transport = providerTransport(func(r *http.Request) (*http.Response, error) {
		if r.Method == http.MethodPost {
			return response(200, formType, tokenForm), nil
		}
		return nil, context.DeadlineExceeded
	})
	_, err := g.subject(t.Context(), "private-state", "private-browser", "private-code")
	if !errors.Is(err, auth.ErrUnavailable) || !strings.Contains(logs.String(), "stage=profile reason=timeout") {
		t.Fatal("missing profile timeout diagnostic")
	}
	g.client.Transport = providerTransport(func(*http.Request) (*http.Response, error) {
		return response(400, formType, "error=private-error&error_description=private-description"), nil
	})
	_, err = g.subject(t.Context(), "private-state", "private-browser", "private-code")
	if !errors.Is(err, auth.ErrUnavailable) || !strings.Contains(logs.String(), "stage=exchange reason=rejected status=400") ||
		strings.Contains(logs.String(), "private-") {
		t.Fatal("missing or unsafe exchange diagnostic")
	}
}

func TestGitHubRejectsUntrustedResponses(t *testing.T) {
	for _, tc := range []struct {
		name, token, profile string
		status               int
		want                 error
	}{
		{"bad code", "error=bad_verification_code&error_description=private", "", 200, ErrInvalid},
		{"wrong client", "error=incorrect_client_credentials", "", 200, auth.ErrUnavailable},
		{"overbroad grant", "access_token=private&scope=repo&token_type=bearer", "", 200, auth.ErrUnavailable},
		{"not bearer", "access_token=private&token_type=other", "", 200, auth.ErrUnavailable},
		{"redirect exchange", tokenForm, "", 307, auth.ErrUnavailable},
		{"redirect profile", tokenForm, "{}", 302, auth.ErrUnavailable},
		{"rate limit", tokenForm, `{"message":"private"}`, 429, auth.ErrUnavailable},
		{"only email", tokenForm, `{"email":"person@example.invalid"}`, 200, auth.ErrUnavailable},
		{"zero", tokenForm, `{"id":0}`, 200, auth.ErrUnavailable},
		{"fraction", tokenForm, `{"id":1.5}`, 200, auth.ErrUnavailable},
		{"quoted", tokenForm, `{"id":"123"}`, 200, auth.ErrUnavailable},
		{"trailing", tokenForm, `{"id":123}{}`, 200, auth.ErrUnavailable},
		{"oversized", tokenForm, `{"id":1,"login":"` + strings.Repeat("x", 1<<16) + `"}`, 200, auth.ErrUnavailable},
	} {
		t.Run(tc.name, func(t *testing.T) {
			g := newGitHub("client", "private-secret", origin)
			calls := 0
			g.client.Transport = providerTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				if calls == 1 && tc.profile != "" {
					return response(200, formType, tc.token), nil
				}
				if calls > 2 || calls == 2 && tc.profile == "" || r.URL.Host == "other.example.invalid" {
					t.Fatal("unexpected retry, redirect or profile lookup")
				}
				res := response(tc.status, formType, tc.token)
				if calls == 2 {
					res = response(tc.status, "application/json", tc.profile)
				}
				res.Header.Set("Location", "https://other.example.invalid/")
				return res, nil
			})
			id, err := g.subject(t.Context(), "state", "browser", "private-code")
			if id != "" || !errors.Is(err, tc.want) || strings.Contains(err.Error(), "private") {
				t.Fatalf("unexpected result %q %v", id, err)
			}
		})
	}
}
