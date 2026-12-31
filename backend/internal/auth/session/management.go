package session

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/config"
)

const (
	ManageTOTP     = "totp"
	ManagePasskeys = "passkey"
	ManageAdmin    = "admin"
)

type Management struct {
	purpose, origin string
	proofKey        []byte
	recent          time.Duration
}

func NewManagement(cfg *config.Config, purpose string) Management {
	m := Management{purpose: purpose, origin: cfg.PublicOrigin, recent: cfg.Passkeys.RecentOTP}
	totp := len(cfg.TOTPEncryptionKey) == 32
	if purpose == ManageTOTP && totp || purpose == ManagePasskeys && cfg.Passkeys.Enabled ||
		purpose == ManageAdmin && (cfg.Passkeys.Enabled || totp) {
		m.proofKey = cfg.OTPHMACKey
	}
	return m
}

type ManagementState struct {
	Email string
	Login *time.Time
	Now   time.Time
}

func (s *Management) EmailTarget(digest []byte, user, email string) []byte {
	if len(s.proofKey) < 32 || s.origin == "" || s.recent <= 0 {
		return nil
	}
	h := sha256.New()
	h.Write([]byte("xca:" + s.purpose + ":manage:email:v1\x00"))
	h.Write(digest)
	h.Write([]byte(user + "\x00" + email + "\x00" + s.origin))
	return h.Sum(nil)
}

func (s *Management) EmailProof(target []byte, issued time.Time) string {
	var buf [8 + sha256.Size]byte
	binary.BigEndian.PutUint64(buf[:8], uint64(issued.UnixMicro()))
	mac := hmac.New(sha256.New, s.proofKey)
	mac.Write([]byte("xca:" + s.purpose + ":manage:proof:v1\x00"))
	mac.Write(target)
	mac.Write(buf[:8])
	return base64.RawURLEncoding.EncodeToString(mac.Sum(buf[:8]))
}

func (s *Management) Verified(state ManagementState, digest []byte, user, proof string) bool {
	if state.Login != nil && !state.Login.After(state.Now) && state.Now.Sub(*state.Login) < s.recent {
		return true
	}
	return !s.ProofExpiry(state, digest, user, proof).IsZero()
}

// ProofExpiry returns the signed cookie's deadline, never a login-derived deadline.
// ProofExpiry 只返回签名 Cookie 的有效期，不使用登录时间。
func (s *Management) ProofExpiry(state ManagementState, digest []byte, user, proof string) time.Time {
	if len(s.proofKey) < 32 || len(proof) != base64.RawURLEncoding.EncodedLen(8+sha256.Size) {
		return time.Time{}
	}
	raw, err := base64.RawURLEncoding.Strict().DecodeString(proof)
	if err != nil || len(raw) != 8+sha256.Size {
		return time.Time{}
	}
	issued := time.UnixMicro(int64(binary.BigEndian.Uint64(raw)))
	if issued.After(state.Now) || state.Now.Sub(issued) >= s.recent {
		return time.Time{}
	}
	target := s.EmailTarget(digest, user, state.Email)
	if target == nil {
		return time.Time{}
	}
	want := s.EmailProof(target, issued)
	if !hmac.Equal([]byte(proof), []byte(want)) {
		return time.Time{}
	}
	return issued.Add(s.recent)
}
