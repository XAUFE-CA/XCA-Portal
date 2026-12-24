package httpapi

import (
	"bytes"
	"context"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gen2brain/vpx/webp"
	"github.com/getkin/kin-openapi/openapi3filter"
	"github.com/getkin/kin-openapi/routers"
)

const (
	mediaAccount   = "c5088910-0151-40a1-870f-afb1ed526299"
	mediaResource  = "42fb5d33-da4c-4891-86d1-dc0127dfca49"
	mediaUpload    = "46c1f7c8-05f1-4390-923e-29d6185d0d8c"
	mediaImage     = "1d797d86-108d-4da8-899d-bf672c161090"
	mediaBase      = "/api/v1/media/"
	uploadPath     = mediaBase + "uploads/"
	galleryUpload  = uploadPath + "gallery-thumbnail/" + mediaUpload
	activityUpload = uploadPath + "activity-cover/" + mediaUpload
	targetedUpload = uploadPath + "activity-cover/" + mediaResource + "/" + mediaUpload
	uploadStatus   = uploadPath + mediaUpload
	imagePath      = mediaBase + "images/" + mediaImage
)

func mediaContractInput(t *testing.T, routes routers.Router, method, path, body string) *openapi3filter.RequestValidationInput {
	t.Helper()
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	route, params, err := routes.FindRoute(r)
	if err != nil {
		t.Fatal(err)
	}
	return &openapi3filter.RequestValidationInput{Request: r, PathParams: params, Route: route}
}

func contractImages(t *testing.T) (string, string, string) {
	t.Helper()
	cover := image.NewGray(image.Rect(0, 0, 16, 9))
	var p, j, w bytes.Buffer
	if err := png.Encode(&p, cover); err != nil {
		t.Fatal(err)
	}
	if err := jpeg.Encode(&j, cover, nil); err != nil {
		t.Fatal(err)
	}
	if err := webp.Encode(&w, cover, webp.EncodeOptions{Quality: 85}); err != nil {
		t.Fatal(err)
	}
	return p.String(), j.String(), w.String()
}

func TestMediaRequestContract(t *testing.T) {
	routes := contractRoutes(t)
	p, j, w := contractImages(t)
	const origin = "https://portal.example"
	for _, tc := range []struct {
		name, method, path, body, contentType, origin, expected string
		guest, valid                                            bool
	}{
		{"public switches", "GET", mediaBase + "capabilities", "", "", "", "", true, true},
		{"public cover", "GET", imagePath, "", "", "", "", true, true},
		{"project PNG", "PUT", galleryUpload, p, "image/png", origin, mediaAccount, false, true},
		{"new activity JPEG", "PUT", activityUpload, j, "image/jpeg", origin, mediaAccount, false, true},
		{"targeted activity", "PUT", targetedUpload, p, "image/png", origin, mediaAccount, false, true},
		{"no targeted project", "PUT", uploadPath + "gallery-thumbnail/" + mediaResource + "/" + mediaUpload, p, "image/png", origin, mediaAccount, false, false},
		{"no avatar purpose", "PUT", uploadPath + "avatar/" + mediaUpload, p, "image/png", origin, mediaAccount, false, false},
		{"session required", "PUT", galleryUpload, p, "image/png", origin, mediaAccount, true, false},
		{"missing account", "PUT", galleryUpload, p, "image/png", origin, "", false, false},
		{"missing origin", "PUT", targetedUpload, p, "image/png", "", mediaAccount, false, false},
		{"no JSON upload", "PUT", galleryUpload, `{}`, "application/json", origin, mediaAccount, false, false},
		{"no SVG upload", "PUT", targetedUpload, `<svg/>`, "image/svg+xml", origin, mediaAccount, false, false},
		{"no WebP upload", "PUT", galleryUpload, w, "image/webp", origin, mediaAccount, false, false},
		{"no WebP replacement", "PUT", targetedUpload, w, "image/webp", origin, mediaAccount, false, false},
		{"status", "GET", uploadStatus, "", "", "", "", false, true},
		{"private status", "GET", uploadStatus, "", "", "", "", true, false},
		{"abandon", "DELETE", uploadStatus, "", "", origin, mediaAccount, false, true},
		{"abandon requires account", "DELETE", uploadStatus, "", "", origin, "", false, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			input := mediaContractInput(t, routes, tc.method, tc.path, tc.body)
			if !tc.guest {
				input.Request.AddCookie(&http.Cookie{Name: "__Host-xca_session", Value: "example"})
			}
			for name, value := range map[string]string{"Origin": tc.origin, "X-XCA-Expected-User": tc.expected, "Content-Type": tc.contentType} {
				if value != "" {
					input.Request.Header.Set(name, value)
				}
			}
			input.Options = &openapi3filter.Options{AuthenticationFunc: func(_ context.Context, auth *openapi3filter.AuthenticationInput) error {
				_, err := input.Request.Cookie(auth.SecurityScheme.Name)
				return err
			}}
			if err := openapi3filter.ValidateRequest(t.Context(), input); (err == nil) != tc.valid {
				t.Fatalf("valid=%t, validation error: %v", tc.valid, err)
			}
		})
	}
}

func TestMediaResponseContract(t *testing.T) {
	routes := contractRoutes(t)
	p, j, w := contractImages(t)
	const (
		fields     = `{"image_id":"` + mediaImage + `","width":1280,"height":720,"bytes":184320,"content_type":"image/webp",`
		expiry     = `"expires_at":"2026-12-24T05:00:00Z"`
		resource   = `"resource_id":"` + mediaResource + `"`
		ready      = fields + `"state":"ready",` + expiry + `}`
		bound      = fields + `"state":"bound",` + resource + `}`
		processing = `{"state":"processing"}`
		conflict   = `{"error":{"code":"conflict"}}`
		missing    = `{"error":{"code":"not_found"}}`
		invalid    = `{"error":{"code":"invalid_request"}}`
	)
	for _, tc := range []struct {
		name, method, path string
		status             int
		body, retry        string
		valid              bool
	}{
		{"switches independent", "GET", mediaBase + "capabilities", 200, `{"gallery_thumbnail":true,"activity_cover":false}`, "", true},
		{"new WebP thumbnail", "PUT", galleryUpload, 201, ready, "", true},
		{"new WebP cover", "PUT", targetedUpload, 201, ready, "", true},
		{"no new JPEG", "PUT", galleryUpload, 201, strings.Replace(ready, "image/webp", "image/jpeg", 1), "", false},
		{"no new PNG", "PUT", targetedUpload, 201, strings.Replace(ready, "image/webp", "image/png", 1), "", false},
		{"legacy JPEG replay", "PUT", galleryUpload, 200, strings.Replace(ready, "image/webp", "image/jpeg", 1), "", true},
		{"legacy PNG status", "GET", uploadStatus, 200, strings.Replace(bound, "image/webp", "image/png", 1), "", true},
		{"unsupported receipt format", "GET", uploadStatus, 200, strings.Replace(ready, "image/webp", "image/avif", 1), "", false},
		{"replay after save", "PUT", targetedUpload, 200, bound, "", true},
		{"in progress", "PUT", activityUpload, 202, processing, "1", true},
		{"disabled", "PUT", activityUpload, 404, missing, "", true},
		{"too large", "PUT", galleryUpload, 413, invalid, "", true},
		{"unsupported format", "PUT", galleryUpload, 415, invalid, "", true},
		{"bad dimensions", "PUT", targetedUpload, 422, invalid, "", true},
		{"throttled", "PUT", galleryUpload, 429, `{"error":{"code":"rate_limited"}}`, "10", true},
		{"retry required", "GET", uploadStatus, 202, processing, "", false},
		{"ready status", "GET", uploadStatus, 200, ready, "", true},
		{"bound status", "GET", uploadStatus, 200, bound, "", true},
		{"bound must not expire", "GET", uploadStatus, 200, fields + `"state":"bound",` + resource + `,` + expiry + `}`, "", false},
		{"bound needs resource", "GET", uploadStatus, 200, fields + `"state":"bound"}`, "", false},
		{"ready needs expiry", "GET", uploadStatus, 200, fields + `"state":"ready"}`, "", false},
		{"no storage address", "GET", uploadStatus, 200, fields + `"state":"ready",` + expiry + `,"url":"/private"}`, "", false},
		{"expired", "GET", uploadStatus, 409, conflict, "", true},
		{"abandoned", "DELETE", uploadStatus, 204, "", "", true},
		{"cannot abandon bound", "DELETE", uploadStatus, 409, conflict, "", true},
		{"concealed image", "GET", imagePath, 404, missing, "", true},
		{"no permission disclosure", "GET", imagePath, 404, `{"error":{"code":"forbidden"}}`, "", false},
		{"WebP read", "GET", imagePath, 200, w, "", true},
		{"PNG read", "GET", imagePath, 200, p, "", true},
		{"JPEG read", "GET", imagePath, 200, j, "", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			headers := http.Header{"Cache-Control": {"no-store"}}
			if tc.retry != "" {
				headers.Set("Retry-After", tc.retry)
			}
			if tc.path == imagePath && tc.status == 200 {
				headers.Set("Content-Type", http.DetectContentType([]byte(tc.body)))
				headers.Set("X-Content-Type-Options", "nosniff")
			} else if tc.body != "" {
				headers.Set("Content-Type", "application/json")
			}
			input := &openapi3filter.ResponseValidationInput{
				RequestValidationInput: mediaContractInput(t, routes, tc.method, tc.path, ""),
				Options:                &openapi3filter.Options{IncludeResponseStatus: true},
				Status:                 tc.status, Header: headers, Body: io.NopCloser(strings.NewReader(tc.body)),
			}
			if err := openapi3filter.ValidateResponse(t.Context(), input); (err == nil) != tc.valid {
				t.Fatalf("valid=%t, validation error: %v", tc.valid, err)
			}
		})
	}
}

func TestCoverBindingContract(t *testing.T) {
	routes := contractRoutes(t)
	const (
		projects   = "/api/v1/gallery/projects"
		activities = "/api/v1/admin/activities"
		edit       = activities + "/" + mediaResource
		project    = `"project":{"name":"Demo","author":"Member","category":"web","description":"Example","tags":[],"preview":{"source":"author","url":"https://example.org"},"releaseDate":"2026-12-24","version":"1"`
		submission = `{"requestId":"` + mediaResource + `",`
		thumbnail  = `"thumbnailImageId":"` + mediaImage + `",`
		legacy     = `,"thumbnail":"/vibe-thumbnails/demo.png"}}`
		draft      = `{"slug":"demo","title":"Demo","categories":["workshop"],"format":"offline","starts_at":"2026-12-24T05:00:00Z","ends_at":"2026-12-24T06:00:00Z","visibility":"public","eligibility":"active_member"`
		update     = draft + `,"version":1`
		set        = `,"cover_change":{"action":"set","image_id":"` + mediaImage + `"}}`
		remove     = `,"cover_change":{"action":"remove"}}`
	)
	for _, tc := range []struct {
		name, method, path, body string
		valid                    bool
	}{
		{"legacy replay shape", "POST", projects, submission + project + legacy, true},
		{"uploaded thumbnail", "POST", projects, submission + thumbnail + project + `}}`, true},
		{"two thumbnail sources", "POST", projects, submission + thumbnail + project + legacy, false},
		{"nested image id", "POST", projects, submission + project + `,"thumbnailImageId":"` + mediaImage + `"}}`, false},
		{"no new static cover", "POST", activities, draft + `,"cover_url":"/brand/demo.png"}`, false},
		{"empty legacy field", "POST", activities, draft + `,"cover_url":""}`, true},
		{"unchanged legacy shape", "PUT", edit, update + `,"cover_url":"/brand/demo.png"}`, true},
		{"create with cover", "POST", activities, draft + set, true},
		{"nothing to remove at creation", "POST", activities, draft + remove, false},
		{"keep", "PUT", edit, update + `}`, true},
		{"replace", "PUT", edit, update + `,"cover_url":null` + set, true},
		{"remove", "PUT", edit, update + `,"cover_url":""` + remove, true},
		{"mixed cover sources", "PUT", edit, update + `,"cover_url":"/brand/demo.png"` + set, false},
		{"null is not removal", "PUT", edit, update + `,"cover_change":null}`, false},
		{"set needs image", "PUT", edit, update + `,"cover_change":{"action":"set"}}`, false},
		{"remove cannot bind", "PUT", edit, update + `,"cover_change":{"action":"remove","image_id":"` + mediaImage + `"}}`, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			input := mediaContractInput(t, routes, tc.method, tc.path, tc.body)
			input.Request.Header.Set("Content-Type", "application/json")
			if err := openapi3filter.ValidateRequestBody(t.Context(), input, input.Route.Operation.RequestBody.Value); (err == nil) != tc.valid {
				t.Fatalf("valid=%t, validation error: %v", tc.valid, err)
			}
		})
	}
}
