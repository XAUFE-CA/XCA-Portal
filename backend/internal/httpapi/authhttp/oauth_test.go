package authhttp_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/config"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/httpapi"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/httpapi/authhttp"
)

const (
	oauthOrigin = "https://portal.example.invalid"
	oauthUUID   = "aabbccdd-1234-4abc-8abc-000000000001"
	oauthState  = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
)

func oauthRouter(t *testing.T, github, qq bool) http.Handler {
	t.Helper()
	cfg := config.Config{Environment: "production", PublicOrigin: oauthOrigin, MaxBodyBytes: 256}
	if github {
		cfg.GitHubClientID, cfg.GitHubClientSecret = "example", "example"
	}
	if qq {
		cfg.QQClientID, cfg.QQClientSecret = "123456", "example"
	}
	h, err := httpapi.NewAuthHandler(nil, nil, cfg)
	if err != nil {
		t.Fatal(err)
	}
	return h
}

func TestOAuthDisabledLeavesManagementAvailable(t *testing.T) {
	for _, deployment := range []struct{ github, qq bool }{{}, {true, false}, {false, true}, {true, true}} {
		h := oauthRouter(t, deployment.github, deployment.qq)
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, httptest.NewRequest("GET", "/api/v1/auth/passkeys/capabilities", nil))
		for name, enabled := range map[string]bool{"github": deployment.github, "qq": deployment.qq} {
			key := `"` + name + `"`
			if rr.Code != 200 || strings.Contains(rr.Body.String(), key+`:true`) != enabled || !enabled && strings.Contains(rr.Body.String(), key) {
				t.Fatalf("%s enabled=%t: %s", name, enabled, rr.Body.String())
			}
		}
	}
	h := oauthRouter(t, false, false)
	for _, tc := range []struct {
		method, path string
		want         int
	}{
		{"POST", authhttp.QQStart, 404},
		{"GET", authhttp.QQCallback + "?code=private", 404},
		{"POST", authhttp.QQStepUpOptions, 403},
		{"POST", authhttp.QQStepUpVerify, 403},
		{"GET", authhttp.QQStepUpOptions, 405},
		{"GET", authhttp.QQStepUpVerify, 405},
		{"POST", authhttp.GitHubStart, 404},
		{"GET", authhttp.GitHubCallback + "?code=private", 404},
		{"POST", authhttp.OAuthFinish, 404},
		{"GET", authhttp.OAuthBindings, 400},
		{"POST", authhttp.OAuthUnbind, 403},
		{"POST", authhttp.GitHubStepUpOptions, 403},
		{"POST", authhttp.GitHubStepUpVerify, 403},
		{"GET", authhttp.GitHubStepUpOptions, 405},
		{"GET", authhttp.GitHubStepUpVerify, 405},
	} {
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, httptest.NewRequest(tc.method, tc.path, nil))
		if rr.Code != tc.want || rr.Header().Get("Set-Cookie") != "" || rr.Header().Get("Location") != "" || strings.Contains(rr.Body.String(), "private") {
			t.Errorf("%s: %d %v %s", tc.path, rr.Code, rr.Header(), rr.Body.String())
		}
	}
}

func TestOAuthProviderSelection(t *testing.T) {
	const finish = `{"purpose":"login","handle":"` + oauthState + `"`
	const unbind = `{"binding_id":"` + oauthUUID + `"`
	check := func(h http.Handler, path, body string, want int) {
		t.Helper()
		r := httptest.NewRequest("POST", path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Origin", oauthOrigin)
		r.Header.Set("X-XCA-Auth-Operation", oauthUUID)
		if path == authhttp.OAuthUnbind {
			r.Header.Set("X-XCA-Expected-User", oauthUUID)
		}
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, r)
		if rr.Code != want || rr.Header().Get("Set-Cookie") != "" || strings.TrimSpace(rr.Body.String()) != `{"error":{"code":"invalid_request"}}` {
			t.Errorf("%s %s: %d %s", path, body, rr.Code, rr.Body.String())
		}
	}
	h := oauthRouter(t, true, true)
	for _, field := range []string{`"provider":null`, `"provider":""`, `"provider":"QQ"`, `"provider":"other"`,
		`"provider":true`, `"provider":"qq","prov\u0069der":"github"`, `"Provider":"qq"`} {
		check(h, authhttp.OAuthFinish, finish+`,`+field+`}`, 400)
		check(h, authhttp.OAuthUnbind, unbind+`,`+field+`}`, 400)
	}
	check(h, authhttp.QQStart, `{"purpose":"login","provider":"qq"}`, 400)
	github := oauthRouter(t, true, false)
	check(github, authhttp.QQStart, `{"purpose":"login"}`, 404)
	check(github, authhttp.OAuthFinish, finish+`,"provider":"qq"}`, 404)
	qq := oauthRouter(t, false, true)
	check(qq, authhttp.GitHubStart, `{"purpose":"login"}`, 404)
	check(qq, authhttp.OAuthFinish, finish+`}`, 404)
	check(qq, authhttp.OAuthFinish, finish+`,"provider":"github"}`, 404)
}

func TestOAuthRequestGuards(t *testing.T) {
	h := oauthRouter(t, true, true)
	const login = `{"purpose":"login"}`
	const finish = `{"purpose":"login","handle":"` + oauthState + `"}`
	const bind = `{"purpose":"bind","handle":"` + oauthState + `"}`
	const unbind = `{"binding_id":"` + oauthUUID + `"}`
	const user, op = "X-XCA-Expected-User", "X-XCA-Auth-Operation"
	for _, tc := range []struct {
		path, body string
		header     string
		values     []string
		want       int
	}{
		{authhttp.QQStart, login, "Origin", []string{"https://graph.qq.com"}, 403},
		{authhttp.QQStart, login, user, []string{oauthUUID}, 400},
		{authhttp.QQStart, `{"purpose":"bind"}`, user, nil, 400},
		{authhttp.QQStart, `{"purpose":"bind","oidc_request":"` + oauthState + `"}`, user, []string{oauthUUID}, 400},
		{authhttp.QQCallback, "", "", nil, 405},
		{authhttp.GitHubStart, login, "Origin", nil, 403},
		{authhttp.GitHubStart, login, "Origin", []string{oauthOrigin, oauthOrigin}, 403},
		{authhttp.GitHubStart, login, "Content-Type", []string{"application/json", "application/json"}, 415},
		{authhttp.GitHubStart, login, user, []string{""}, 400},
		{authhttp.GitHubStart, `{"purpose":"login","purpose":"bind"}`, user, []string{oauthUUID}, 400},
		{authhttp.GitHubStart, `{"purpose":"login","oidc_request":null}`, "", nil, 400},
		{authhttp.GitHubStart, `{"purpose":"login","oidc_request":""}`, "", nil, 400},
		{authhttp.GitHubStart, `{"purpose":"bind","oidc_request":"` + oauthState + `"}`, user, []string{oauthUUID}, 400},
		{authhttp.GitHubStart, `{"purpose":"bind"}`, user, nil, 400},
		{authhttp.GitHubStart, login + `{}`, "", nil, 400},
		{authhttp.GitHubStart, strings.Repeat(" ", 257), "", nil, 413},
		{authhttp.OAuthFinish, finish, op, []string{oauthUUID, oauthUUID}, 400},
		{authhttp.OAuthFinish, finish, op, nil, 400},
		{authhttp.OAuthFinish, finish, user, []string{oauthUUID}, 400},
		{authhttp.OAuthFinish, bind, user, []string{oauthUUID, oauthUUID}, 400},
		{authhttp.OAuthFinish, bind, user, nil, 400},
		{authhttp.OAuthFinish + "?handle=private", finish, "", nil, 400},
		{authhttp.OAuthUnbind, unbind, user, nil, 400},
		{authhttp.OAuthUnbind, unbind, op, []string{"bad"}, 400},
		{authhttp.OAuthUnbind, `{"binding_id":"bad"}`, user, []string{oauthUUID}, 400},
		{authhttp.GitHubCallback, "", "", nil, 405},
	} {
		r := httptest.NewRequest("POST", tc.path, strings.NewReader(tc.body))
		r.Header.Set("Origin", oauthOrigin)
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set(op, oauthUUID)
		if tc.path == authhttp.OAuthUnbind {
			r.Header.Set(user, oauthUUID)
		}
		if tc.header != "" {
			r.Header.Del(tc.header)
			for _, value := range tc.values {
				r.Header.Add(tc.header, value)
			}
		}
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, r)
		if rr.Code != tc.want || rr.Header().Get("Set-Cookie") != "" || rr.Header().Get("Cache-Control") != "no-store" || tc.want == 405 && rr.Header().Get("Allow") != "GET" {
			t.Errorf("%s %s %s: %d %v", tc.path, tc.body, tc.header, rr.Code, rr.Header())
		}
	}
}

func TestGitHubStepUpRequestGuards(t *testing.T) {
	h := oauthRouter(t, false, false)
	const options, verify = authhttp.GitHubStepUpOptions, authhttp.GitHubStepUpVerify
	const user, operation = "X-XCA-Expected-User", "X-XCA-Auth-Operation"
	const email = `{"method":"email"}`
	const totp = `{"method":"totp","code":"012345"}`
	const passkey = `{"method":"passkey","flow_id":"` + oauthState + `","credential":`
	for _, tc := range []struct {
		path, body string
		header     string
		values     []string
		want       int
	}{
		{options, email, "Origin", []string{"https://github.com"}, 403},
		{verify, totp, "Origin", []string{oauthOrigin, oauthOrigin}, 403},
		{options, email, user, nil, 400},
		{verify, totp, user, []string{oauthUUID, oauthUUID}, 400},
		{verify, totp, user, []string{"malformed"}, 400},
		{options, email, operation, []string{oauthUUID}, 400},
		{verify, totp, operation, []string{""}, 400},
		{options, email, "Content-Type", []string{"application/json", "application/json"}, 415},
		{verify, totp, "Content-Type", []string{"text/plain"}, 415},
		{options, strings.Repeat(" ", 257), "", nil, 413},
		{verify + "?code=012345", totp, "", nil, 400},
		{options, `{"method":"email","email":"other@example.invalid"}`, "", nil, 400},
		{options, `{"method":"email","method":"passkey"}`, "", nil, 400},
		{options, `{"method":"totp"}`, "", nil, 400},
		{verify, `{"method":"email","code":"012345"}`, "", nil, 400},
		{verify, `{"method":"email","flow_id":"` + oauthState + `","code":"1234a6"}`, "", nil, 400},
		{verify, `{"method":"totp","code":"0123456789ABCDEF0123"}`, "", nil, 400},
		{verify, `{"method":"totp","code":"012345","flow_id":""}`, "", nil, 400},
		{verify, `{"method":"totp","code":"012345","credential":null}`, "", nil, 400},
		{verify, `{"method":"totp","code":"012345","code":"123456"}`, "", nil, 400},
		{verify, `{"method":"totp","code":"012345","user_id":"` + oauthUUID + `"}`, "", nil, 400},
		{verify, passkey + `{},"code":""}`, "", nil, 400},
		{verify, passkey + `{"type":"public-key","id":"AA","rawId":"AA","response":{"signature":"AA","signature":"AA","authenticatorData":"AA","clientDataJSON":"AA"}}}`, "", nil, 400},
		{verify, totp + `{}`, "", nil, 400},
	} {
		r := httptest.NewRequest("POST", tc.path, strings.NewReader(tc.body))
		r.Header.Set("Origin", oauthOrigin)
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set(user, oauthUUID)
		if tc.header != "" {
			r.Header.Del(tc.header)
			for _, value := range tc.values {
				r.Header.Add(tc.header, value)
			}
		}
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, r)
		if rr.Code != tc.want || rr.Header().Get("Set-Cookie") != "" || rr.Header().Get("Cache-Control") != "no-store" ||
			strings.TrimSpace(rr.Body.String()) != `{"error":{"code":"invalid_request"}}` {
			t.Errorf("%s %s %s: %d %v %s", tc.path, tc.body, tc.header, rr.Code, rr.Header(), rr.Body.String())
		}
	}
}

func TestOAuthCrossSiteOnlyForCallback(t *testing.T) {
	h := oauthRouter(t, true, true)
	const query = "?state=" + oauthState + "&code=private"
	for path, provider := range map[string]string{authhttp.OAuthBindings: "github", authhttp.GitHubCallback + query: "github", authhttp.QQCallback + query: "qq"} {
		r := httptest.NewRequest("GET", path, nil)
		r.Header.Set("Origin", "https://github.com")
		r.AddCookie(&http.Cookie{Name: "__Host-xca_" + provider, Value: oauthState})
		r.AddCookie(&http.Cookie{Name: "__Host-xca_" + provider, Value: oauthState})
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, r)
		if path == authhttp.OAuthBindings {
			if rr.Code != 403 {
				t.Fatalf("cross-origin bindings: %d", rr.Code)
			}
			continue
		}
		if rr.Code != 303 || rr.Header().Get("Location") != "/#"+provider+"=invalid" || rr.Body.Len() != 0 || rr.Header().Get("Set-Cookie") != "" ||
			rr.Header().Get("Cache-Control") != "no-store" || rr.Header().Get("Referrer-Policy") != "no-referrer" {
			t.Errorf("ambiguous cookie leaked callback data: %d %v %s", rr.Code, rr.Header(), rr.Body.String())
		}
	}
}
