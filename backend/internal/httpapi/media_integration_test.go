//go:build integration

package httpapi

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"hash/crc32"
	"image"
	"image/color"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/account"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/config"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/media"
)

const (
	uploads      = "/api/v1/media/uploads/"
	images       = "/api/v1/media/images/"
	covers       = uploads + "gallery-thumbnail/"
	projectsPath = "/api/v1/gallery/projects"
	reviewsPath  = "/api/v1/gallery/reviews"
	firstUpload  = "ed96b288-5f79-4fa8-91d9-9bad7c404822"
	nextUpload   = "00c4b9b9-3b16-4e16-b63e-25a148d4e983"
)

type mediaFixture struct {
	adminFixture
	cfg    config.Config
	author *http.Cookie
	user   string
}

func mediaSetup(t *testing.T) mediaFixture {
	t.Helper()
	f := mediaFixture{adminFixture: adminSetup(t)}
	f.author, f.user = f.activeMember(t, "cover-author")
	f.cfg = config.Config{Environment: "test", PublicOrigin: adminOrigin, DependencyTimeout: 3 * time.Second, SessionTTL: time.Hour,
		MaxBodyBytes: 1 << 20, RateLimitHMACKey: make([]byte, 32), Media: config.MediaConfig{BudgetBytes: 10 << 30, Root: t.TempDir(), Gallery: true, Activity: true}}
	var err error
	f.h, err = NewAuthHandler(f.pool, nil, f.cfg)
	if err != nil {
		t.Fatal(err)
	}
	return f
}

func samplePNG(t *testing.T, red byte) []byte {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, 32, 18))
	img.SetNRGBA(4, 4, color.NRGBA{R: red, A: 190})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func (f mediaFixture) call(cookie *http.Cookie, subject, method, path string, data []byte) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, bytes.NewReader(data))
	if cookie != nil {
		r.AddCookie(cookie)
	}
	if subject != "" {
		r.Header.Set("X-XCA-Expected-User", subject)
	}
	r.Header.Set("Origin", adminOrigin)
	if len(data) > 0 && (data[0] == '{' || data[0] == '[') {
		r.Header.Set("Content-Type", "application/json")
	} else if data != nil {
		r.Header.Set("Content-Type", "image/png")
	}
	w := httptest.NewRecorder()
	f.h.ServeHTTP(w, r)
	return w
}

func (f mediaFixture) check(t *testing.T, cookie *http.Cookie, subject, method, path string, data []byte, want int) []byte {
	t.Helper()
	w := f.call(cookie, subject, method, path, data)
	if w.Code != want || w.Header().Get("Cache-Control") != "no-store" || w.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("%s %s: got %d want %d, type %s", method, path, w.Code, want, w.Header().Get("Content-Type"))
	}
	if want == 429 && w.Header().Get("Retry-After") == "" {
		t.Fatal("missing retry delay")
	}
	if strings.HasPrefix(path, images) && want == 200 {
		img, format, err := image.Decode(bytes.NewReader(w.Body.Bytes()))
		if err != nil || format != "webp" || w.Header().Get("Content-Type") != "image/webp" {
			t.Fatalf("invalid WebP response: %v", err)
		}
		if _, _, _, a := img.At(4, 4).RGBA(); a != 190*257 {
			t.Fatal("stored cover lost partial transparency")
		}
	}
	return w.Body.Bytes()
}

func receiptID(t *testing.T, data []byte) string {
	t.Helper()
	var r media.Receipt
	if err := json.Unmarshal(data, &r); err != nil || r.ImageID == "" || r.Width != 32 || r.Height != 18 || r.Bytes == 0 || r.Bytes > media.MaxBytes || r.ContentType != "image/webp" || r.State != "ready" || r.ExpiresAt == nil || bytes.Contains(data, []byte("object_key")) {
		t.Fatalf("invalid receipt %s", data)
	}
	return r.ImageID
}

func submission(id string) []byte {
	return []byte(fmt.Sprintf(`{"requestId":"fa5615f0-8b62-408e-b903-c23b19a89b58","thumbnailImageId":%q,"project":{"name":"Portal","author":"Student","description":"Showcase","category":"web","tags":[],"releaseDate":"2026-10-10","version":"1","preview":{"source":"author","url":"https://example.test/"}}}`, id))
}

func TestMediaGalleryLifecycle(t *testing.T) {
	f := mediaSetup(t)
	ctx := t.Context()
	data := samplePNG(t, 190)
	f.check(t, nil, "", "PUT", covers+firstUpload, data, 401)
	f.check(t, f.author, "", "PUT", covers+firstUpload, data, 400)
	f.check(t, f.author, f.managerID, "PUT", covers+firstUpload, data, 401)
	f.check(t, f.ordinary, f.ordinaryID, "PUT", covers+firstUpload, data, 403)
	results := make(chan *httptest.ResponseRecorder, 2)
	for range 2 {
		go func() { results <- f.call(f.author, f.user, "PUT", covers+firstUpload, data) }()
	}
	a, b := <-results, <-results
	if b.Code == 201 {
		a, b = b, a
	}
	if a.Code != 201 || b.Code != 202 && b.Code != 200 {
		t.Fatalf("concurrent upload: %d, %d", a.Code, b.Code)
	}
	id := receiptID(t, a.Body.Bytes())
	url := images + id
	if got := receiptID(t, f.check(t, f.author, f.user, "PUT", covers+firstUpload, data, 200)); got != id {
		t.Fatal("duplicate upload changed image")
	}
	f.check(t, f.author, f.user, "PUT", covers+firstUpload, samplePNG(t, 10), 409)
	f.check(t, f.manager, f.managerID, "GET", uploads+firstUpload, nil, 404)
	f.check(t, f.manager, f.managerID, "DELETE", uploads+firstUpload, nil, 404)
	f.check(t, f.author, "", "GET", url, nil, 404)
	body := submission(id)
	f.check(t, f.author, "", "POST", projectsPath, body, 400)
	f.check(t, f.author, f.managerID, "POST", projectsPath, body, 401)
	f.check(t, f.manager, f.managerID, "POST", projectsPath, body, 409)
	f.check(t, f.author, f.user, "POST", projectsPath, bytes.Replace(body, []byte(`"tags"`), []byte(`"thumbnail":"/vibe-thumbnails/old.png","tags"`), 1), 400)
	for range 2 {
		go func() { results <- f.call(f.author, f.user, "POST", projectsPath, body) }()
	}
	a, b = <-results, <-results
	if a.Code != 200 || b.Code != 200 || a.Body.String() != b.Body.String() {
		t.Fatalf("concurrent binding: %d, %d", a.Code, b.Code)
	}
	var project struct {
		ID string `json:"id"`
	}
	if json.Unmarshal(a.Body.Bytes(), &project) != nil || project.ID == "" {
		t.Fatal("missing submission id")
	}
	receipt := f.check(t, f.author, f.user, "GET", uploads+firstUpload, nil, 200)
	if !bytes.Contains(receipt, []byte(project.ID)) || !bytes.Contains(receipt, []byte(`"state":"bound"`)) {
		t.Fatalf("unconfirmed submission %s", receipt)
	}
	f.check(t, f.author, f.user, "DELETE", uploads+firstUpload, nil, 409)
	second := receiptID(t, f.check(t, f.author, f.user, "PUT", covers+nextUpload, data, 201))
	f.check(t, f.author, f.user, "POST", projectsPath, submission(second), 409)
	f.check(t, f.author, f.user, "DELETE", uploads+nextUpload, nil, 204)
	f.check(t, f.author, f.user, "GET", uploads+nextUpload, nil, 409)
	f.check(t, f.author, f.user, "PUT", covers+nextUpload, data, 409)
	f.check(t, nil, "", "GET", url, nil, 404)
	f.check(t, f.ordinary, "", "GET", url, nil, 404)
	f.check(t, f.author, "", "GET", url, nil, 200)
	reviewer, reviewerID := f.contentAdmin(t)
	f.check(t, f.manager, "", "GET", url, nil, 404)
	f.check(t, reviewer, "", "GET", url, nil, 200)
	for _, list := range [][]byte{f.check(t, reviewer, "", "GET", reviewsPath, nil, 200), f.check(t, f.author, "", "GET", "/api/v1/gallery/mine", nil, 200)} {
		if !bytes.Contains(list, []byte(url)) || !bytes.Contains(list, []byte(`"thumbnailImage"`)) {
			t.Fatal("missing private thumbnail")
		}
	}
	decision := func(action string) []byte {
		return []byte(fmt.Sprintf(`{"projectId":%q,"decision":%q,"reason":"test"}`, project.ID, action))
	}
	if err := account.New(f.pool).SetMembershipStatus(ctx, reviewerID, "suspended"); err != nil {
		t.Fatal(err)
	}
	f.check(t, reviewer, "", "GET", url, nil, 404)
	f.check(t, reviewer, reviewerID, "POST", reviewsPath, decision("approved"), 403)
	f.check(t, f.access, f.accessID, "POST", reviewsPath, decision("approved"), 204)
	if !bytes.Contains(f.check(t, nil, "", "GET", projectsPath, nil, 200), []byte(url)) {
		t.Fatal("published cover missing")
	}
	f.cfg.Media.Gallery = false
	var err error
	f.h, err = NewAuthHandler(f.pool, nil, f.cfg)
	if err != nil {
		t.Fatal(err)
	}
	f.check(t, f.author, f.user, "PUT", covers+firstUpload, data, 404)
	f.check(t, nil, "", "GET", url, nil, 200)
	f.check(t, f.access, f.accessID, "POST", reviewsPath, decision("withdrawn"), 204)
	f.check(t, nil, "", "GET", url, nil, 404)
	f.check(t, f.access, "", "GET", url, nil, 404)
	f.check(t, f.author, "", "GET", url, nil, 200)
	if _, err := f.pool.Exec(ctx, `UPDATE media.images SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1`, id); err != nil {
		t.Fatal(err)
	}
	f.check(t, f.author, "", "GET", url, nil, 404)
	if err := media.Volume(f.cfg.Media.Root).Cleanup(ctx, f.pool); err != nil {
		t.Fatal(err)
	}
	files, err := os.ReadDir(f.cfg.Media.Root)
	if err != nil || len(files) != 0 {
		t.Fatalf("retained files: %d %v", len(files), err)
	}
}

func TestMediaMissingFileAndUploadLimits(t *testing.T) {
	f := mediaSetup(t)
	data := samplePNG(t, 28)
	id := receiptID(t, f.check(t, f.author, f.user, "PUT", covers+firstUpload, data, 201))
	var saved struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(f.check(t, f.author, f.user, "POST", projectsPath, submission(id), 200), &saved); err != nil {
		t.Fatal(err)
	}
	var key string
	if err := f.pool.QueryRow(t.Context(), `SELECT object_key FROM media.images WHERE id=$1`, id).Scan(&key); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(f.cfg.Media.Root, key)); err != nil {
		t.Fatal(err)
	}
	reviewer, reviewerID := f.contentAdmin(t)
	f.check(t, reviewer, "", "GET", images+id, nil, 404)
	decide := func(action string) []byte {
		return []byte(fmt.Sprintf(`{"projectId":%q,"decision":%q,"reason":"missing cover"}`, saved.ID, action))
	}
	f.check(t, reviewer, reviewerID, "POST", reviewsPath, decide("approved"), 409)
	f.check(t, reviewer, reviewerID, "POST", reviewsPath, decide("rejected"), 204)
	for i := range 10 {
		uploadID := fmt.Sprintf("9c414351-d223-4557-8888-%012d", i)
		if i == 3 {
			f.check(t, f.author, f.user, "PUT", covers+uploadID, data, 429)
		}
		if i >= 3 {
			f.check(t, f.author, f.user, "DELETE", uploads+fmt.Sprintf("9c414351-d223-4557-8888-%012d", i-3), nil, 204)
		}
		if i == 9 {
			f.check(t, f.author, f.user, "PUT", covers+uploadID, data, 429)
			break
		}
		f.check(t, f.author, f.user, "PUT", covers+uploadID, data, 201)
	}
}

func TestMediaUploadIPv6SourceQuota(t *testing.T) {
	f := mediaSetup(t)
	data := samplePNG(t, 28)
	upload := func(peer, id string, want int) {
		t.Helper()
		r := httptest.NewRequest("PUT", covers+id, bytes.NewReader(data))
		r.RemoteAddr = peer
		r.AddCookie(f.author)
		r.Header.Set("Origin", adminOrigin)
		r.Header.Set("X-XCA-Expected-User", f.user)
		r.Header.Set("Content-Type", "image/png")
		w := httptest.NewRecorder()
		f.h.ServeHTTP(w, r)
		if w.Code != want || want == 429 && w.Header().Get("Retry-After") == "" {
			t.Fatalf("upload from %s: got %d, want %d with appropriate retry headers", peer, w.Code, want)
		}
	}
	upload("[2001:db8::1]:443", firstUpload, 201)
	// Fill only the source allowance, including the next window if the clock rolls over.
	// 只填满来源额度，同时覆盖测试跨过窗口边界的情况。
	if _, err := f.pool.Exec(t.Context(), `WITH filled AS (
		UPDATE media.quotas SET bytes = 24 * 1024 * 1024 WHERE scope <> 'global' RETURNING *
	) INSERT INTO media.quotas (scope, window_start, bytes)
	SELECT scope, window_start + interval '10 minutes', bytes FROM filled`); err != nil {
		t.Fatal(err)
	}
	upload("[2001:db8::2]:443", nextUpload, 429)
	upload("[2001:db8:0:1::1]:443", nextUpload, 201)
}

func TestMediaChunkedUpload(t *testing.T) {
	f := mediaSetup(t)
	server := httptest.NewServer(f.h)
	defer server.Close()
	pngData := samplePNG(t, 77)
	// A valid ancillary chunk brings the input exactly to the transport boundary.
	// 用合法的附加数据块构造恰好达到传输上限的图片。
	padding := make([]byte, media.MaxBytes-len(pngData))
	binary.BigEndian.PutUint32(padding, uint32(len(padding)-12))
	copy(padding[4:], "tEXtComment\x00private-camera")
	binary.BigEndian.PutUint32(padding[len(padding)-4:], crc32.ChecksumIEEE(padding[4:len(padding)-4]))
	data := bytes.Join([][]byte{pngData[:33], padding, pngData[33:]}, nil)
	f.check(t, f.author, f.user, "PUT", covers+firstUpload, append(bytes.Clone(data), 0), 413)
	for _, tc := range []struct {
		body []byte
		want int
	}{{nil, 400}, {append(bytes.Clone(data), 0), 413}, {data, 201}} {
		req, err := http.NewRequestWithContext(t.Context(), "PUT", server.URL+covers+firstUpload, io.NopCloser(bytes.NewReader(tc.body)))
		if err != nil {
			t.Fatal(err)
		}
		req.ContentLength = -1
		req.Header.Set("Content-Type", "image/png")
		req.Header.Set("Origin", adminOrigin)
		req.Header.Set("X-XCA-Expected-User", f.user)
		req.AddCookie(f.author)
		resp, err := server.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != tc.want {
			t.Fatalf("chunked %d: %d", len(tc.body), resp.StatusCode)
		}
	}
	entries, err := os.ReadDir(f.cfg.Media.Root)
	if err != nil || len(entries) != 1 {
		t.Fatalf("invalid object count %d", len(entries))
	}
	stored, err := os.ReadFile(filepath.Join(f.cfg.Media.Root, entries[0].Name()))
	if err != nil || bytes.Contains(stored, []byte("private-camera")) || http.DetectContentType(stored) != "image/webp" {
		t.Fatal("unprocessed file persisted")
	}
}
