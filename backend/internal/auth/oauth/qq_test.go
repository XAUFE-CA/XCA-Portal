package oauth

import (
	"errors"
	"net/http"
	"net/url"
	"reflect"
	"strings"
	"testing"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth"
)

const (
	testQQID   = "100001"
	testOpenID = "aBCd0123456789ABCDEf0123456789FF"
	qqToken    = `{"access_token":"private-token","expires_in":7776000,"refresh_token":"ignored"}`
	qqIdentity = `{"client_id":"` + testQQID + `","openid":"` + testOpenID + `"}`
)

func TestQQAuthorizationAndSubject(t *testing.T) {
	q := newQQ(testQQID, "secret&?+", origin)
	u, err := url.Parse(q.authorize("random-state", "private-browser"))
	if err != nil || u.Scheme != "https" || u.Host != "graph.qq.com" || u.Path != "/oauth2.0/authorize" || u.Fragment != "" ||
		!reflect.DeepEqual(u.Query(), url.Values{"client_id": {testQQID}, "state": {"random-state"},
			"redirect_uri": {origin + QQCallback}, "response_type": {"code"}}) {
		t.Fatal("unexpected QQ authorization endpoint, scope, or private state")
	}
	for _, profile := range []string{qqIdentity, `{"client_id":100001,"openid":"` + testOpenID + `","unionid":"ignored"}`} {
		calls := 0
		q.client.Transport = providerTransport(func(r *http.Request) (*http.Response, error) {
			calls++
			if r.Method != "GET" || r.URL.Scheme != "https" || r.URL.Host != "graph.qq.com" || r.Body != nil ||
				r.Header.Get("Cookie") != "" || r.Header.Get("Authorization") != "" || r.Header.Get("Referer") != "" {
				t.Fatal("unexpected QQ request or credential forwarding")
			}
			switch calls {
			case 1:
				if r.URL.Path != "/oauth2.0/token" || !reflect.DeepEqual(r.URL.Query(), url.Values{
					"grant_type": {"authorization_code"}, "client_id": {testQQID}, "client_secret": {"secret&?+"},
					"redirect_uri": {origin + QQCallback}, "code": {"code&?+"}, "fmt": {"json"},
				}) {
					t.Fatal("QQ code exchange omitted the redirect or encoded credentials incorrectly")
				}
				return response(200, "application/json", qqToken), nil
			case 2:
				if r.URL.Path != "/oauth2.0/me" || !reflect.DeepEqual(r.URL.Query(), url.Values{"access_token": {"private-token"}, "fmt": {"json"}}) {
					t.Fatal("QQ identity request forwarded unexpected values")
				}
				return response(200, "text/html", profile), nil
			default:
				t.Fatal("attempted an extra QQ request")
				return nil, nil
			}
		})
		id, err := q.subject(t.Context(), "random-state", "private-browser", "code&?+")
		if err != nil || id != testOpenID || calls != 2 {
			t.Fatalf("expected only QQ OpenID with original case: %v", err)
		}
	}
}

func TestQQRejectsUntrustedResponses(t *testing.T) {
	for _, tc := range []struct {
		name string
		step int
		body string
		want error
	}{
		{"reused code", 1, `{"error":100020,"error_description":"private-code"}`, ErrInvalid},
		{"provider error", 1, `{"error":"100010","access_token":"private-token","expires_in":123}`, auth.ErrUnavailable},
		{"expired", 1, `{"access_token":"private-token","expires_in":0}`, auth.ErrUnavailable},
		{"missing token", 1, `{"expires_in":7776000}`, auth.ErrUnavailable},
		{"oversize", 1, qqToken + strings.Repeat(" ", 16<<10), auth.ErrUnavailable},
		{"wrong app", 2, `{"client_id":"100002","openid":"` + testOpenID + `"}`, auth.ErrUnavailable},
		{"missing audience", 2, `{"openid":"` + testOpenID + `"}`, auth.ErrUnavailable},
		{"wrong subject", 2, `{"client_id":100001,"unionid":"` + testOpenID + `"}`, auth.ErrUnavailable},
		{"short OpenID", 2, `{"client_id":100001,"openid":"FEED"}`, auth.ErrUnavailable},
		{"bad OpenID", 2, `{"client_id":100001,"openid":"0000000000000000000000000000000Z"}`, auth.ErrUnavailable},
		{"revoked token", 2, `{"error":100014}`, ErrInvalid},
		{"duplicate key", 2, `{"client_id":999999,` + qqIdentity[1:], auth.ErrUnavailable},
		{"trailing object", 2, qqIdentity + `{}`, auth.ErrUnavailable},
		{"JSONP", 2, `callback(` + qqIdentity + `)`, auth.ErrUnavailable},
		{"redirect", 1, "", auth.ErrUnavailable},
		{"non-success", 2, qqIdentity, auth.ErrUnavailable},
		{"transport", 1, "", auth.ErrUnavailable},
	} {
		t.Run(tc.name, func(t *testing.T) {
			q := newQQ(testQQID, "private-secret", origin)
			calls := 0
			q.client.Transport = providerTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				if calls > tc.step {
					t.Fatal("continued after an untrusted QQ response")
				}
				if calls < tc.step {
					return response(200, "application/json", qqToken), nil
				}
				switch tc.name {
				case "redirect":
					res := response(302, "text/plain", "")
					res.Header.Set("Location", "https://other.example.invalid/")
					return res, nil
				case "non-success":
					return response(500, "application/json", tc.body), nil
				case "transport":
					return nil, errors.New(r.URL.String())
				}
				return response(200, "application/json", tc.body), nil
			})
			id, err := q.subject(t.Context(), "state", "browser", "private-code")
			if id != "" || err != tc.want || calls != tc.step {
				t.Fatal("accepted unexpected identity, retried, or exposed an upstream error")
			}
		})
	}
}
