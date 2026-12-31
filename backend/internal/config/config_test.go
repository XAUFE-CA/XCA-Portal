package config

import (
	"encoding/base64"
	"strings"
	"testing"
	"time"
)

func testEnv() map[string]string {
	return map[string]string{
		"DATABASE_URL":        "postgres://test:sample-password@127.0.0.1:5432/xca?sslmode=disable",
		"MAIL_FROM":           "xca@example.invalid",
		"OTP_HMAC_KEY":        base64.StdEncoding.EncodeToString([]byte("0123456789abcdef0123456789abcdef")),
		"RATE_LIMIT_HMAC_KEY": base64.StdEncoding.EncodeToString([]byte("fedcba9876543210fedcba9876543210")),
	}
}

func loadMap(values map[string]string) (Config, error) {
	return Load(func(name string) (string, bool) { value, ok := values[name]; return value, ok })
}

func TestDevelopmentDefaults(t *testing.T) {
	c, err := loadMap(testEnv())
	if err != nil {
		t.Fatal(err)
	}
	if c.ListenAddr != "127.0.0.1:8080" || c.SMTPHost != "127.0.0.1" || c.SMTPPort != 2525 || c.SessionTTL != 24*time.Hour || c.PublicOrigin != "http://127.0.0.1:4100" {
		t.Fatalf("unexpected defaults: listen=%s SMTP=%s:%d session=%s origin=%s", c.ListenAddr, c.SMTPHost, c.SMTPPort, c.SessionTTL, c.PublicOrigin)
	}
}

func TestSMTPPortOverride(t *testing.T) {
	env := testEnv()
	env["SMTP_PORT"] = "2626"
	c, err := loadMap(env)
	if err != nil {
		t.Fatal(err)
	}
	if c.SMTPPort != 2626 {
		t.Fatalf("SMTP port = %d, want 2626", c.SMTPPort)
	}
}

func TestSMTPTimeoutIsIndependentOfHTTPAndDependencyTimeouts(t *testing.T) {
	env := testEnv()
	c, err := loadMap(env)
	if err != nil || c.SMTPTimeout != 15*time.Second || c.DependencyTimeout != 2*time.Second {
		t.Fatalf("unexpected default timeouts: %v", err)
	}
	env["SMTP_TIMEOUT"] = "30s"
	c, err = loadMap(env)
	if err != nil || c.SMTPTimeout != 30*time.Second || c.DependencyTimeout != 2*time.Second || c.WriteTimeout != 15*time.Second {
		t.Fatalf("SMTP timeout override changed independent timeouts or failed: %v", err)
	}
	for _, invalid := range []string{"", "0s", "61s", "-2s", "+2s", "001s", "1.1s", "bad-value"} {
		env["SMTP_TIMEOUT"] = invalid
		if _, err := loadMap(env); err == nil || err.Error() != "SMTP_TIMEOUT is missing or invalid" {
			t.Fatalf("expected sanitized timeout validation error, got %v", err)
		}
	}
}

func TestGitHubOAuthCredentials(t *testing.T) {
	const id, secret = "GITHUB_OAUTH_CLIENT_ID", "GITHUB_OAUTH_CLIENT_SECRET"
	env := testEnv()
	env[id], env[secret] = "", ""
	if c, err := loadMap(env); err != nil || c.GitHubClientID != "" || c.GitHubClientSecret != "" {
		t.Fatal("blank GitHub credentials must leave login disabled")
	}
	env[id], env[secret] = "Ov23.example-id", "private-test-credential"
	if c, err := loadMap(env); err != nil || c.GitHubClientID != env[id] || c.GitHubClientSecret != env[secret] || c.OIDCIssuer != "" {
		t.Fatalf("independent GitHub credentials rejected: %v", err)
	}
	for _, bad := range []struct{ key, value string }{
		{id, ""}, {secret, ""}, {id, " client"}, {secret, env[secret] + "\n"},
		{secret, env[id]}, {secret, "CHANGE_ME"}, {secret, "${HOST_SECRET}"},
		{"PUBLIC_ORIGIN", "http://portal.example.org"}, {"PUBLIC_ORIGIN", "https://portal.example.org:443"},
	} {
		previous := env[bad.key]
		env[bad.key] = bad.value
		c, err := loadMap(env)
		if err == nil || err.Error() != invalid(bad.key).Error() || c.GitHubClientSecret != "" {
			t.Errorf("unsafe GitHub configuration or diagnostic for %s", bad.key)
		}
		env[bad.key] = previous
	}
}

func TestQQOAuthCredentials(t *testing.T) {
	const id, secret = "QQ_OAUTH_CLIENT_ID", "QQ_OAUTH_CLIENT_SECRET"
	env := testEnv()
	if c, err := loadMap(env); err != nil || c.QQClientID != "" || c.QQClientSecret != "" {
		t.Fatal("absent QQ credentials must leave login disabled")
	}
	env[id], env[secret] = "", ""
	if c, err := loadMap(env); err != nil || c.QQClientID != "" || c.QQClientSecret != "" {
		t.Fatal("blank QQ credentials must leave login disabled")
	}
	env[secret] = "test_App.Key-~"
	for _, appID := range []string{"1", "99999999999999999999"} {
		env[id] = appID
		c, err := loadMap(env)
		if err != nil || c.QQClientID != appID || c.QQClientSecret != env[secret] || c.GitHubClientID != "" || c.OIDCIssuer != "" {
			t.Fatal("QQ credentials must work independently and preserve the full AppID")
		}
	}

	env["GITHUB_OAUTH_CLIENT_ID"], env["GITHUB_OAUTH_CLIENT_SECRET"] = "Ov23.example-id", "test-github-key"
	c, err := loadMap(env)
	if err != nil || c.QQClientID != env[id] || c.QQClientSecret != env[secret] ||
		c.GitHubClientID != env["GITHUB_OAUTH_CLIENT_ID"] || c.GitHubClientSecret != env["GITHUB_OAUTH_CLIENT_SECRET"] {
		t.Fatal("enabling both OAuth providers must keep their credentials separate")
	}
}

func TestQQOAuthRejectsInvalidCredentials(t *testing.T) {
	const id, secret = "QQ_OAUTH_CLIENT_ID", "QQ_OAUTH_CLIENT_SECRET"
	env := testEnv()
	env[id], env[secret] = "123456", "private-test-credential"
	for i, bad := range []struct{ key, value string }{
		{id, ""}, {secret, ""}, {id, "0"}, {id, "01"}, {id, "123456789012345678901"},
		{id, "+1"}, {id, "1a"}, {id, "１"}, {id, " 1"}, {id, "1\n"},
		{secret, env[id]}, {secret, "test_CHANGE_ME"}, {secret, "${HOST_SECRET}"},
		{secret, env[secret] + "\n"}, {secret, "密钥"}, {secret, strings.Repeat("x", 256)},
		{"PUBLIC_ORIGIN", "http://portal.example.org"}, {"PUBLIC_ORIGIN", "https://portal.example.org:443"},
	} {
		previous := env[bad.key]
		env[bad.key] = bad.value
		c, err := loadMap(env)
		if err == nil || err.Error() != invalid(bad.key).Error() || c.QQClientID != "" || c.QQClientSecret != "" {
			t.Errorf("unsafe QQ configuration or diagnostic for %s (case %d)", bad.key, i)
		}
		env[bad.key] = previous
	}
}

func TestTOTPEncryptionKey(t *testing.T) {
	env := testEnv()
	const name = "TOTP_ENCRYPTION_KEY"
	env[name] = ""
	if c, err := loadMap(env); err != nil || c.TOTPEncryptionKey != nil {
		t.Fatalf("empty key should disable TOTP: %v", err)
	}
	const key = "abcdefghijklmnopabcdefghijklmnop"
	env[name] = base64.StdEncoding.EncodeToString([]byte(key))
	if c, err := loadMap(env); err != nil || string(c.TOTPEncryptionKey) != key {
		t.Fatalf("independent TOTP configuration rejected: %v", err)
	}
	previous := base64.StdEncoding.EncodeToString([]byte("abcdefgh01234567abcdefgh01234567"))
	env["OTP_HMAC_KEY_VERSION"] = "2"
	env["OTP_PREVIOUS_HMAC_KEYS"] = "1:" + previous
	env["PUBLIC_ORIGIN"] = "http://localhost:4112"
	env["OIDC_ISSUER"] = env["PUBLIC_ORIGIN"]
	env["OIDC_KEY_ENCRYPTION_KEY"] = base64.StdEncoding.EncodeToString([]byte("01234567abcdefgh01234567abcdefgh"))
	if _, err := loadMap(env); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{
		"invalid", env[name] + "\n", base64.StdEncoding.EncodeToString(make([]byte, 32)),
		base64.StdEncoding.EncodeToString([]byte(key[:31])), base64.StdEncoding.EncodeToString([]byte(key + "a")),
		env["OTP_HMAC_KEY"], env["RATE_LIMIT_HMAC_KEY"], previous, env["OIDC_KEY_ENCRYPTION_KEY"],
	} {
		env[name] = bad
		if _, err := loadMap(env); err == nil {
			t.Error("accepted invalid or reused TOTP encryption key")
		}
	}
}

func TestOTPKeyVersions(t *testing.T) {
	env := testEnv()
	env["OTP_HMAC_KEY_VERSION"] = "2"
	env["OTP_PREVIOUS_HMAC_KEYS"] = "1:" + base64.StdEncoding.EncodeToString([]byte("0123456789abcdef0123456789abcdef"))
	env["OTP_HMAC_KEY"] = base64.StdEncoding.EncodeToString([]byte("abcdef0123456789abcdef0123456789"))
	c, err := loadMap(env)
	if err != nil || c.OTPKeyVersion != 2 || len(c.OTPPreviousKeys[1]) != 32 {
		t.Fatalf("key rotation configuration rejected: %v", err)
	}
	for _, previous := range []string{
		"2:" + env["OTP_HMAC_KEY"],
		"0:" + env["OTP_HMAC_KEY"],
		"1:not-base64",
		"1:" + env["RATE_LIMIT_HMAC_KEY"],
		"1:" + env["OTP_HMAC_KEY"],
		"1:" + env["OTP_PREVIOUS_HMAC_KEYS"] + ",1:" + env["OTP_HMAC_KEY"],
	} {
		env["OTP_PREVIOUS_HMAC_KEYS"] = previous
		if _, err := loadMap(env); err == nil {
			t.Error("accepted invalid previous OTP key configuration")
		}
	}
	env["OTP_PREVIOUS_HMAC_KEYS"] = ""
	env["OTP_HMAC_KEY_VERSION"] = "0"
	if _, err := loadMap(env); err == nil {
		t.Error("accepted invalid current OTP key version")
	}
}

func TestRejectsInvalidConfigurationWithoutLeakingValues(t *testing.T) {
	cases := []struct{ name, key, value string }{
		{"missing database", "DATABASE_URL", ""},
		{"invalid database port", "DATABASE_URL", "postgres://test:secret@localhost:99999/db"},
		{"ambiguous TLS", "DATABASE_URL", "postgres://test:secret@localhost/db?sslmode=disable&sslmode=verify-full"},
		{"invalid environment", "APP_ENV", "staging"},
		{"empty listen host", "API_LISTEN_ADDR", ":8080"},
		{"invalid listen port", "API_LISTEN_ADDR", "127.0.0.1:0"},
		{"invalid SMTP port", "SMTP_PORT", "65536"},
		{"signed SMTP port", "SMTP_PORT", "+25"},
		{"invalid SMTP hostname", "SMTP_HOST", "not..a.host"},
		{"invalid listen hostname", "API_LISTEN_ADDR", "bad_host:8080"},
		{"invalid SMTP TLS", "SMTP_TLS_MODE", "skip-verify"},
		{"unpaired SMTP credentials", "SMTP_PASSWORD", "secret-password"},
		{"invalid sender", "MAIL_FROM", "not-an-address"},
		{"invalid key", "OTP_HMAC_KEY", "secret-value"},
		{"repeated key", "OTP_HMAC_KEY", base64.StdEncoding.EncodeToString(make([]byte, 32))},
		{"invalid origin", "PUBLIC_ORIGIN", "http://example.org/path"},
		{"origin with empty query", "PUBLIC_ORIGIN", "http://example.org?"},
		{"origin with empty fragment", "PUBLIC_ORIGIN", "http://example.org#"},
		{"invalid proxy", "TRUSTED_PROXY_CIDRS", "192.0.2.1/24"},
		{"invalid duration", "API_READ_TIMEOUT", "0s"},
		{"subsecond session", "SESSION_TTL", "500ms"},
		{"excessive timeout", "API_SHUTDOWN_TIMEOUT", "1h"},
		{"invalid body limit", "API_MAX_BODY_BYTES", "-1"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			env := testEnv()
			env[tc.key] = tc.value
			_, err := loadMap(env)
			if err == nil {
				t.Fatal("expected validation error")
			}
			if tc.value != "" && strings.Contains(err.Error(), tc.value) {
				t.Fatalf("error includes configured value: %v", err)
			}
		})
	}
	env := testEnv()
	env["RATE_LIMIT_HMAC_KEY"] = env["OTP_HMAC_KEY"]
	if _, err := loadMap(env); err == nil {
		t.Fatal("identical HMAC keys accepted")
	}
}

func TestProductionMailAndTransport(t *testing.T) {
	production := testEnv()
	production["APP_ENV"] = "production"
	production["DATABASE_URL"] = "postgres://test:password@db.example.org/xca?sslmode=verify-full"
	production["MAIL_TRANSPORT"] = "smtp"
	production["SMTP_HOST"] = "smtp.example.org"
	production["SMTP_PORT"] = "465"
	production["SMTP_TLS_MODE"] = "implicit"
	production["SMTP_USERNAME"] = "service"
	production["SMTP_PASSWORD"] = "secret-password"
	production["PUBLIC_ORIGIN"] = "https://example.org"
	production["TRUSTED_PROXY_CIDRS"] = "10.0.0.0/8,192.0.2.0/24,2001:db8::/32"
	if _, err := loadMap(production); err != nil {
		t.Fatalf("valid production: %v", err)
	}
	for _, change := range []struct{ key, value string }{
		{"MAIL_TRANSPORT", "mailpit"}, {"SMTP_TLS_MODE", "none"}, {"SMTP_HOST", "127.0.0.1"},
		{"SMTP_HOST", "mailpit"}, {"SMTP_PASSWORD", ""}, {"PUBLIC_ORIGIN", "http://example.org"},
		{"DATABASE_URL", "postgres://test:password@db.example.org/xca?sslmode=require"},
		{"TRUSTED_PROXY_CIDRS", "0.0.0.0/0"},
		{"TRUSTED_PROXY_CIDRS", "::/0"},
		{"TRUSTED_PROXY_CIDRS", "0.0.0.0/1,128.0.0.0/1"},
		{"TRUSTED_PROXY_CIDRS", "::/1,8000::/1"},
		{"TRUSTED_PROXY_CIDRS", "10.0.0.0/7"},
		{"TRUSTED_PROXY_CIDRS", strings.Repeat("10.0.0.0/8,", 255) + "192.0.2.1/32"},
	} {
		env := make(map[string]string, len(production))
		for k, v := range production {
			env[k] = v
		}
		env[change.key] = change.value
		if _, err := loadMap(env); err == nil {
			t.Errorf("accepted unsafe %s", change.key)
		}
	}
}

func TestDatabaseInternalUnderscoreHostname(t *testing.T) {
	production := testEnv()
	production["APP_ENV"] = "production"
	production["API_LISTEN_ADDR"] = "0.0.0.0:8080"
	production["DATABASE_URL"] = "postgres://xca_app:password@postgresql_18_xca:5432/xca_portal?sslmode=verify-full&sslrootcert=/etc/xca/certs/postgres-ca.crt"
	production["MAIL_TRANSPORT"] = "smtp"
	production["SMTP_HOST"] = "smtp.example.org"
	production["SMTP_PORT"] = "465"
	production["SMTP_TLS_MODE"] = "implicit"
	production["SMTP_USERNAME"] = "service"
	production["SMTP_PASSWORD"] = "secret-password"
	production["PUBLIC_ORIGIN"] = "https://portal.xcac.net"
	production["TRUSTED_PROXY_CIDRS"] = "127.0.0.1/32"
	if _, err := loadMap(production); err != nil {
		t.Fatalf("valid internal Docker database hostname rejected: %v", err)
	}
	for _, bad := range []string{
		"postgres://xca_app:password@_postgresql:5432/xca_portal?sslmode=verify-full",
		"postgres://xca_app:password@postgresql_:5432/xca_portal?sslmode=verify-full",
		"postgres://xca_app:password@postgresql..xca:5432/xca_portal?sslmode=verify-full",
	} {
		env := make(map[string]string, len(production))
		for k, v := range production {
			env[k] = v
		}
		env["DATABASE_URL"] = bad
		if _, err := loadMap(env); err == nil {
			t.Errorf("accepted invalid database hostname %q", bad)
		}
	}
	for _, key := range []string{"SMTP_HOST", "PUBLIC_ORIGIN"} {
		env := make(map[string]string, len(production))
		for k, v := range production {
			env[k] = v
		}
		if key == "PUBLIC_ORIGIN" {
			env[key] = "https://bad_host.example.org"
		} else {
			env[key] = "bad_host.example.org"
		}
		if _, err := loadMap(env); err == nil {
			t.Errorf("accepted underscore hostname for %s", key)
		}
	}
}
