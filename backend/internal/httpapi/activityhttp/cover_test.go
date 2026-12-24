package activityhttp

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/activity"
)

func TestActivityCoverWriteInput(t *testing.T) {
	const id = "9aa56d0a-0240-4eb9-a1fb-96439d0c18a2"
	const fields = `"slug":"cover-test","title":"Cover test","format":"offline","categories":["other"],
		"visibility":"public","eligibility":"authenticated","starts_at":"2026-02-01T00:00:00Z","ends_at":"2026-02-01T01:00:00Z"`
	const set = `"cover_change":{"action":"set","image_id":"` + id + `"}`
	const remove = `"cover_change":{"action":"remove"}`
	const version = `"version":5,`
	decode := func(method, extra string, expected bool) (activity.ActivityInput, int64, bool) {
		t.Helper()
		r := httptest.NewRequest(method, AdminBasePath, strings.NewReader(`{`+fields+`,`+extra+`}`))
		r.Header.Set("Content-Type", "application/json")
		if expected {
			r.Header.Set("X-XCA-Expected-User", "fcaa5388-329b-41eb-896f-e74a8e264781")
		}
		w := httptest.NewRecorder()
		in, v, ok := decodeActivityInput(w, r, 128*1024)
		if !ok && w.Code != http.StatusBadRequest {
			t.Fatalf("%s %s: status %d", method, extra, w.Code)
		}
		return in, v, ok && activity.ValidateInput(&in, method == http.MethodPost) == nil
	}
	for _, tc := range []struct {
		method, extra string
		expected      bool
	}{
		{"POST", set, false},
		{"POST", remove, true},
		{"POST", version + set, true},
		{"POST", `"cover_url":"https://cdn.example.org/cover.png"`, false},
		{"PUT", set, true},
		{"PUT", version + set, false},
		{"PUT", version + remove, false},
		{"PUT", version + `"cover_change":null`, true},
		{"PUT", version + `"cover_change":{}`, true},
		{"PUT", version + `"cover_change":{"action":"keep"}`, true},
		{"PUT", version + `"cover_change":{"action":"set"}`, true},
		{"PUT", version + `"cover_change":{"action":"set","image_id":null}`, true},
		{"PUT", version + `"cover_change":{"action":"set","image_id":"bad-id"}`, true},
		{"PUT", version + `"cover_change":{"action":"remove","image_id":""}`, true},
		{"PUT", version + `"cover_change":{"action":"remove","image_id":null}`, true},
		{"PUT", version + `"cover_change":{"action":"remove","extra":false}`, true},
		{"PUT", version + `"cover_change":{"action":"set","action":"remove"}`, true},
		{"PUT", version + `"COVER_CHANGE":{"action":"remove"}`, true},
		{"PUT", version + `"cover_change":{"Action":"remove"}`, true},
		{"PUT", version + `"cover_image":null`, true},
		{"PUT", version + set + `,` + remove, true},
		{"PUT", version + set + `,"cover_url":"/brand/old.png"`, true},
		{"PUT", version + remove + `,"cover_url":"/activities/old.png"`, true},
		{"PUT", version + remove + `,"cover_url":"/brand/old.png","cover_url":null`, true},
	} {
		if _, _, ok := decode(tc.method, tc.extra, tc.expected); ok {
			t.Errorf("unexpectedly accepted %s %s (expected user: %t)", tc.method, tc.extra, tc.expected)
		}
	}
	for _, extra := range []string{`"cover_url":null`, `"cover_url":""`, `"cover_url":"/activities/static.jpg"`, `"cover_url":"https://cdn.example.org/old.png"`} {
		in, v, ok := decode("PUT", version+extra, false)
		if !ok || v != 5 || in.CoverChange != nil {
			t.Errorf("legacy update %s: change=%+v version=%d valid=%t", extra, in.CoverChange, v, ok)
		}
	}
	if in, _, ok := decode("POST", set+`,"cover_url":null`, true); !ok || in.CoverChange == nil || in.CoverChange.ImageID != id {
		t.Fatalf("create with image: %+v, %t", in.CoverChange, ok)
	}
	if in, v, ok := decode("PUT", version+remove+`,"cover_url":""`, true); !ok || v != 5 || in.CoverChange == nil || in.CoverChange.Action != "remove" {
		t.Fatalf("remove image: %+v, %d, %t", in.CoverChange, v, ok)
	}
}
