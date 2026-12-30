package oauth

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"unicode/utf8"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth"
	"golang.org/x/oauth2"
)

const (
	QQCallback = "/api/v1/auth/oauth/qq/callback"
	qqAPI      = "https://graph.qq.com/oauth2.0/"
)

var qqOpenID = regexp.MustCompile(`^[0-9a-fA-F]{32}$`)

func newQQ(id, secret, origin string) provider {
	return provider{
		name: "qq", namespace: id,
		app: oauth2.Config{
			ClientID: id, ClientSecret: secret, RedirectURL: origin + QQCallback,
			Endpoint: oauth2.Endpoint{AuthURL: qqAPI + "authorize", TokenURL: qqAPI + "token"},
		},
		client: loginClient(),
	}
}

func (p *provider) qqSubject(ctx context.Context, code string) (string, error) {
	token, err := p.qqRequest(ctx, p.app.Endpoint.TokenURL, url.Values{
		"grant_type": {"authorization_code"}, "client_id": {p.app.ClientID},
		"client_secret": {p.app.ClientSecret}, "redirect_uri": {p.app.RedirectURL}, "code": {code},
	})
	if err != nil {
		return "", err
	}
	ttl, err := token.expires.Int64()
	if err != nil || ttl <= 0 || token.accessToken == "" || len(token.accessToken) > 2048 {
		return "", auth.ErrUnavailable
	}
	// Check the token's audience using QQ's identity endpoint, never a profile or UnionID.
	// 通过 QQ 身份接口核对令牌所属应用，不调用资料接口，也不按 UnionID 关联。
	user, err := p.qqRequest(ctx, qqAPI+"me", url.Values{"access_token": {token.accessToken}})
	if err != nil {
		return "", err
	}
	if user.clientID != p.app.ClientID || !qqOpenID.MatchString(user.openID) {
		return "", auth.ErrUnavailable
	}
	return user.openID, nil
}

// QQ requires GET for both calls. Neither the request URL nor the response may escape this client.
// QQ 的两个接口都要求 GET 请求，不能向调用方传递含凭据的地址、网络错误或原始响应。
func (p *provider) qqRequest(ctx context.Context, endpoint string, params url.Values) (qqReply, error) {
	params.Set("fmt", "json")
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint+"?"+params.Encode(), nil)
	if err != nil {
		return qqReply{}, auth.ErrUnavailable
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Cache-Control", "no-store")
	res, err := p.client.Do(req)
	if err != nil {
		return qqReply{}, auth.ErrUnavailable
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return qqReply{}, auth.ErrUnavailable
	}
	const limit = 16 << 10
	body, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	if err != nil || len(body) > limit || !utf8.Valid(body) {
		return qqReply{}, auth.ErrUnavailable
	}
	return decodeQQ(body)
}

type qqReply struct {
	accessToken, clientID, openID string
	expires                       json.Number
}

// Reject duplicate fields instead of letting a second identity replace the first.
// 拒绝重复字段，防止后一个身份覆盖前一个身份。
func decodeQQ(body []byte) (qqReply, error) {
	d := json.NewDecoder(bytes.NewReader(body))
	if start, err := d.Token(); err != nil || start != json.Delim('{') {
		return qqReply{}, auth.ErrUnavailable
	}
	var reply qqReply
	var appID, failure json.Number
	seen := make(map[string]bool)
	for d.More() {
		key, err := d.Token()
		name, ok := key.(string)
		if err != nil || !ok || seen[name] {
			return qqReply{}, auth.ErrUnavailable
		}
		seen[name] = true
		var discard json.RawMessage
		var value any
		switch name {
		case "access_token":
			value = &reply.accessToken
		case "expires_in":
			value = &reply.expires
		case "client_id":
			value = &appID
		case "openid":
			value = &reply.openID
		case "error":
			value = &failure
		default:
			value = &discard
		}
		if d.Decode(value) != nil {
			return qqReply{}, auth.ErrUnavailable
		}
	}
	if end, err := d.Token(); err != nil || end != json.Delim('}') {
		return qqReply{}, auth.ErrUnavailable
	}
	if _, err := d.Token(); err != io.EOF {
		return qqReply{}, auth.ErrUnavailable
	}
	if seen["error"] {
		switch failure.String() {
		case "100013", "100014", "100015", "100016", "100018", "100020", "100030":
			return qqReply{}, ErrInvalid
		default:
			return qqReply{}, auth.ErrUnavailable
		}
	}
	reply.clientID = appID.String()
	return reply, nil
}
