package oauth

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth"
	"golang.org/x/oauth2"
)

const GitHubCallback = "/api/v1/auth/oauth/github/callback"

type github struct {
	app    oauth2.Config
	client *http.Client
}

func newGitHub(id, secret, origin string) github {
	return github{
		app: oauth2.Config{
			ClientID: id, ClientSecret: secret, RedirectURL: origin + GitHubCallback,
			Endpoint: oauth2.Endpoint{
				AuthURL:   "https://github.com/login/oauth/authorize",
				TokenURL:  "https://github.com/login/oauth/access_token",
				AuthStyle: oauth2.AuthStyleInParams,
			},
		},
		client: &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		}},
	}
}

func (g *github) enabled() bool {
	return g.app.ClientID != "" && g.app.ClientSecret != ""
}

// Derive a fresh verifier from independent random inputs without persisting it across the redirect.
// 使用两个独立的随机值派生本次校验码，跨站跳转期间不保存校验码原文。
func (g *github) verifier(state, browser string) string {
	mac := hmac.New(sha256.New, []byte(g.app.ClientSecret))
	_, _ = io.WriteString(mac, "xca/github/pkce/v1\x00"+state+"\x00"+browser)
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func (g *github) authorize(state, browser string) string {
	return g.app.AuthCodeURL(state,
		oauth2.S256ChallengeOption(g.verifier(state, browser)),
		oauth2.SetAuthURLParam("allow_signup", "false"),
		oauth2.SetAuthURLParam("prompt", "select_account"))
}

func (g *github) subject(ctx context.Context, state, browser, code string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	ctx = context.WithValue(ctx, oauth2.HTTPClient, g.client)
	token, err := g.app.Exchange(ctx, code, oauth2.VerifierOption(g.verifier(state, browser)))
	if err != nil {
		var failure *oauth2.RetrieveError
		if errors.As(err, &failure) && failure.ErrorCode == "bad_verification_code" {
			return "", ErrInvalid
		}
		return "", auth.ErrUnavailable
	}
	// A dedicated login app must not silently inherit permissions from a broader grant.
	// 登录专用应用不得沿用曾经授予的额外权限。
	if scope := token.Extra("scope"); scope != nil && scope != "" || !strings.EqualFold(token.Type(), "bearer") || !token.Valid() {
		return "", auth.ErrUnavailable
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://api.github.com/user", nil)
	if err != nil {
		return "", auth.ErrUnavailable
	}
	token.SetAuthHeader(req)
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "XCA-Portal")
	resp, err := g.client.Do(req)
	if err != nil {
		return "", auth.ErrUnavailable
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", auth.ErrUnavailable
	}
	const maxUserBytes = 64 << 10
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxUserBytes+1))
	var user struct {
		ID uint64 `json:"id"`
	}
	if err != nil || len(body) > maxUserBytes || json.Unmarshal(body, &user) != nil || user.ID == 0 {
		return "", auth.ErrUnavailable
	}
	return strconv.FormatUint(user.ID, 10), nil
}
