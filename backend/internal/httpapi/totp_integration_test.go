//go:build integration

package httpapi

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"encoding/base32"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/passkey"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/session"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/totp"
	az "github.com/XAUFE-CA/XCA-Portal/backend/internal/authorization"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/config"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/httpapi/authhttp"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/httpapi/rbachttp"
)

type authenticator struct {
	adminFixture
	cfg      config.Config
	key      []byte
	recovery string
}

func (a authenticator) code(t *testing.T, delta int64) string {
	t.Helper()
	var step int64
	if err := a.pool.QueryRow(t.Context(), `SELECT floor(extract(epoch FROM clock_timestamp())/30)::bigint`).Scan(&step); err != nil {
		t.Fatal(err)
	}
	mac := hmac.New(sha1.New, a.key)
	mac.Write(binary.BigEndian.AppendUint64(nil, uint64(step+delta)))
	hash := mac.Sum(nil)
	return fmt.Sprintf("%06d", (binary.BigEndian.Uint32(hash[hash[19]&15:])&0x7fffffff)%1000000)
}

func (a authenticator) post(t *testing.T, path, body string, status int) string {
	t.Helper()
	return a.request(t, a.access, a.accessID, "POST", path, body, adminOrigin, status)
}

func enrolled(t *testing.T) authenticator {
	t.Helper()
	return enrollAdmin(t, adminSetup(t))
}

func enrollAdmin(t *testing.T, f adminFixture) authenticator {
	t.Helper()
	var key [32]byte
	rand.Read(key[:])
	// No WebAuthn RP or Passkey service is configured in this deployment.
	// 本用例不配置 WebAuthn RP，也不启用 Passkey。
	a := authenticator{adminFixture: f, cfg: config.Config{Environment: "test", PublicOrigin: adminOrigin, DependencyTimeout: time.Second, SessionTTL: time.Hour, MaxBodyBytes: 2048, RateLimitHMACKey: make([]byte, 32), TOTPEncryptionKey: key[:], Passkeys: config.PasskeyConfig{RecentOTP: 5 * time.Minute}}}
	h, err := NewAuthHandler(a.pool, nil, a.cfg)
	if err != nil {
		t.Fatal(err)
	}
	a.h = h
	a.request(t, a.access, a.managerID, "POST", authhttp.TOTPSetup, `{}`, adminOrigin, 401)
	a.request(t, a.access, a.accessID, "POST", authhttp.TOTPSetup, `{}`, "https://other.invalid", 403)
	var setup totp.Setup
	if json.Unmarshal([]byte(a.post(t, authhttp.TOTPSetup, `{}`, 200)), &setup) != nil {
		t.Fatal("invalid setup")
	}
	a.key, err = base32.StdEncoding.DecodeString(setup.Secret)
	if err != nil {
		t.Fatal("invalid secret")
	}
	body := `{"code":"` + a.code(t, -1) + `"}`
	a.request(t, accountSession(t, a.pool, a.accessID), a.accessID, "POST", authhttp.TOTPConfirm, body, adminOrigin, 409)
	var result struct {
		Codes []string `json:"recovery_codes"`
	}
	if json.Unmarshal([]byte(a.post(t, authhttp.TOTPConfirm, body, 200)), &result) != nil || len(result.Codes) != 10 {
		t.Fatal("missing recovery codes")
	}
	a.recovery = result.Codes[0]
	a.post(t, authhttp.TOTPSetup, `{}`, 409)
	return a
}

func (a authenticator) mature(t *testing.T) {
	t.Helper()
	if _, err := a.pool.Exec(t.Context(), `UPDATE totp_credentials SET created_at=now()-interval '25 hours',confirmed_at=clock_timestamp()-interval '24 hours' WHERE user_id=$1`, a.accessID); err != nil {
		t.Fatal(err)
	}
}

func TestTOTPLoginReplayRecoveryAndNoEmailPrivilege(t *testing.T) {
	a := enrolled(t)
	if _, err := a.pool.Exec(t.Context(), `UPDATE users SET display_name='Legacy invitation label' WHERE id=$1`, a.accessID); err != nil {
		t.Fatal(err)
	}
	login := func(code string, n int) *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", authhttp.TOTPLogin, strings.NewReader(`{"email":"access-manager@example.invalid","code":"`+code+`"}`))
		r.Header.Set("Origin", adminOrigin)
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("X-XCA-Auth-Operation", fmt.Sprintf("bebb00da-ae88-4b73-80c3-%012d", n))
		w := httptest.NewRecorder()
		a.h.ServeHTTP(w, r)
		return w
	}
	code := a.code(t, 0)
	results := make(chan *httptest.ResponseRecorder, 2)
	for n := range 2 {
		go func() { results <- login(code, n) }()
	}
	ok, replay := <-results, <-results
	if ok.Code != 200 {
		ok, replay = replay, ok
	}
	if ok.Code != 200 || replay.Code != 400 || !strings.Contains(replay.Body.String(), "invalid_or_expired_code") || len(ok.Result().Cookies()) != 1 {
		t.Fatalf("login race %d %d", ok.Code, replay.Code)
	}
	if !strings.Contains(ok.Body.String(), `"label":"access-manager"`) || strings.Contains(ok.Body.String(), "Legacy invitation label") {
		t.Fatal("TOTP sign-in did not limit the public label to the username")
	}
	cookie := ok.Result().Cookies()[0]
	a.request(t, cookie, a.accessID, "POST", authhttp.TOTPDisable, `{"code":"`+a.recovery+`"}`, adminOrigin, 403)
	a.mature(t)
	target := bundleTarget(a.managerID, "full_admin")
	body := strings.Replace(bundleOptions(target, "totp"), `"method":`, `"code":"`+a.code(t, 1)+`","method":`, 1)
	if !strings.Contains(a.request(t, cookie, a.accessID, "POST", rbachttp.OptionsPath, body, adminOrigin, 403), "recent_otp_required") {
		t.Fatal("TOTP login counted as email")
	}
	a.post(t, authhttp.TOTPDisable, `{"code":"`+a.recovery+`"}`, 204)
	a.request(t, cookie, a.accessID, "GET", authhttp.TOTPStatus, "", "", 401)
	if w := login(a.code(t, 1), 2); w.Code != 400 {
		t.Fatal("disabled credential accepted")
	}
	for n := 3; n <= 15; n++ {
		w := login(code, n)
		if w.Code == 429 && w.Header().Get("Retry-After") != "" {
			return
		}
		if w.Code != 400 {
			t.Fatalf("unexpected login response %d", w.Code)
		}
	}
	t.Fatal("failed attempts not charged")
}

func TestTOTPHighRiskWithoutWebAuthn(t *testing.T) {
	a := enrolled(t)
	ctx := t.Context()
	target := bundleTarget(a.managerID, "full_admin")
	code := a.code(t, 0)
	options := strings.Replace(bundleOptions(target, "totp"), `"method":`, `"code":"`+code+`","method":`, 1)
	a.post(t, rbachttp.OptionsPath, bundleOptions(target, "email_otp"), 400)
	a.post(t, rbachttp.OptionsPath, strings.Replace(options, code, a.recovery, 1), 400)
	if !strings.Contains(a.post(t, rbachttp.OptionsPath, options, 403), "totp_not_ready") {
		t.Fatal("new enrollment accepted")
	}
	a.mature(t)
	var proof struct {
		ID string `json:"step_up_id"`
	}
	if json.Unmarshal([]byte(a.post(t, rbachttp.OptionsPath, options, 200)), &proof) != nil || proof.ID == "" {
		t.Fatal("missing dual proof")
	}
	a.post(t, rbachttp.OptionsPath, options, 400)
	grant := bundleRequest(target, proof.ID)
	a.post(t, bundlePath, strings.Replace(grant, "full_admin", "operations_admin", 1), 400)
	if _, err := a.pool.Exec(ctx, `UPDATE sessions SET otp_verified_at=NULL WHERE user_id=$1`, a.accessID); err != nil {
		t.Fatal(err)
	}
	a.post(t, bundlePath, grant, 400)
	if _, err := a.pool.Exec(ctx, `UPDATE sessions SET otp_verified_at=clock_timestamp() WHERE user_id=$1`, a.accessID); err != nil {
		t.Fatal(err)
	}
	bundleResult(t, a.post(t, bundlePath, grant, 201), a.accessID, a.managerID, az.AccessAdmin, az.ActivityAdmin, az.ContentAdmin)
	a.post(t, bundlePath, grant, 400)
	full := roleDraft(inviteDraft, "full_admin")
	invite := `{"target":` + full + `,"method":"totp","code":"` + a.code(t, 1) + `"}`
	if json.Unmarshal([]byte(a.post(t, inviteOptions, invite, 200)), &proof) != nil {
		t.Fatal("missing invitation proof")
	}
	body := a.post(t, invitePath, inviteWrite(full, proof.ID), 201)
	var created az.InvitationCreated
	if json.Unmarshal([]byte(body), &created) != nil || strings.Contains(body, "approval_") ||
		!slices.Equal(created.Invitation.Roles, []string{"access_admin", "activity_admin", "content_admin", "membership_admin"}) {
		t.Fatal("TOTP-approved invitation did not preserve the full role snapshot")
	}
	a.activateRoleInvitation(t, created.Invitation, nil)
}

func TestTOTPActivityArchiveProofRequiresCurrentBinding(t *testing.T) {
	a := enrolled(t)
	a.mature(t)
	keys, err := passkey.NewPasskeys(a.pool, a.cfg)
	if err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	binding := strings.Repeat("a", 64)
	issue := func(delta int64) string {
		code := a.code(t, delta)
		proof, err := keys.BoundCodeProof(ctx, a.access.Value, "activity_archive", binding, "", &code)
		if err != nil {
			t.Fatal(err)
		}
		return proof
	}
	consume := func(proof, target string, want bool) {
		tx, err := a.pool.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(ctx)
		digest, _ := session.Digest(a.access.Value)
		result, err := keys.ConsumeBoundStepUp(ctx, tx, digest, proof, "activity_archive", target)
		if want {
			if err != nil || result.ExpiresAt.IsZero() || tx.Commit(ctx) != nil {
				t.Fatal("archive proof not accepted")
			}
		} else if err != passkey.ErrPasskeyInvalidStepUp {
			t.Fatal("invalid proof did not fail closed")
		}
	}
	proof := issue(0)
	consume(proof, strings.Repeat("b", 64), false)
	consume(proof, binding, true)
	consume(proof, binding, false)
	proof = issue(1)
	a.post(t, authhttp.TOTPDisable, `{"code":"`+a.recovery+`"}`, 204)
	consume(proof, binding, false)
}
