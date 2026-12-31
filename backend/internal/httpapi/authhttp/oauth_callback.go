package authhttp

import (
	"encoding/base64"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"unicode/utf8"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/oauth"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/httpapi/internal/transport"
)

var oauthEncoding = base64.RawURLEncoding.Strict()

func oauthHandle(value string) bool {
	var dst [32]byte
	if len(value) != 43 {
		return false
	}
	n, err := oauthEncoding.Decode(dst[:], []byte(value))
	return err == nil && n == len(dst)
}

func callbackFields(provider, raw string) (state, code string, ok bool) {
	if len(raw) > 4096 || strings.Count(raw, "&") > 4 {
		return "", "", false
	}
	q, err := url.ParseQuery(raw)
	if err != nil || !oauthHandle(q.Get("state")) {
		return "", "", false
	}
	// Validate the optional RFC 9207 issuer before checking the success or denial fields.
	// 先核对可选的 RFC 9207 签发方，再检查授权成功或取消时的字段。
	if issuers, present := q["iss"]; present {
		if provider != "github" || len(issuers) != 1 || issuers[0] != oauth.GitHubIssuer {
			return "", "", false
		}
		q.Del("iss")
	}
	for name, values := range q {
		if len(values) != 1 || values[0] == "" || len(values[0]) > 1024 || !utf8.ValidString(values[0]) || strings.ContainsAny(values[0], "\r\n\x00") {
			return "", "", false
		}
		switch name {
		case "state", "code", "error", "error_description", "error_uri":
		default:
			return "", "", false
		}
	}
	if q.Has("code") {
		code = q.Get("code")
		for i := range len(code) {
			if code[i] < 0x21 || code[i] > 0x7e {
				return "", "", false
			}
		}
		return q.Get("state"), code, len(q) == 2
	}
	return q.Get("state"), "", q.Get("error") == "access_denied"
}

func (h *oauthProvider) callback(w http.ResponseWriter, r *http.Request) {
	state, code, valid := callbackFields(h.name, r.URL.RawQuery)
	browser := transport.CookieValue(r, h.flow.Name)
	if !valid || browser == "" {
		h.callbackRedirect(w, "", "", oauth.ErrInvalid)
		return
	}
	purpose, handle, err := h.service.Callback(r.Context(), browser, state, code)
	h.callbackRedirect(w, purpose, handle, err)
}

func (h *oauthProvider) callbackRedirect(w http.ResponseWriter, purpose, handle string, err error) {
	location := "/"
	if purpose == "bind" {
		location = "/account?section=security"
	}
	switch {
	case purpose != "login" && purpose != "bind":
		handle = "invalid"
	case errors.Is(err, oauth.ErrDenied):
		handle = "denied"
	case errors.Is(err, auth.ErrUnavailable):
		handle = "unavailable"
	case err != nil || !oauthHandle(handle):
		handle = "invalid"
	}
	w.Header().Set("Location", location+"#"+h.name+"="+handle)
	w.WriteHeader(http.StatusSeeOther)
}
