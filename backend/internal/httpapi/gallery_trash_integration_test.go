//go:build integration

package httpapi

import (
	"encoding/json"
	"fmt"
	"maps"
	"testing"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/authorization"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/gallery"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/media"
)

func TestGalleryTrash(t *testing.T) {
	f := mediaSetup(t)
	reviewer, reviewerID := f.contentAdmin(t)
	ctx := t.Context()
	image := receiptID(t, f.check(t, f.author, f.user, "PUT", covers+firstUpload, samplePNG(t, 22), 201))
	var input gallery.Submission
	if err := json.Unmarshal(submission(image), &input); err != nil {
		t.Fatal(err)
	}
	submit := func(n int, base string, want int) string {
		t.Helper()
		input.RequestID = fmt.Sprintf("fa5615f0-8b62-408e-b903-%012d", n)
		input.RevisionOf = base
		data, err := json.Marshal(input)
		if err != nil {
			t.Fatal(err)
		}
		var row struct{ ID string }
		reply := f.check(t, f.author, f.user, "POST", projectsPath, data, want)
		if want == 200 && (json.Unmarshal(reply, &row) != nil || row.ID == "") {
			t.Fatal("missing receipt")
		}
		return row.ID
	}
	body := func(id, action string) []byte {
		return fmt.Appendf(nil, `{"projectId":%q,"decision":%q}`, id, action)
	}
	author := func(id, action string, want int) {
		t.Helper()
		f.check(t, f.author, f.user, "POST", reviewsPath, body(id, action), want)
	}
	approve := func(id string) {
		t.Helper()
		f.check(t, reviewer, reviewerID, "POST", reviewsPath, body(id, "approved"), 204)
	}
	mine := func() authorization.GalleryMine {
		t.Helper()
		var rows authorization.GalleryMine
		if err := json.Unmarshal(f.check(t, f.author, "", "GET", "/api/v1/gallery/mine", nil, 200), &rows); err != nil {
			t.Fatal(err)
		}
		return rows
	}
	root := submit(1, "", 200)
	input.ThumbnailImageID = ""
	author(root, "trash", 409)
	approve(root)
	author(root, "trash", 409)
	cancelled := submit(2, root, 200)
	author(cancelled, "cancel_submission", 204)
	author(cancelled, "trash", 204)
	f.check(t, nil, "", "GET", images+image, nil, 200)
	var shared bool
	if err := f.pool.QueryRow(ctx, `SELECT expires_at IS NULL FROM media.images WHERE id=$1`, image).Scan(&shared); err != nil || !shared {
		t.Fatalf("shared cover expiry changed: %v", err)
	}
	author(cancelled, "restore", 204)
	current := submit(3, root, 200)
	approve(current)
	author(root, "trash", 409)
	author(current, "author_withdrawn", 204)
	pending := submit(4, current, 200)
	author(current, "trash", 409)
	author(pending, "cancel_submission", 204)
	f.check(t, f.manager, f.managerID, "POST", reviewsPath, body(current, "trash"), 409)
	author(current, "trash", 204)
	author(current, "trash", 409)
	submit(5, current, 409)
	rows := mine()
	if len(rows.Trash) != 1 || rows.Trash[0].ID != current || rows.Trash[0].PurgeAt == nil || time.Until(*rows.Trash[0].PurgeAt) < 29*24*time.Hour || len(rows.Projects) != 3 || !rows.Projects[2].Replaced {
		t.Fatalf("trash: %+v", rows)
	}
	author(current, "restore", 204)
	f.check(t, nil, "", "GET", images+image, nil, 404)
	f.check(t, f.author, "", "GET", images+image, nil, 200)
	if rows := mine(); len(rows.Trash) != 0 || len(rows.Projects) != 4 || !rows.Projects[1].AuthorWithdrawn {
		t.Fatalf("restored: %+v", rows)
	}
	author(current, "trash", 204)
	if _, err := f.pool.Exec(ctx, `UPDATE gallery.projects SET purge_at=now()-interval '1 second' WHERE id=$1`, current); err != nil {
		t.Fatal(err)
	}
	author(current, "restore", 409)
	f.check(t, f.author, f.user, "POST", reviewsPath, purgeBody(current, input.Project.Name), 409)
	if _, err := f.pool.Exec(ctx, `UPDATE media.images SET expires_at=now()-interval '1 second' WHERE id=$1`, image); err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(ctx, `SELECT gallery.purge_trash()`); err != nil {
		t.Fatal(err)
	}
	if err := media.Volume(f.cfg.Media.Root).Cleanup(ctx, f.pool); err != nil {
		t.Fatal(err)
	}
	var cleared, actions int
	var deleted bool
	err := f.pool.QueryRow(ctx, `SELECT (SELECT count(*) FROM gallery.projects WHERE id IN ($1,$2) AND purged_at IS NOT NULL AND content='{}'),
		(SELECT count(*) FROM gallery.author_actions WHERE project_id=$1), (SELECT state='deleted' FROM media.images WHERE id=$3)`, current, root, image).Scan(&cleared, &actions, &deleted)
	if err != nil || cleared != 2 || actions != 4 || !deleted {
		t.Fatalf("purged=%d actions=%d deleted=%t: %v", cleared, actions, deleted, err)
	}
	audit := f.galleryAudit(t, reviewer, reviewerID, "project_id="+root)
	counts := make(map[string]int)
	for _, e := range audit.Events {
		counts[e.Operation]++
		if e.RootID != root || e.Reason != nil {
			t.Fatalf("unexpected project family or internal reason for %s", e.Operation)
		}
		if e.Operation == "auto_purge" && (e.ProjectID != current || e.ActorID != nil) {
			t.Fatal("expiry attributed to the author or a replaced version")
		}
	}
	if !maps.Equal(counts, map[string]int{"approved": 2, "superseded": 1, "cancel_submission": 2,
		"author_withdrawn": 1, "trash": 3, "restore": 2, "auto_purge": 1}) {
		t.Fatalf("missing or duplicated operations: %v", counts)
	}
	author(current, "restore", 409)
	admin := submit(6, "", 200)
	approve(admin)
	f.check(t, reviewer, reviewerID, "POST", reviewsPath, fmt.Appendf(nil, `{"projectId":%q,"decision":"withdrawn","reason":"moderation"}`, admin), 204)
	author(admin, "trash", 409)
}

func purgeBody(id, name string) []byte {
	return fmt.Appendf(nil, `{"projectId":%q,"decision":"purge","confirmationName":%q}`, id, name)
}

func TestGalleryPermanentDeletion(t *testing.T) {
	f := mediaSetup(t)
	reviewer, reviewerID := f.contentAdmin(t)
	ctx := t.Context()
	image := receiptID(t, f.check(t, f.author, f.user, "PUT", covers+firstUpload, samplePNG(t, 42), 201))
	const title = "我的 Portal"
	submit := func(n int, base string) string {
		t.Helper()
		var in gallery.Submission
		if err := json.Unmarshal(submission(image), &in); err != nil {
			t.Fatal(err)
		}
		in.Project.Name = title
		in.RequestID = fmt.Sprintf("fa5615f0-8b62-408e-b903-%012d", n)
		if base != "" {
			in.RevisionOf, in.ThumbnailImageID = base, ""
		}
		raw, err := json.Marshal(in)
		if err != nil {
			t.Fatal(err)
		}
		var reply struct{ ID string }
		if err := json.Unmarshal(f.check(t, f.author, f.user, "POST", projectsPath, raw, 200), &reply); err != nil || reply.ID == "" {
			t.Fatalf("missing project ID: %v", err)
		}
		return reply.ID
	}
	post := func(data []byte, want int) {
		t.Helper()
		f.check(t, f.author, f.user, "POST", reviewsPath, data, want)
	}
	action := func(id, decision string, want int) {
		t.Helper()
		data := fmt.Appendf(nil, `{"projectId":%q,"decision":%q}`, id, decision)
		if decision == "approved" {
			f.check(t, reviewer, reviewerID, "POST", reviewsPath, data, want)
			return
		}
		post(data, want)
	}
	root := submit(1, "")
	post(purgeBody(root, title), 409)
	action(root, "approved", 204)
	post(purgeBody(root, title), 409)
	rejected := submit(2, root)
	action(rejected, "cancel_submission", 204)
	action(rejected, "trash", 204)
	post(purgeBody(rejected, title), 204)
	f.check(t, nil, "", "GET", images+image, nil, 200)

	current := submit(3, root)
	action(current, "approved", 204)
	action(current, "author_withdrawn", 204)
	action(current, "trash", 204)
	purge := purgeBody(current, title)
	f.check(t, f.author, "", "POST", reviewsPath, purge, 400)
	f.check(t, f.author, f.managerID, "POST", reviewsPath, purge, 401)
	f.check(t, f.manager, f.managerID, "POST", reviewsPath, purge, 409)
	action(current, "purge", 400)
	post(purgeBody(current, ""), 400)
	post(purgeBody(current, title+" "), 409)
	post(purgeBody(current, "我的 portal"), 409)
	post(fmt.Appendf(nil, `[%s,%s]`, purge, purge), 400)
	post(fmt.Appendf(nil, `{"projectId":%q,"projectId":%q,"decision":"purge","confirmationName":%q}`, root, current, title), 400)
	action(current, "restore", 204)
	post(purge, 409)
	action(current, "trash", 204)
	f.check(t, f.author, "", "GET", images+image, nil, 200)
	post(purge, 204)
	f.check(t, f.author, "", "GET", images+image, nil, 404)
	action(current, "restore", 409)
	post(purge, 409)

	var rows authorization.GalleryMine
	if err := json.Unmarshal(f.check(t, f.author, "", "GET", "/api/v1/gallery/mine", nil, 200), &rows); err != nil || len(rows.Trash)+len(rows.Projects) != 0 {
		t.Fatalf("purged records still listed: %+v %v", rows, err)
	}
	var cleared, actions, reviews int
	var queued bool
	err := f.pool.QueryRow(ctx, `SELECT
		(SELECT count(*) FROM gallery.projects WHERE author_id=$1 AND content='{}' AND purged_at IS NOT NULL AND purge_at IS NULL),
		(SELECT count(*) FROM gallery.author_actions WHERE author_id=$1 AND action='purge'),
		(SELECT count(*) FROM gallery.reviews WHERE project_id=$2),
		EXISTS(SELECT FROM media.images JOIN media.deletions USING(object_key) WHERE id=$3 AND state='deleting')`,
		f.user, current, image).Scan(&cleared, &actions, &reviews, &queued)
	if err != nil || cleared != 3 || actions != 2 || reviews != 2 || !queued {
		t.Fatalf("content=%d actions=%d reviews=%d queued=%t: %v", cleared, actions, reviews, queued, err)
	}
	page := f.galleryAudit(t, reviewer, reviewerID, "project_id="+root+"&operation=purge&actor_id="+f.user)
	if len(page.Events) != 2 || page.Events[0].ProjectID == page.Events[1].ProjectID {
		t.Fatal("author purges were lost or attributed to the wrong actor")
	}
}
