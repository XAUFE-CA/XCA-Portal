package httpapi

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/getkin/kin-openapi/openapi3"
	"github.com/getkin/kin-openapi/openapi3filter"
	"github.com/getkin/kin-openapi/routers"
	"github.com/getkin/kin-openapi/routers/legacy"
)

func contractRoutes(t *testing.T) routers.Router {
	t.Helper()
	doc, err := openapi3.NewLoader().LoadFromFile("../../api/openapi.yaml")
	if err != nil {
		t.Fatal(err)
	}
	if err := doc.Validate(context.Background()); err != nil {
		t.Fatal(err)
	}
	router, err := legacy.NewRouter(doc)
	if err != nil {
		t.Fatal(err)
	}
	return router
}

func TestProbeResponsesMatchOpenAPI(t *testing.T) {
	router := contractRoutes(t)
	for _, tc := range []struct {
		path  string
		check DependencyCheck
		body  string
	}{
		{"/healthz", nil, ""},
		{"/healthz", nil, string(bytes.Repeat([]byte("x"), 1025))},
		{"/readyz", func(context.Context) error { return nil }, ""},
		{"/readyz", func(context.Context) error { return errors.New("private dependency detail") }, ""},
	} {
		req := httptest.NewRequest(http.MethodGet, tc.path, bytes.NewBufferString(tc.body))
		recorder := httptest.NewRecorder()
		NewHandler(tc.check, time.Second, 1024).ServeHTTP(recorder, req)
		route, params, err := router.FindRoute(req)
		if err != nil {
			t.Fatal(err)
		}
		input := &openapi3filter.ResponseValidationInput{
			RequestValidationInput: &openapi3filter.RequestValidationInput{Request: req, PathParams: params, Route: route},
			Status:                 recorder.Code,
			Header:                 recorder.Header(),
			Body:                   io.NopCloser(bytes.NewReader(recorder.Body.Bytes())),
		}
		if err := openapi3filter.ValidateResponse(context.Background(), input); err != nil {
			t.Errorf("%s status %d: %v", tc.path, recorder.Code, err)
		}
		if tc.path == "/healthz" && recorder.Code == http.StatusOK {
			input.Body = io.NopCloser(bytes.NewBufferString(`{"status":"unexpected"}`))
			if err := openapi3filter.ValidateResponse(context.Background(), input); err == nil {
				t.Error("invalid probe status passed contract validation")
			}
		}
	}
}

func TestAuthenticationContractExamples(t *testing.T) {
	router := contractRoutes(t)
	for _, tc := range []struct {
		name, method, path, body string
		status                   int
		cookie                   bool
		valid                    bool
	}{
		{"accepted flow", http.MethodPost, "/api/v1/auth/email/code", `{"flow_id":"abcdefghijklmnopqrstuvwxyz012345","expires_at":"2026-11-15T12:00:00Z"}`, 202, false, true},
		{"guest", http.MethodGet, "/api/v1/auth/session", `{"identity":null}`, 200, false, true},
		{"verified identity", http.MethodPost, "/api/v1/auth/email/verify", `{"identity":{"user_id":"c5088910-0151-40a1-870f-afb1ed526299","user":"member","label":"Member"}}`, 200, true, true},
		{"session requires account UUID", http.MethodGet, "/api/v1/auth/session", `{"identity":{"user":"member","label":"Member"}}`, 200, false, false},
		{"permissions require account UUID", http.MethodGet, "/api/v1/account/permissions", `{"roles":[],"permissions":[]}`, 200, false, false},
		{"verification cannot return guest", http.MethodPost, "/api/v1/auth/email/verify", `{"identity":null}`, 200, true, false},
		{"off with existing binding", http.MethodGet, "/api/v1/auth/oauth/bindings", `{"user_id":"c5088910-0151-40a1-870f-afb1ed526299","enabled":false,"verification":{"passkey":true,"totp":false},"binding":{"id":"99021915-ab20-46a9-b838-81c85561ed35","provider":"github","created_at":"2026-12-01T01:02:03Z","last_used_at":null}}`, 200, false, true},
		{"no binding", http.MethodGet, "/api/v1/auth/oauth/bindings", `{"user_id":"c5088910-0151-40a1-870f-afb1ed526299","enabled":true,"verification":{"passkey":false,"totp":true},"binding":null}`, 200, false, true},
		{"verification required", http.MethodGet, "/api/v1/auth/oauth/bindings", `{"user_id":"c5088910-0151-40a1-870f-afb1ed526299","enabled":true,"binding":null}`, 200, false, false},
		{"no external subject", http.MethodGet, "/api/v1/auth/oauth/bindings", `{"user_id":"c5088910-0151-40a1-870f-afb1ed526299","enabled":true,"verification":{"passkey":false,"totp":false},"binding":{"id":"99021915-ab20-46a9-b838-81c85561ed35","provider":"github","created_at":"2026-12-01T01:02:03Z","last_used_at":null,"subject":"1234"}}`, 200, false, false},
		{"GitHub step-up required", http.MethodPost, "/api/v1/auth/oauth/finish", `{"error":{"code":"step_up_required"}}`, 403, false, true},
		{"GitHub step-up email", http.MethodPost, "/api/v1/auth/oauth/github/step-up/options", `{"flow_id":"abcdefghijklmnopqrstuvwxyz012345","expires_at":"2026-11-15T12:00:00Z"}`, 202, false, true},
		{"GitHub proof cookie", http.MethodPost, "/api/v1/auth/oauth/github/step-up/verify", ``, 204, true, true},
		{"GitHub proof not in JSON", http.MethodPost, "/api/v1/auth/oauth/github/step-up/verify", `{"proof":"secret"}`, 204, true, false},
		{"unlink without rotation", http.MethodPost, "/api/v1/auth/oauth/unbind", ``, 204, false, true},
		{"unlink with rotation", http.MethodPost, "/api/v1/auth/oauth/unbind", ``, 204, true, true},
		{"QQ enabled", http.MethodGet, "/api/v1/auth/passkeys/capabilities", `{"management":false,"authentication":false,"qq":true}`, 200, false, true},
		{"omit disabled QQ", http.MethodGet, "/api/v1/auth/passkeys/capabilities", `{"management":false,"authentication":false,"qq":false}`, 200, false, false},
		{"QQ step-up email", http.MethodPost, "/api/v1/auth/oauth/qq/step-up/options", `{"flow_id":"abcdefghijklmnopqrstuvwxyz012345","expires_at":"2026-11-15T12:00:00Z"}`, 202, false, true},
		{"QQ proof cookie required", http.MethodPost, "/api/v1/auth/oauth/qq/step-up/verify", ``, 204, false, false},
		{"fixed QQ URL", http.MethodPost, "/api/v1/auth/oauth/qq/start", `{"authorization_url":"https://graph.qq.com/oauth2.0/authorize?client_id=123"}`, 200, true, true},
		{"untrusted QQ URL", http.MethodPost, "/api/v1/auth/oauth/qq/start", `{"authorization_url":"https://graph.qq.com.example/oauth2.0/authorize?client_id=123"}`, 200, true, false},
		{"fixed GitHub URL", http.MethodPost, "/api/v1/auth/oauth/github/start", `{"authorization_url":"https://github.com/login/oauth/authorize?client_id=example"}`, 200, true, true},
		{"untrusted provider URL", http.MethodPost, "/api/v1/auth/oauth/github/start", `{"authorization_url":"https://github.com.example/login/oauth/authorize?client_id=example"}`, 200, true, false},
		{"no guest OAuth login", http.MethodPost, "/api/v1/auth/oauth/finish", `{"identity":null}`, 200, true, false},
		{"binding cannot return identity", http.MethodPost, "/api/v1/auth/oauth/finish", `{"identity":null}`, 204, false, false},
		{"logout without body", http.MethodPost, "/api/v1/auth/logout", ``, 204, true, true},
		{"logout with body", http.MethodPost, "/api/v1/auth/logout", `{}`, 204, true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(tc.method, tc.path, nil)
			route, params, err := router.FindRoute(req)
			if err != nil {
				t.Fatal(err)
			}
			headers := http.Header{"Cache-Control": {"no-store"}, "Content-Type": {"application/json"}}
			if tc.status == http.StatusAccepted {
				headers.Set("Retry-After", "60")
			}
			if tc.cookie {
				headers.Set("Set-Cookie", "example=opaque; HttpOnly; Path=/")
			}
			input := &openapi3filter.ResponseValidationInput{
				RequestValidationInput: &openapi3filter.RequestValidationInput{Request: req, PathParams: params, Route: route},
				Status:                 tc.status,
				Header:                 headers,
				Body:                   io.NopCloser(bytes.NewBufferString(tc.body)),
			}
			err = openapi3filter.ValidateResponse(context.Background(), input)
			response := route.Operation.Responses.Status(tc.status)
			if err == nil && tc.body != "" && response != nil && len(response.Value.Content) == 0 {
				err = errors.New("response body is not permitted by the contract")
			}
			if (err == nil) != tc.valid {
				t.Fatalf("valid=%t, validation error: %v", tc.valid, err)
			}
		})
	}
}
