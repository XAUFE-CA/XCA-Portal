//go:build integration

package httpapi

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	az "github.com/XAUFE-CA/XCA-Portal/backend/internal/authorization"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/httpapi/rbachttp"
)

func (f adminFixture) galleryAudit(t *testing.T, cookie *http.Cookie, subject, query string) az.GalleryAuditPage {
	t.Helper()
	path := rbachttp.GalleryAuditPath
	if query != "" {
		path += "?" + query
	}
	body := f.request(t, cookie, subject, "GET", path, "", "", 200)
	var page az.GalleryAuditPage
	if err := json.Unmarshal([]byte(body), &page); err != nil || page.Events == nil {
		t.Fatalf("invalid gallery audit page: %v", err)
	}
	for _, private := range []string{"thumbnail", "preview", "description", "private title", "@example.invalid", "author_withdrawn:", "author_cancelled"} {
		if strings.Contains(body, private) {
			t.Fatalf("gallery audit exposed %q", private)
		}
	}
	return page
}

func TestGalleryAuditReadOnlyAndRevocation(t *testing.T) {
	f := adminSetup(t)
	content, reader := f.contentAdmin(t)
	const path = rbachttp.GalleryAuditPath
	f.request(t, nil, "", "GET", path, "", "", 401)
	f.request(t, content, "", "GET", path, "", "", 400)
	f.request(t, content, f.accessID, "GET", path, "", "", 401)
	f.request(t, content, reader, "GET", path, `{}`, "", 400)
	f.request(t, content, reader, "GET", path, "", "https://other.example.invalid", 403)
	f.request(t, content, reader, "GET", rbachttp.AuditPath, "", "", 403)
	f.request(t, f.manager, f.managerID, "GET", path, "", "", 403)
	f.request(t, f.ordinary, f.ordinaryID, "GET", path, "", "", 403)
	for _, method := range []string{"POST", "PATCH", "DELETE"} {
		f.request(t, f.access, f.accessID, method, path, `{}`, adminOrigin, 405)
	}
	if page := f.galleryAudit(t, content, reader, ""); len(page.Events) != 0 || page.NextCursor != nil {
		t.Fatal("member or role history crossed into content audit")
	}
	ctx := t.Context()
	roles := az.New(f.pool)
	entries, err := roles.GrantBundle(ctx, az.Operation{Action: "grant-bundle", Bundle: "operations_admin",
		UserID: f.managerID, Operator: "tester", Reason: "combined duties"})
	if err != nil {
		t.Fatal(err)
	}
	f.galleryAudit(t, f.manager, f.managerID, "")
	for _, entry := range entries {
		if entry.Role == az.ContentAdmin {
			if _, err := roles.Operate(ctx, az.Operation{Action: "revoke", AssignmentID: entry.ID,
				Operator: "tester", Reason: "end content duties"}); err != nil {
				t.Fatal(err)
			}
		}
	}
	f.request(t, f.manager, f.managerID, "GET", path, "", "", 403)
}

func TestGalleryAuditFiltersAndTiedTimestamps(t *testing.T) {
	f := adminSetup(t)
	content, reader := f.contentAdmin(t)
	ctx := t.Context()
	const root = "00000000-0000-4000-8000-000000000010"
	const revision = "00000000-0000-4000-8000-000000000020"
	const stamp = "2026-02-01T00:00:00.123456Z"
	_, err := f.pool.Exec(ctx, `WITH projects AS (
		INSERT INTO gallery.projects(id,author_id,request_id,status,content,root_id,revision_of)
		SELECT id,$1,gen_random_uuid(),'rejected','{"name":"private title"}',parent,parent
		FROM (VALUES ($2::uuid,NULL::uuid),($3::uuid,$2::uuid)) v(id,parent)
		RETURNING id,author_id
	), reviews AS (
		INSERT INTO gallery.reviews(project_id,reviewer_id,decision,reason,reviewed_at,event_id)
		SELECT id,$4,'rejected',CASE WHEN id=$2 THEN 'private@example.invalid' ELSE 'revise title' END,
			$5::timestamptz,id FROM projects
	)
	INSERT INTO gallery.author_actions(project_id,author_id,action,acted_at,event_id)
	SELECT id,author_id,'trash',$5,'00000000-0000-4000-8000-000000000030' FROM projects WHERE id=$3`,
		f.ordinaryID, root, revision, reader, stamp)
	if err != nil {
		t.Fatal(err)
	}
	get := func(query string, count int) az.GalleryAuditPage {
		t.Helper()
		page := f.galleryAudit(t, content, reader, query)
		if len(page.Events) != count {
			t.Fatalf("filter %q returned %d events, want %d", query, len(page.Events), count)
		}
		return page
	}
	first := get("project_id="+root+"&limit=2", 2)
	if first.NextCursor == nil || first.Events[0].Operation != "trash" || first.Events[1].ID != revision || first.Events[1].RootID != root {
		t.Fatal("root filter did not order actions and reviews across versions")
	}
	last := get("project_id="+root+"&limit=2&cursor="+*first.NextCursor, 1)
	if last.NextCursor != nil || last.Events[0].ID != root || last.Events[0].Reason != nil {
		t.Fatal("tied event lost, repeated or exposed a sensitive reason")
	}
	page := get("project_id="+revision+"&actor_id="+reader+"&operation=rejected&from="+stamp+"&to="+stamp, 1)
	e := page.Events[0]
	if e.ProjectID != revision || e.ActorID == nil || *e.ActorID != reader || e.Reason == nil || *e.Reason != "revise title" {
		t.Fatal("combined filter lost review attribution")
	}
	get("actor_id="+f.ordinaryID+"&operation=rejected", 0)
	get("operation=trash", 1)
	get("from=2026-02-01T00:00:00.123456001Z", 0)
	get("to=2026-02-01T00:00:00.123455999Z", 0)
	get("from=2026-01-01T00:00:00Z&to=2026-04-01T00:00:00Z", 3)
}

func TestGalleryAuditRejectsInvalidFiltersAndForgedMarkers(t *testing.T) {
	f := adminSetup(t)
	content, reader := f.contentAdmin(t)
	for _, query := range []string{
		"unknown=value", "project_id=invalid", "actor_id=", "actor_id=not-an-id", "operation=role.granted",
		"operation=trash&operation=restore", "cursor=bad", "limit=0", "limit=51", "from=yesterday",
		"from=2026-02-02T00:00:00Z&to=2026-02-01T00:00:00Z", "from=2026-01-01T00:00:00Z&to=2026-04-01T00:00:00.000001Z",
	} {
		f.request(t, content, reader, "GET", rbachttp.GalleryAuditPath+"?"+query, "", "", 400)
	}
	for _, input := range []string{`"decision":"withdrawn","reason":"superseded"`, `"decision":"rejected","reason":"publication_withdrawn"`} {
		f.request(t, content, reader, "POST", reviewsPath, `{"projectId":"`+reader+`",`+input+`}`, adminOrigin, 400)
	}
}
