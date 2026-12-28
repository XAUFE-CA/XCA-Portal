//go:build integration

package httpapi

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/account"
	az "github.com/XAUFE-CA/XCA-Portal/backend/internal/authorization"
)

func (f adminFixture) contentAdmin(t *testing.T) (*http.Cookie, string) {
	t.Helper()
	cookie, id := f.activeMember(t, "content-manager")
	if _, err := az.New(f.pool).Operate(t.Context(), az.Operation{
		Action: "grant", UserID: id, Role: az.ContentAdmin, Operator: "test", Reason: "gallery moderation",
	}); err != nil {
		t.Fatal(err)
	}
	return cookie, id
}

func TestGalleryLifecycle(t *testing.T) {
	ctx := t.Context()
	f := adminSetup(t)
	authorCookie, authorID := f.activeMember(t, "author")
	reviewerCookie, reviewerID := f.contentAdmin(t)
	author, guest, reviewer := authorCookie.Value, f.ordinary.Value, reviewerCookie.Value
	activity := f.activityAdmin(t).Value
	roles := az.New(f.pool)
	bundle := func(name string) (string, string) {
		t.Helper()
		cookie, id := f.activeMember(t, name+"-user")
		entries, err := roles.GrantBundle(ctx, az.Operation{
			Action: "grant-bundle", Bundle: name, UserID: id, Operator: "test", Reason: "gallery moderation",
		})
		if err != nil {
			t.Fatal(err)
		}
		for _, entry := range entries {
			if entry.Role == az.ContentAdmin {
				return cookie.Value, entry.ID
			}
		}
		t.Fatalf("missing content administrator in %s", name)
		return "", ""
	}
	operations, operationsRole := bundle("operations_admin")
	global, _ := bundle("full_admin")
	members := account.New(f.pool)
	setStatus := func(id, status string) {
		t.Helper()
		if err := members.SetMembershipStatus(ctx, id, status); err != nil {
			t.Fatal(err)
		}
	}
	const projects = "/api/v1/gallery/projects"
	const mine = "/api/v1/gallery/mine"
	const reviews = "/api/v1/gallery/reviews"
	const oldBody = `{"requestId":"cca16a13-f028-474d-b547-4743a569d8e7","project":{"name":"Campus","author":"Display","description":"Example","category":"web","tags":["Go"],"releaseDate":"2026-12-01","version":"1","thumbnail":"/vibe-thumbnails/demo.png","preview":{"source":"author","url":"https://example.test/"}}}`
	body := strings.Replace(oldBody, `"thumbnail":"/vibe-thumbnails/demo.png",`, "", 1)
	call := func(path, token, content string) *httptest.ResponseRecorder {
		method := http.MethodGet
		if content != "" {
			method = http.MethodPost
		}
		req := httptest.NewRequest(method, path, strings.NewReader(content))
		if token != "" {
			req.AddCookie(&http.Cookie{Name: "xca_session_dev", Value: token})
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Origin", adminOrigin)
		w := httptest.NewRecorder()
		f.h.ServeHTTP(w, req)
		return w
	}
	check := func(path, token, content string, status int, part string) string {
		t.Helper()
		w := call(path, token, content)
		if w.Code != status || !strings.Contains(w.Body.String(), part) || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s: expected %d with %q, got %d %s", path, status, part, w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	for _, tc := range []struct {
		origin string
		media  string
		status int
	}{
		{"", "application/json", 403},
		{"https://other.example.test", "application/json", 403},
		{adminOrigin, "text/plain", 415},
	} {
		req := httptest.NewRequest(http.MethodPost, projects, strings.NewReader(body))
		req.AddCookie(&http.Cookie{Name: "xca_session_dev", Value: author})
		req.Header.Set("Content-Type", tc.media)
		req.Header.Set("Origin", tc.origin)
		w := httptest.NewRecorder()
		f.h.ServeHTTP(w, req)
		if w.Code != tc.status {
			t.Fatalf("origin %q content type %q: got %d", tc.origin, tc.media, w.Code)
		}
	}
	check(projects, "", "", 200, "[]")
	check(mine, "", "", 401, "")
	check(mine+"?user=other", guest, "", 400, "")
	check(mine, author, body, 405, "")
	check(reviews+"?status=all", reviewer, "", 400, "")
	check(projects, "", body, 401, "")
	check(mine, guest, "", 200, `"member":false,"canReview":false`)
	check(projects, guest, body, 403, "")
	setStatus(f.ordinaryID, "pending")
	check(projects, guest, body, 403, "")
	check(mine, guest, "", 200, `"member":false,"canReview":false`)
	for _, token := range []string{author, activity, f.manager.Value} {
		check(mine, token, "", 200, `"member":true,"canReview":false`)
		check(reviews, token, "", 403, "")
	}
	for _, credit := range []string{"张明远", "Alex Chen", "_Alias", "Ａlias", "A\u200bB", "a@example.test"} {
		check(projects, author, strings.Replace(body, "Display", credit, 1), 400, "invalid_request")
	}
	check(projects, author, body+"{}", 400, "")
	check(projects, author, strings.Replace(body, "https://example.test/", "javascript:alert(1)", 1), 400, "")
	check(projects, author, oldBody, 400, "")
	check(projects, author, strings.Replace(oldBody, "demo.png", "../other.png", 1), 400, "")
	check(projects, author, strings.Replace(body, `"name":`, `"status":"approved","name":`, 1), 400, "")
	check(projects, author, strings.Repeat(" ", 8193), 413, "")
	first := check(projects, author, body, 200, "id")
	if first != check(projects, author, body, 200, "id") {
		t.Fatal("retry created a new project")
	}
	check(projects, author, strings.Replace(body, "Campus", "Edited", 1), 409, "")
	check(projects, "", "", 200, "[]")
	check(mine, author, "", 200, "pending")
	check(mine, guest, "", 200, `"projects":[]`)
	for _, token := range []string{reviewer, operations, global} {
		check(mine, token, "", 200, `"member":true,"canReview":true`)
		check(reviews, token, "", 200, "Campus")
	}
	decision := func(receipt, value, reason string) string {
		var result struct {
			ID string `json:"id"`
		}
		if err := json.Unmarshal([]byte(receipt), &result); err != nil {
			t.Fatal(err)
		}
		return fmt.Sprintf(`{"projectId":%q,"decision":%q,"reason":%q}`, result.ID, value, reason)
	}
	approve := decision(first, "approved", "")
	check(reviews, author, approve, 403, "")
	check(reviews, activity, approve, 403, "")
	check(reviews, f.manager.Value, approve, 403, "")
	check(reviews, reviewer, decision(first, "rejected", " "), 400, "")
	codes := make(chan int, 2)
	for _, token := range []string{reviewer, operations} {
		go func() { codes <- call(reviews, token, approve).Code }()
	}
	a, b := <-codes, <-codes
	if !((a == 204 && b == 409) || (a == 409 && b == 204)) {
		t.Fatalf("concurrent reviews: %d %d", a, b)
	}
	check(reviews, reviewer, "", 200, "[]")
	public := check(projects, "", "", 200, "Campus")
	if strings.Contains(public, "reviewer") || strings.Contains(public, "author_id") {
		t.Fatal("private data exposed")
	}
	if !strings.Contains(public, `"author":"Display"`) {
		t.Fatal("chosen handle missing from public project")
	}
	check(reviews, global, decision(first, "withdrawn", "retired"), 204, "")
	check(projects, "", "", 200, "[]")
	second := check(projects, author, strings.Replace(body, "cca16", "dda16", 1), 200, "id")
	check(reviews, operations, decision(second, "rejected", "broken link"), 204, "")
	check(mine, author, "", 200, "broken link")
	reviewerBody := strings.Replace(body, "Campus", "Reviewer project", 1)
	reviewerReceipt := check(projects, reviewer, reviewerBody, 200, "id")
	if reviewerReceipt != check(projects, reviewer, reviewerBody, 200, "id") {
		t.Fatal("reviewer retry created a new project")
	}
	check(mine, reviewer, "", 200, "pending")
	check(reviews, reviewer, "", 200, "Reviewer project")
	check(projects, "", "", 200, "[]")
	if _, err := roles.Operate(ctx, az.Operation{
		Action: "revoke", AssignmentID: operationsRole, Operator: "test", Reason: "end moderation",
	}); err != nil {
		t.Fatal(err)
	}
	reviewPending := decision(reviewerReceipt, "approved", "")
	check(mine, operations, "", 200, `"member":true,"canReview":false`)
	check(reviews, operations, "", 403, "")
	check(reviews, operations, reviewPending, 403, "")
	check(projects, operations, body, 200, "id")
	setStatus(reviewerID, "suspended")
	check(mine, reviewer, "", 200, `"member":false,"canReview":false`)
	check(reviews, reviewer, "", 403, "")
	check(reviews, reviewer, reviewPending, 403, "")
	check(projects, reviewer, reviewerBody, 403, "")
	setStatus(reviewerID, "active")
	check(mine, reviewer, "", 200, `"member":true,"canReview":false`)
	check(reviews, reviewer, reviewPending, 403, "")
	check(reviews, global, reviewPending, 204, "")
	check(projects, "", "", 200, "Reviewer project")
	legacy := strings.Replace(oldBody, "cca16", "bba16", 1)
	var oldID string
	if err := f.pool.QueryRow(ctx, `INSERT INTO gallery.projects(author_id, request_id, content, status)
		VALUES ($1, ($2::jsonb->>'requestId')::uuid, $2::jsonb->'project','withdrawn') RETURNING id`, authorID, legacy).Scan(&oldID); err != nil {
		t.Fatal(err)
	}
	check(projects, author, legacy, 200, oldID)
	check(projects, author, strings.Replace(legacy, "demo.png", "other.png", 1), 409, "")
	check(mine, author, "", 200, "/vibe-thumbnails/demo.png")
	setStatus(authorID, "left")
	check(mine, author, "", 200, "retired")
	check(projects, author, body, 403, "")
	if _, err := f.pool.Exec(ctx, "UPDATE users SET status='disabled' WHERE id=$1", authorID); err != nil {
		t.Fatal(err)
	}
	check(mine, author, "", 401, "")
}
