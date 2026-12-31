//go:build integration

package httpapi

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/emailcode"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/session"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/httpapi/authhttp"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/httpapi/rbachttp"
)

func TestAdminEmailProofWithoutWebAuthn(t *testing.T) {
	a := enrolled(t)
	ctx := t.Context()
	a.cfg.OTPKeyVersion = 1
	a.cfg.OTPHMACKey = []byte("0123456789abcdef0123456789abcdef")
	a.cfg.Passkeys.RecentOTP = time.Minute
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
	other := accountSession(t, a.pool, a.accessID)
	if _, err := a.pool.Exec(ctx, `UPDATE sessions SET authentication_method='totp',otp_verified_at=NULL WHERE user_id=$1`, a.accessID); err != nil {
		t.Fatal(err)
	}
	request := managementRequests(t, &a.adminFixture)
	a.request(t, a.access, a.managerID, "POST", authhttp.AdminEmailCode, `{}`, adminOrigin, 401)
	request(authhttp.AdminEmailCode, `{"email":"other@example.invalid"}`, 400, a.access)
	w := request(authhttp.AdminEmailCode, `{}`, 202, a.access)
	var challenge struct {
		Flow string `json:"flow_id"`
	}
	if json.Unmarshal(w.Body.Bytes(), &challenge) != nil || challenge.Flow == "" || w.Header().Get("Retry-After") == "" {
		t.Fatal("missing flow or resend delay")
	}
	code := messages.deliveredCode(t, a.pool, challenge.Flow, "access-manager@example.invalid")
	body := `{"flow_id":"` + challenge.Flow + `","code":"` + code + `"}`
	request(authhttp.AdminEmailVerify, body, 400, other)
	request(authhttp.TOTPEmailVerify, body, 400, a.access)
	verified := request(authhttp.AdminEmailVerify, body, 204, a.access)
	cookies := verified.Result().Cookies()
	if verified.Body.Len() != 0 || len(cookies) != 1 || cookies[0].Name != "xca_admin_verify_dev" || !cookies[0].HttpOnly || cookies[0].MaxAge != 60 || cookies[0].SameSite != http.SameSiteLaxMode {
		t.Fatal("expected only a short-lived admin proof")
	}
	proof := cookies[0]
	request(authhttp.AdminEmailVerify, body, 400, a.access)
	request(authhttp.TOTPSetup, `{}`, 403, a.access, &http.Cookie{Name: "xca_totp_verify_dev", Value: proof.Value})
	options := `{"method":"email_otp","target":` + inviteDraft + `}`
	request(inviteOptions, options, 403, other, proof)
	request(inviteOptions, options, 403, a.access, proof, proof)
	issue := func(path, options string) string {
		t.Helper()
		var step struct {
			ID string `json:"step_up_id"`
		}
		if json.Unmarshal(request(path, options, 200, a.access, proof).Body.Bytes(), &step) != nil || step.ID == "" {
			t.Fatal("missing bound proof")
		}
		digest, _ := session.Digest(a.access.Value)
		var state session.ManagementState
		var deadline time.Time
		if err := a.pool.QueryRow(ctx, `SELECT u.email,clock_timestamp(),g.expires_at FROM passkey_step_up g
			JOIN sessions s ON s.id=g.session_id JOIN users u ON u.id=g.user_id WHERE s.session_digest=$1
			AND s.authentication_method='totp' AND s.otp_verified_at IS NULL AND s.revoked_at IS NULL`, digest).Scan(&state.Email, &state.Now, &deadline); err != nil {
			t.Fatal(err)
		}
		management := session.NewManagement(&a.cfg, session.ManageAdmin)
		if !deadline.Equal(management.ProofExpiry(state, digest, a.accessID, proof.Value)) {
			t.Fatal("bound proof outlived the admin email verification")
		}
		return step.ID
	}
	invitation := inviteWrite(inviteDraft, issue(inviteOptions, options))
	a.post(t, invitePath, strings.Replace(invitation, "New project", "Other project", 1), 400)
	a.post(t, invitePath, invitation, 201)
	target := bundleTarget(a.managerID, "full_admin")
	request(rbachttp.OptionsPath, bundleOptions(target, "email_otp"), 400, a.access, proof)
	dual := strings.Replace(bundleOptions(target, "totp"), `"method":`, `"code":"`+a.code(t, 0)+`","method":`, 1)
	if !strings.Contains(request(rbachttp.OptionsPath, dual, 403, a.access, proof).Body.String(), "totp_not_ready") {
		t.Fatal("new TOTP enrollment accepted")
	}
	a.mature(t)
	grant := bundleRequest(target, issue(rbachttp.OptionsPath, dual))
	if _, err := a.pool.Exec(ctx, `UPDATE users SET email='changed@example.invalid' WHERE id=$1`, a.accessID); err != nil {
		t.Fatal(err)
	}
	a.post(t, bundlePath, grant, 400)
	if _, err := a.pool.Exec(ctx, `UPDATE users SET email='access-manager@example.invalid' WHERE id=$1`, a.accessID); err != nil {
		t.Fatal(err)
	}
	a.post(t, bundlePath, grant, 201)
	a.post(t, bundlePath, grant, 400)
}
