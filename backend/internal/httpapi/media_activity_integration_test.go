//go:build integration

package httpapi

import (
	"bytes"
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/media"
)

func TestMediaActivityVisibility(t *testing.T) {
	f := mediaSetup(t)
	const create = "/api/v1/admin/activities"
	const activityUploads = uploads + "activity-cover/"
	data := samplePNG(t, 128)
	f.check(t, f.author, f.user, "PUT", activityUploads+firstUpload, data, 403)
	id := receiptID(t, f.check(t, f.access, f.accessID, "PUT", activityUploads+firstUpload, data, 201))
	f.check(t, f.access, f.accessID, "POST", projectsPath, submission(id), 409)
	now := time.Now().UTC().Truncate(time.Second)
	draft := map[string]any{"slug": "demo-cover", "title": "Cover", "summary": "Cover test", "format": "offline", "location": "Campus",
		"categories": []string{"workshop"}, "visibility": "public", "eligibility": "active_member", "online_access_policy": "registered",
		"starts_at": now.Add(time.Hour), "ends_at": now.Add(2 * time.Hour), "cover_change": map[string]string{"action": "set", "image_id": id}}
	payload := func() []byte {
		b, err := json.Marshal(draft)
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	f.check(t, f.access, "", "POST", create, payload(), 400)
	var detail struct {
		ID      string       `json:"id"`
		Version int          `json:"version"`
		Cover   *media.Image `json:"cover_image"`
	}
	read := func(data []byte, expected string) {
		t.Helper()
		detail.Cover = nil
		if err := json.Unmarshal(data, &detail); err != nil || detail.ID == "" {
			t.Fatalf("invalid detail %v", err)
		}
		if expected != "" && (detail.Cover == nil || detail.Cover.URL != images+expected || detail.Cover.Width != 32) || expected == "" && detail.Cover != nil {
			t.Fatal("activity cover mismatch")
		}
	}
	read(f.check(t, f.access, f.accessID, "POST", create, payload(), 201), id)
	path := create + "/" + detail.ID
	f.check(t, nil, "", "GET", images+id, nil, 404)
	f.check(t, f.author, "", "GET", images+id, nil, 404)
	f.check(t, f.access, "", "GET", images+id, nil, 200)
	edit := activityUploads + detail.ID + "/" + nextUpload
	f.check(t, f.author, f.user, "PUT", edit, data, 403)
	read(f.check(t, f.access, f.accessID, "POST", path+"/publish", []byte(fmt.Sprintf(`{"version":%d}`, detail.Version)), 200), id)
	f.check(t, nil, "", "GET", images+id, nil, 200)
	if !bytes.Contains(f.check(t, nil, "", "GET", "/api/v1/activities", nil, 200), []byte(images+id)) {
		t.Fatal("activity list omitted the cover")
	}
	delete(draft, "cover_change")
	for _, visibility := range []string{"authenticated", "member"} {
		draft["visibility"], draft["version"] = visibility, detail.Version
		read(f.check(t, f.access, f.accessID, "PUT", path, payload(), 200), id)
		f.check(t, nil, "", "GET", images+id, nil, 404)
		f.check(t, f.author, "", "GET", images+id, nil, 200)
		code := 200
		if visibility == "member" {
			code = 404
		}
		f.check(t, f.ordinary, "", "GET", images+id, nil, code)
	}
	next := receiptID(t, f.check(t, f.access, f.accessID, "PUT", edit, data, 201))
	f.check(t, f.access, f.accessID, "PUT", activityUploads+nextUpload, data, 409)
	draft["cover_change"] = map[string]string{"action": "set", "image_id": next}
	f.check(t, f.access, f.accessID, "PUT", path, payload(), 409)
	f.check(t, f.author, "", "GET", images+id, nil, 200)
	f.check(t, f.author, "", "GET", images+next, nil, 404)
	draft["version"] = detail.Version
	read(f.check(t, f.access, f.accessID, "PUT", path, payload(), 200), next)
	f.check(t, f.access, "", "GET", images+id, nil, 404)
	f.check(t, f.author, "", "GET", images+next, nil, 200)
	draft["version"], draft["cover_change"] = detail.Version, map[string]string{"action": "remove"}
	read(f.check(t, f.access, f.accessID, "PUT", path, payload(), 200), "")
	f.check(t, f.access, "", "GET", images+next, nil, 404)
}
