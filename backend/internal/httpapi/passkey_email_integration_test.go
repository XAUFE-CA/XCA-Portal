//go:build integration

package httpapi

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/emailcode"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/passkey"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/session"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/config"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/httpapi/authhttp"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/httpapi/passkeyhttp"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/testpasskey"
)

func TestPasskeyEmailManagementWithoutTOTP(t *testing.T) {
	a := adminSetup(t)
	ctx := t.Context()
	cfg := config.Config{
		Environment: "test", PublicOrigin: adminOrigin, SessionTTL: time.Hour, MaxBodyBytes: 4096,
		OTPKeyVersion: 1, OTPHMACKey: []byte("0123456789abcdef0123456789abcdef"), RateLimitHMACKey: make([]byte, 32),
		Passkeys: config.PasskeyConfig{Enabled: true, RPID: "localhost", RPName: "Test", RecentOTP: 5 * time.Minute},
	}
	messages := make(profileMail, 1)
	codes, err := emailcode.New(ctx, a.pool, cfg, messages, nil, 2)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(codes.Close)
	configure := func(key []byte) {
		t.Helper()
		cfg.TOTPEncryptionKey = key
		a.h, err = NewAuthHandler(a.pool, codes, cfg)
		if err != nil {
			t.Fatal(err)
		}
	}
	configure(nil)
	current, other := a.access, accountSession(t, a.pool, a.accessID)
	if _, err := a.pool.Exec(ctx, `UPDATE sessions SET authentication_method='passkey',otp_verified_at=NULL WHERE user_id=$1`, a.accessID); err != nil {
		t.Fatal(err)
	}
	request := managementRequests(t, &a)
	request(passkeyhttp.RegistrationOptionsPath, `{}`, 403, current)
	a.request(t, current, "", "POST", authhttp.PasskeyEmailCode, `{}`, adminOrigin, 400)
	a.request(t, current, a.managerID, "POST", authhttp.PasskeyEmailCode, `{}`, adminOrigin, 401)
	a.request(t, current, a.accessID, "POST", authhttp.PasskeyEmailCode, `{}`, "https://other.invalid", 403)
	request(authhttp.PasskeyEmailCode, `{"email":"other@example.invalid"}`, 400, current)
	w := request(authhttp.PasskeyEmailCode, `{}`, 202, current)
	var challenge struct {
		Flow string `json:"flow_id"`
	}
	if json.Unmarshal(w.Body.Bytes(), &challenge) != nil || challenge.Flow == "" || w.Header().Get("Retry-After") == "" {
		t.Fatal("missing flow or resend delay")
	}
	code := messages.deliveredCode(t, a.pool, challenge.Flow, "access-manager@example.invalid")
	body := `{"flow_id":"` + challenge.Flow + `","code":"` + code + `"}`
	request(authhttp.PasskeyEmailVerify, body, 400, other)
	configure(make([]byte, 32))
	if !strings.Contains(request(authhttp.TOTPEmailVerify, body, 400, current).Body.String(), "invalid_or_expired_code") {
		t.Fatal("passkey challenge accepted for TOTP")
	}
	configure(nil)
	verified := request(authhttp.PasskeyEmailVerify, body, 204, current)
	cookies := verified.Result().Cookies()
	if verified.Body.Len() != 0 || len(cookies) != 1 || cookies[0].Name != "xca_passkey_verify_dev" || cookies[0].Path != "/" ||
		!cookies[0].HttpOnly || cookies[0].Secure || cookies[0].MaxAge != 300 || cookies[0].SameSite != http.SameSiteLaxMode {
		t.Fatal("expected only a short-lived passkey management cookie")
	}
	proof := cookies[0]
	request(authhttp.PasskeyEmailVerify, body, 400, current)
	request(passkeyhttp.RegistrationOptionsPath, `{}`, 403, other, proof)
	request(passkeyhttp.RegistrationOptionsPath, `{}`, 403, current, proof, proof)
	configure(make([]byte, 32))
	request(authhttp.TOTPSetup, `{}`, 403, current, &http.Cookie{Name: "xca_totp_verify_dev", Value: proof.Value})
	configure(nil)
	var options passkey.PasskeyOptions
	if err := json.Unmarshal(request(passkeyhttp.RegistrationOptionsPath, `{}`, 200, current, proof).Body.Bytes(), &options); err != nil {
		t.Fatal(err)
	}
	registration, err := json.Marshal(map[string]any{
		"flow_id":    options.FlowID,
		"credential": testpasskey.Response(t, options.PublicKey.Challenge.String(), cfg.Passkeys.RPID, adminOrigin, []byte("email-verified")),
	})
	if err != nil {
		t.Fatal(err)
	}
	request(passkeyhttp.RegistrationVerifyPath, string(registration), 403, current)
	var saved passkey.PasskeySummary
	if err := json.Unmarshal(request(passkeyhttp.RegistrationVerifyPath, string(registration), 201, current, proof).Body.Bytes(), &saved); err != nil {
		t.Fatal(err)
	}
	revoke := `{"credential_id":"` + saved.ID + `"}`
	request(passkeyhttp.RevokePath, revoke, 403, current)
	// A change to the proof target inside the mutation must roll the revocation back.
	// 写入期间证明目标发生变化时，必须回滚撤销操作。
	if _, err := a.pool.Exec(ctx, `CREATE FUNCTION change_email() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN UPDATE users SET email='changed@example.invalid' WHERE id=NEW.user_id; RETURN NEW; END $$;
		CREATE TRIGGER change_email AFTER UPDATE ON passkey_credentials FOR EACH ROW EXECUTE FUNCTION change_email()`); err != nil {
		t.Fatal(err)
	}
	request(passkeyhttp.RevokePath, revoke, 403, current, proof)
	if _, err := a.pool.Exec(ctx, `DROP TRIGGER change_email ON passkey_credentials`); err != nil {
		t.Fatal(err)
	}
	request(passkeyhttp.RevokePath, revoke, 204, current, proof)
	digest, _ := session.Digest(current.Value)
	var unchanged bool
	if err := a.pool.QueryRow(ctx, `SELECT authentication_method='passkey' AND otp_verified_at IS NULL AND revoked_at IS NULL
		FROM sessions WHERE session_digest=$1`, digest).Scan(&unchanged); err != nil || !unchanged {
		t.Fatal("management verification changed the current session or granted email login privileges")
	}
}
