package totp

import (
	"bytes"
	"encoding/base32"
	"errors"
	"net/url"
	"testing"
	"time"
)

func TestRFC6238SixDigitsAndReplay(t *testing.T) {
	secret := []byte("12345678901234567890")
	for _, tc := range []struct {
		seconds int64
		code    string
	}{{59, "287082"}, {1111111109, "081804"}, {1111111111, "050471"}, {1234567890, "005924"}, {2000000000, "279037"}, {20000000000, "353130"}} {
		step := tc.seconds / 30
		if codeAt(secret, step) != tc.code {
			t.Fatal("RFC 6238 SHA-1 vector mismatch")
		}
		for _, delta := range []int64{-2, -1, 0, 1, 2} {
			at := time.Unix(tc.seconds+delta*30, 0)
			got, err := match(secret, tc.code, 0, at)
			if delta >= -1 && delta <= 1 {
				if err != nil || got != step {
					t.Fatal("valid time step rejected")
				}
			} else if !errors.Is(err, ErrInvalidCode) {
				t.Fatal("stale code accepted")
			}
			if _, err := match(secret, tc.code, step, at); !errors.Is(err, ErrInvalidCode) {
				t.Fatal("replay accepted")
			}
		}
	}
}

func TestEnrollmentEnvelopeAndURI(t *testing.T) {
	key := bytes.Repeat([]byte{1}, 32)
	setup, sealed, err := setupSecret(key, "a", "test-user")
	if err != nil {
		t.Fatal(err)
	}
	u, err := url.Parse(setup.URI)
	if err != nil || u.Scheme != "otpauth" || u.Host != "totp" || u.Path != "/XCA Portal:test-user" || u.Query().Get("issuer") != "XCA Portal" || u.Query().Get("secret") != setup.Secret {
		t.Fatal("invalid provisioning URI")
	}
	raw, err := base32.StdEncoding.DecodeString(setup.Secret)
	if err != nil || len(raw) != 20 || bytes.Contains(sealed, raw) {
		t.Fatal("invalid enrollment secret storage")
	}
	now := time.Unix(1234567890, 0)
	code := codeAt(raw, now.Unix()/30)
	if _, err := verify(key, sealed, "a", code, 0, now); err != nil {
		t.Fatal(err)
	}
	if _, err := verify(key, sealed, "b", code, 0, now); err == nil {
		t.Fatal("cross-account secret accepted")
	}
	sealed[0] ^= 1
	if _, err := verify(key, sealed, "a", code, 0, now); err == nil {
		t.Fatal("tampered ciphertext accepted")
	}
}
