package totp

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base32"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth"
)

// RFC 6238, using the six-digit SHA-1 profile understood by authenticator apps.
// 按 RFC 6238 生成验证器应用通用的六位 SHA-1 动态码。
func codeAt(secret []byte, step int64) string {
	var counter [8]byte
	binary.BigEndian.PutUint64(counter[:], uint64(step))
	mac := hmac.New(sha1.New, secret)
	mac.Write(counter[:])
	sum := mac.Sum(nil)
	offset := sum[len(sum)-1] & 15
	return fmt.Sprintf("%06d", (binary.BigEndian.Uint32(sum[offset:])&0x7fffffff)%1000000)
}

func ValidCode(code string) bool {
	if len(code) != 6 {
		return false
	}
	for i := range len(code) {
		if code[i] < '0' || code[i] > '9' {
			return false
		}
	}
	return true
}

func match(secret []byte, code string, last int64, now time.Time) (int64, error) {
	current := now.Truncate(30*time.Second).Unix() / 30
	var matched int64
	for step := current - 1; step <= current+1; step++ {
		if subtle.ConstantTimeCompare([]byte(codeAt(secret, step)), []byte(code)) == 1 {
			matched = step
		}
	}
	if matched <= last {
		return 0, ErrInvalidCode
	}
	return matched, nil
}

func envelope(key []byte) (cipher.AEAD, error) {
	if len(key) != 32 {
		return nil, auth.ErrUnavailable
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, auth.ErrUnavailable
	}
	return cipher.NewGCMWithRandomNonce(block)
}

func setupSecret(key []byte, user, label string) (Setup, []byte, error) {
	box, err := envelope(key)
	if err != nil {
		return Setup{}, nil, err
	}
	var raw [20]byte
	rand.Read(raw[:])
	secret := base32.StdEncoding.EncodeToString(raw[:])
	uri := "otpauth://totp/XCA%20Portal:" + url.PathEscape(label) + "?secret=" + secret + "&issuer=XCA%20Portal&algorithm=SHA1&digits=6&period=30"
	return Setup{secret, uri}, box.Seal(nil, nil, raw[:], []byte(user)), nil
}

func verify(key, sealed []byte, user, code string, last int64, now time.Time) (int64, error) {
	box, err := envelope(key)
	if err != nil {
		return 0, err
	}
	secret, err := box.Open(nil, nil, sealed, []byte(user))
	if err != nil {
		return 0, auth.ErrUnavailable
	}
	return match(secret, code, last, now)
}

func recoveryCodes() ([]string, [][]byte) {
	codes, digests := make([]string, 10), make([][]byte, 10)
	for i := range codes {
		var raw [10]byte
		rand.Read(raw[:])
		codes[i] = strings.ToUpper(hex.EncodeToString(raw[:]))
		digest := sha256.Sum256([]byte(codes[i]))
		digests[i] = digest[:]
	}
	return codes, digests
}
