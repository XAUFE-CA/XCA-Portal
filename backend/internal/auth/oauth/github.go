package oauth

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"strconv"
	"strings"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth"
	"golang.org/x/oauth2"
)

const (
	GitHubCallback = "/api/v1/auth/oauth/github/callback"
	GitHubIssuer   = "https://github.com/login/oauth"
)

func newGitHub(id, secret, origin string) provider {
	return provider{
		name: "github", namespace: "github.com",
		app: oauth2.Config{
			ClientID: id, ClientSecret: secret, RedirectURL: origin + GitHubCallback,
			Endpoint: oauth2.Endpoint{
				AuthURL:   GitHubIssuer + "/authorize",
				TokenURL:  GitHubIssuer + "/access_token",
				AuthStyle: oauth2.AuthStyleInParams,
			},
		},
		client: loginClient(),
	}
}

// Derive a fresh verifier from independent random inputs without persisting it across the redirect.
// 使用两个独立的随机值派生本次校验码，跨站跳转期间不保存校验码原文。
func (g *provider) verifier(state, browser string) string {
	mac := hmac.New(sha256.New, []byte(g.app.ClientSecret))
	_, _ = io.WriteString(mac, "xca/github/pkce/v1\x00"+state+"\x00"+browser)
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

// Never log upstream errors: they can include URLs, response bodies or tokens.
// 外站错误可能包含地址、响应正文或令牌，只记录固定分类。
func githubFailure(stage, reason string, status int, err error) error {
	var network net.Error
	switch {
	case errors.Is(err, context.Canceled):
		reason = "canceled"
	case errors.Is(err, context.DeadlineExceeded) || errors.As(err, &network) && network.Timeout():
		reason = "timeout"
	}
	slog.Warn("github oauth failed", "stage", stage, "reason", reason, "status", status)
	if reason == "bad_verification_code" {
		return ErrInvalid
	}
	return auth.ErrUnavailable
}

func (g *provider) githubSubject(ctx context.Context, state, browser, code string) (string, error) {
	ctx = context.WithValue(ctx, oauth2.HTTPClient, g.client)
	token, err := g.app.Exchange(ctx, code, oauth2.VerifierOption(g.verifier(state, browser)))
	if err != nil {
		var failure *oauth2.RetrieveError
		if errors.As(err, &failure) {
			reason := "rejected"
			switch failure.ErrorCode {
			case "bad_verification_code", "incorrect_client_credentials", "redirect_uri_mismatch":
				reason = failure.ErrorCode
			}
			return "", githubFailure("exchange", reason, failure.Response.StatusCode, err)
		}
		return "", githubFailure("exchange", "request_failed", 0, err)
	}
	// A dedicated login app must not silently inherit permissions from a broader grant.
	// 登录专用应用不得沿用曾经授予的额外权限。
	if scope := token.Extra("scope"); scope != nil && scope != "" {
		return "", githubFailure("token", "unexpected_scope", 0, nil)
	}
	if !strings.EqualFold(token.Type(), "bearer") || !token.Valid() {
		return "", githubFailure("token", "invalid_token", 0, nil)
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
		return "", githubFailure("profile", "request_failed", 0, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", githubFailure("profile", "http_error", resp.StatusCode, nil)
	}
	const maxUserBytes = 64 << 10
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxUserBytes+1))
	var user struct {
		ID uint64 `json:"id"`
	}
	if err != nil || len(body) > maxUserBytes || json.Unmarshal(body, &user) != nil || user.ID == 0 {
		return "", githubFailure("profile", "invalid_response", resp.StatusCode, err)
	}
	return strconv.FormatUint(user.ID, 10), nil
}
