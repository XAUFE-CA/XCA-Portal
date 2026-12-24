package mediahttp

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	az "github.com/XAUFE-CA/XCA-Portal/backend/internal/authorization"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/config"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/httpapi/internal/transport"
)

func TestUploadRequestGuards(t *testing.T) {
	const id = "6af1ed59-7793-4a8a-9aac-15cdfa1edb96"
	const origin = "https://example.test"
	const gallery = prefix + "uploads/gallery-thumbnail/" + id
	cfg := config.Config{PublicOrigin: origin, MaxBodyBytes: 10, DependencyTimeout: time.Second, Media: config.MediaConfig{Root: t.TempDir(), Gallery: true}}
	cookies := transport.NewSessionCookie(false, time.Hour)
	h, err := New(nil, az.New(nil), cookies, &cfg)
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		path   string
		change func(*http.Request)
		want   int
	}{
		{prefix + "uploads/activity-cover/" + id, nil, 404},
		{prefix + "uploads/avatar/" + id, nil, 404},
		{prefix + "uploads/gallery-thumbnail/" + id + "/" + id, nil, 404},
		{gallery + "?url=outside", nil, 400},
		{gallery, func(r *http.Request) { r.Header.Del("Origin") }, 403},
		{gallery, func(r *http.Request) { r.Header.Add("Origin", origin) }, 403},
		{gallery, func(r *http.Request) { r.Header.Del("X-XCA-Expected-User") }, 400},
		{gallery, func(r *http.Request) { r.Header.Add("X-XCA-Expected-User", id) }, 400},
		{gallery, func(r *http.Request) { r.Header.Set("Content-Type", "image/webp") }, 415},
		{gallery, func(r *http.Request) { r.Header.Add("Content-Type", "image/jpeg") }, 415},
		{gallery, func(r *http.Request) { r.Header.Set("Content-Encoding", "gzip") }, 415},
		{gallery, func(r *http.Request) { r.ContentLength = 11 }, 413},
		{gallery, func(r *http.Request) { r.Method = "POST" }, 405},
	} {
		r := httptest.NewRequest("PUT", tc.path, strings.NewReader("body"))
		r.Header.Set("Origin", origin)
		r.Header.Set("X-XCA-Expected-User", id)
		r.Header.Set("Content-Type", "image/png")
		r.AddCookie(cookies.Cookie("invalid", false))
		if tc.change != nil {
			tc.change(r)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != tc.want || w.Header().Get("Cache-Control") != "no-store" {
			t.Errorf("%s: got %d want %d", tc.path, w.Code, tc.want)
		}
	}
}
