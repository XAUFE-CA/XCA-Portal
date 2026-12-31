package oauth

import (
	"context"
	"net/http"
	"time"

	"golang.org/x/oauth2"
)

type provider struct {
	name, namespace string
	app             oauth2.Config
	client          *http.Client
}

func loginClient() *http.Client {
	return &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}}
}

func (p *provider) enabled() bool {
	return p.app.ClientID != "" && p.app.ClientSecret != ""
}

func (p *provider) authorize(state, browser string) string {
	if p.name == "qq" {
		return p.app.AuthCodeURL(state)
	}
	return p.app.AuthCodeURL(state,
		oauth2.S256ChallengeOption(p.verifier(state, browser)),
		oauth2.SetAuthURLParam("allow_signup", "false"),
		oauth2.SetAuthURLParam("prompt", "select_account"))
}

func (p *provider) subject(ctx context.Context, state, browser, code string) (string, error) {
	timeout := 8 * time.Second
	if p.name == "github" {
		// Leave time for the database write and redirect within the 15s proxy deadline.
		// 在代理的 15 秒期限内为写库和重定向预留时间。
		timeout = 13 * time.Second
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	if p.name == "qq" {
		return p.qqSubject(ctx, code)
	}
	return p.githubSubject(ctx, state, browser, code)
}
