//go:build integration

package httpapi

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/emailcode"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/session"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/httpapi/authhttp"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/httpapi/passkeyhttp"
)

func TestTOTPEmailReverificationPreservesOnlyCurrentTOTPBrowser(t *testing.T) {
	a := enrolled(t)
	ctx := t.Context()
	a.cfg.OTPKeyVersion = 1
	a.cfg.OTPHMACKey = []byte("0123456789abcdef0123456789abcdef")
	messages := make(profileMail, 1)
	codes, err := emailcode.New(ctx, a.pool, a.cfg, messages, nil, 2)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(codes.Close)
	a.h, err = NewAuthHandler(a.pool, codes, a.cfg)
	if err != nil {
		t.Fatal(err)
	}
	current := accountSession(t, a.pool, a.accessID)
	other := accountSession(t, a.pool, a.accessID)
	digest, _ := session.Digest(current.Value)
	otherDigest, _ := session.Digest(other.Value)
	if _, err := a.pool.Exec(ctx, `UPDATE sessions SET authentication_method='totp',otp_verified_at=NULL WHERE session_digest IN ($1,$2)`, digest, otherDigest); err != nil {
		t.Fatal(err)
	}
	request := managementRequests(t, &a.adminFixture)
	request(authhttp.PasskeyEmailCode, `{}`, 404, current)
	request(authhttp.PasskeyEmailVerify, `{}`, 404, current)
	status := func(verified, bound bool, cookies ...*http.Cookie) {
		t.Helper()
		w := request(authhttp.TOTPStatus, "", 200, cookies...)
		var data map[string]bool
		if json.Unmarshal(w.Body.Bytes(), &data) != nil {
			t.Fatal("invalid status")
		}
		if got, ok := data["email_verified"]; !ok || got != verified || data["bound"] != bound {
			t.Fatalf("unexpected status: %v", data)
		}
	}
	status(true, true, a.access)
	status(false, true, current)
	a.request(t, current, a.managerID, "POST", authhttp.TOTPEmailCode, `{}`, adminOrigin, 401)
	a.request(t, current, a.accessID, "POST", authhttp.TOTPEmailCode, `{}`, "https://other.invalid", 403)
	request(authhttp.TOTPEmailCode, `{"email":"other@example.invalid"}`, 400, current)
	w := request(authhttp.TOTPEmailCode, `{}`, 202, current)
	var challenge struct {
		Flow string `json:"flow_id"`
	}
	if json.Unmarshal(w.Body.Bytes(), &challenge) != nil || challenge.Flow == "" || w.Header().Get("Retry-After") == "" {
		t.Fatal("missing flow or resend delay")
	}
	code := messages.deliveredCode(t, a.pool, challenge.Flow, "access-manager@example.invalid")
	body := `{"flow_id":"` + challenge.Flow + `","code":"` + code + `"}`
	if !strings.Contains(request(authhttp.TOTPEmailVerify, body, 400, other).Body.String(), "invalid_or_expired_code") {
		t.Fatal("challenge not scoped to current session")
	}
	cookies := request(authhttp.TOTPEmailVerify, body, 204, current).Result().Cookies()
	if len(cookies) != 1 || cookies[0].Name != "xca_totp_verify_dev" || !cookies[0].HttpOnly || cookies[0].MaxAge != 300 || cookies[0].SameSite != http.SameSiteLaxMode {
		t.Fatal("expected only a short-lived management cookie")
	}
	proof := cookies[0]
	request(authhttp.TOTPEmailVerify, body, 400, current)
	status(true, true, current, proof)
	status(false, true, current)
	status(false, true, other, proof)
	disable := `{"code":"` + a.recovery + `"}`
	request(authhttp.TOTPDisable, disable, 403, other, proof)
	request(authhttp.TOTPDisable, disable, 204, current, proof)
	status(true, false, current, proof)
	status(false, false, current)
	status(true, false, a.access)
	request(authhttp.TOTPStatus, "", 401, other)
	var unprivileged bool
	if err := a.pool.QueryRow(ctx, `SELECT authentication_method IS NULL AND otp_verified_at IS NULL FROM sessions WHERE session_digest=$1`, digest).Scan(&unprivileged); err != nil || !unprivileged {
		t.Fatal("current session retained a revoked login method or gained email privileges")
	}
}

func managementRequests(t *testing.T, a *adminFixture) func(string, string, int, ...*http.Cookie) *httptest.ResponseRecorder {
	t.Helper()
	var operation int
	return func(path, body string, status int, cookies ...*http.Cookie) *httptest.ResponseRecorder {
		t.Helper()
		method := http.MethodPost
		if path == authhttp.TOTPStatus {
			method = http.MethodGet
		}
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Header.Set("Origin", adminOrigin)
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("X-XCA-Expected-User", a.accessID)
		if path == passkeyhttp.RegistrationVerifyPath || path == passkeyhttp.RevokePath {
			operation++
			r.Header.Set("X-XCA-Auth-Operation", fmt.Sprintf("12345678-1234-4234-8234-%012d", operation))
		}
		for _, c := range cookies {
			r.AddCookie(c)
		}
		w := httptest.NewRecorder()
		a.h.ServeHTTP(w, r)
		if w.Code != status || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s returned %d, want %d and no-store", path, w.Code, status)
		}
		return w
	}
}
