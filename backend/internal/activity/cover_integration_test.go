//go:build integration

package activity_test

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/activity"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/authorization"
)

func (f *fixture) coverActor(t *testing.T, userID string) context.Context {
	t.Helper()
	ctx, err := authorization.WithExpectedSubject(f.ctx, userID)
	if err != nil {
		t.Fatal(err)
	}
	return ctx
}

func (f *fixture) readyCover(t *testing.T, owner, purpose, target string) *activity.CoverChange {
	t.Helper()
	change := &activity.CoverChange{Action: "set"}
	err := f.pool.QueryRow(f.ctx, `INSERT INTO media.images (
		owner_id, upload_id, purpose, target_activity_id, input_digest, input_bytes, object_key, state,
		content_type, width, height, bytes, expires_at
	) VALUES ($1, gen_random_uuid(), $2, NULLIF($3, '')::uuid, decode(repeat('ab', 32), 'hex'),
		1024, gen_random_uuid()::text, 'ready', 'image/png', 160, 90, 512, now() + interval '1 hour')
	RETURNING id::text`, owner, purpose, target).Scan(&change.ImageID)
	if err != nil {
		t.Fatal(err)
	}
	return change
}

func (f *fixture) checkImageState(t *testing.T, id, want string) {
	t.Helper()
	var state string
	var queued bool
	err := f.pool.QueryRow(f.ctx, `SELECT state, EXISTS (SELECT FROM media.deletions d WHERE d.object_key=i.object_key)
		FROM media.images i WHERE id=$1`, id).Scan(&state, &queued)
	if err != nil || state != want || queued != (want == "deleting") {
		t.Fatalf("image %s: state=%s queued=%t want=%s err=%v", id, state, queued, want, err)
	}
}

func requireCover(t *testing.T, row activity.ActivitySummary, id string) {
	t.Helper()
	im := row.CoverImage
	if row.CoverURL != nil || im == nil || im.ImageID != id || im.URL != "/api/v1/media/images/"+id ||
		im.Width != 160 || im.Height != 90 || im.ContentType != "image/png" {
		t.Fatalf("activity %s: expected private cover %s, got image=%+v legacy=%v", row.ID, id, im, row.CoverURL)
	}
}

func TestActivityCoverEditsAreAtomic(t *testing.T) {
	f := setupFixture(t)
	adminID, admin := f.createUser(t, "cover-admin", true, authorization.ActivityAdmin)
	orgID, org := f.createUser(t, "cover-organizer", true, "")
	adminCtx, orgCtx := f.coverActor(t, adminID), f.coverActor(t, orgID)
	in := sampleDraft("cover-edits", nil, false)
	first := f.readyCover(t, adminID, "activity-cover", "")
	in.CoverChange = first
	if _, err := f.service.Create(f.ctx, admin, in); !errors.Is(err, activity.ErrInvalid) {
		t.Fatalf("missing expected user: %v", err)
	}
	if _, err := f.service.Create(orgCtx, admin, in); !errors.Is(err, activity.ErrUnauthenticated) {
		t.Fatalf("wrong expected user: %v", err)
	}
	draft, err := f.service.Create(adminCtx, admin, in)
	if err != nil {
		t.Fatal(err)
	}
	requireCover(t, draft.ActivitySummary, first.ImageID)
	managed, err := f.service.ListAdmin(f.ctx, admin, activity.AdminFilter{})
	if err != nil || len(managed) != 1 {
		t.Fatalf("admin list: %v, %v", managed, err)
	}
	requireCover(t, managed[0], first.ImageID)
	published, err := f.service.Publish(f.ctx, admin, draft.ID, draft.Version)
	if err != nil {
		t.Fatal(err)
	}
	listed, err := f.service.ListPublic(f.ctx, "", activity.PublicFilter{})
	if err != nil || len(listed) != 1 {
		t.Fatalf("public list: %v, %v", listed, err)
	}
	requireCover(t, listed[0], first.ImageID)

	in.CoverChange = nil
	in.Title = "Edited basic information"
	basic, err := f.service.Update(f.ctx, admin, draft.ID, published.Version, in)
	if err != nil || basic.Title != in.Title {
		t.Fatalf("basic update: %v", err)
	}
	requireCover(t, basic.ActivitySummary, first.ImageID)
	in.CoverURL = new(string)
	in.Agenda = []activity.AgendaItem{{Time: "15:00", Title: "Questions"}}
	edited, err := f.service.Update(f.ctx, admin, draft.ID, basic.Version, in)
	if err != nil || len(edited.Agenda) != 1 || edited.Agenda[0] != in.Agenda[0] {
		t.Fatalf("agenda update: %v, %v", edited.Agenda, err)
	}
	requireCover(t, edited.ActivitySummary, first.ImageID)
	staleURL := "/brand/old.png"
	in.CoverURL = &staleURL
	if _, err := f.service.Update(f.ctx, admin, draft.ID, edited.Version, in); !errors.Is(err, activity.ErrInvalid) {
		t.Fatalf("implicit cover replacement: %v", err)
	}

	proof := f.otpProof(t, admin, activity.StepUpIntent{
		Purpose: "activity_organizer", Action: "add", ActivityID: draft.ID, UserID: orgID, Reason: "Host workshop",
	})
	if _, err := f.service.AddOrganizer(f.ctx, admin, draft.ID, orgID, "Host workshop", proof); err != nil {
		t.Fatal(err)
	}
	second := f.readyCover(t, orgID, "activity-cover", draft.ID)
	in.CoverURL, in.CoverChange = nil, second
	if _, err := f.service.Update(orgCtx, org, draft.ID, basic.Version, in); !errors.Is(err, activity.ErrVersionConflict) {
		t.Fatalf("stale cover update: %v", err)
	}
	// Abort after replacement to exercise rollback of both images, cleanup, version and audit.
	// 换图后中止事务，验证新旧图片、清理任务、版本和审计一起回滚。
	abort := errors.New("abort activity edit")
	err = f.authz.RunActivityWrite(orgCtx, org, authorization.ActivityWriteSpec{
		Permission: authorization.ActivityManage, ActivityID: draft.ID, AllowOrganizer: true,
	}, func(tx authorization.ActivityAdminWriteTx) error {
		if _, err := tx.UpdateActivity(draft.ID, edited.Version, in); err != nil {
			return err
		}
		return abort
	})
	if !errors.Is(err, abort) {
		t.Fatalf("aborted replacement: %v", err)
	}
	f.checkImageState(t, first.ImageID, "bound")
	f.checkImageState(t, second.ImageID, "ready")
	before, err := f.service.GetPublicBySlug(f.ctx, "", draft.Slug)
	if err != nil || before.Version != edited.Version {
		t.Fatalf("version after rollback: %d, %v", before.Version, err)
	}
	requireCover(t, before.ActivitySummary, first.ImageID)
	replaced, err := f.service.Update(orgCtx, org, draft.ID, edited.Version, in)
	if err != nil || replaced.Version != edited.Version+1 {
		t.Fatalf("replace: %v, version %d", err, replaced.Version)
	}
	requireCover(t, replaced.ActivitySummary, second.ImageID)
	f.checkImageState(t, first.ImageID, "deleting")
	if _, err := f.service.Update(orgCtx, org, draft.ID, replaced.Version, in); !errors.Is(err, activity.ErrConflict) {
		t.Fatalf("reusing bound image: %v", err)
	}
	in.CoverChange = &activity.CoverChange{Action: "remove"}
	if _, err := f.service.Update(f.ctx, admin, draft.ID, replaced.Version, in); !errors.Is(err, activity.ErrInvalid) {
		t.Fatalf("remove without expected user: %v", err)
	}
	removed, err := f.service.Update(adminCtx, admin, draft.ID, replaced.Version, in)
	if err != nil || removed.CoverURL != nil || removed.CoverImage != nil || removed.Version != replaced.Version+1 {
		t.Fatalf("remove: %+v, %v", removed.ActivitySummary, err)
	}
	f.checkImageState(t, second.ImageID, "deleting")
	page, err := f.service.ListAudit(f.ctx, admin, activity.AuditFilter{ActivityID: draft.ID, Operation: "activity.updated"})
	if err != nil || len(page.Events) != 4 {
		t.Fatalf("audit should only contain two text and two cover changes: %+v, %v", page.Events, err)
	}
	for i, actor := range []string{adminID, orgID} {
		event := page.Events[i]
		v := removed.Version - int64(i)
		if event.ActorID == nil || *event.ActorID != actor || event.BeforeState == nil || *event.BeforeState != fmt.Sprintf("v%d", v-1) || event.AfterState != fmt.Sprintf("v%d", v) {
			t.Fatalf("cover edit actor/version: %+v", event)
		}
	}
}

func TestActivityCoverOwnershipPurposeAndTarget(t *testing.T) {
	f := setupFixture(t)
	adminID, admin := f.createUser(t, "cover-scope", true, authorization.ActivityAdmin)
	otherID, _ := f.createUser(t, "other-admin", true, authorization.ActivityAdmin)
	ctx := f.coverActor(t, adminID)
	in := sampleDraft("cover-target", nil, false)
	a, err := f.service.Create(f.ctx, admin, in)
	if err != nil {
		t.Fatal(err)
	}
	b, err := f.service.Create(f.ctx, admin, sampleDraft("other-target", nil, false))
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ owner, purpose, target string }{
		{adminID, "gallery-thumbnail", ""},
		{otherID, "activity-cover", ""},
		{adminID, "activity-cover", b.ID},
	} {
		change := f.readyCover(t, tc.owner, tc.purpose, tc.target)
		create := sampleDraft("forbidden-cover", nil, false)
		create.CoverChange = change
		if _, err := f.service.Create(ctx, admin, create); !errors.Is(err, activity.ErrConflict) {
			t.Fatalf("create with %+v: %v", tc, err)
		}
		in.CoverChange = change
		if _, err := f.service.Update(ctx, admin, a.ID, a.Version, in); !errors.Is(err, activity.ErrConflict) {
			t.Fatalf("edit with %+v: %v", tc, err)
		}
		f.checkImageState(t, change.ImageID, "ready")
	}
	for _, change := range []*activity.CoverChange{
		f.readyCover(t, adminID, "activity-cover", ""), f.readyCover(t, otherID, "activity-cover", a.ID),
	} {
		in.CoverChange = change
		if _, err := f.service.Update(ctx, admin, a.ID, a.Version, in); !errors.Is(err, activity.ErrConflict) {
			t.Fatalf("edit with wrong owner or no target: %v", err)
		}
		f.checkImageState(t, change.ImageID, "ready")
	}
	in.CoverChange = f.readyCover(t, adminID, "activity-cover", a.ID)
	published, err := f.service.Publish(f.ctx, admin, a.ID, a.Version)
	if err != nil {
		t.Fatal(err)
	}
	completed, err := f.service.Complete(f.ctx, admin, a.ID, published.Version)
	if err != nil {
		t.Fatal(err)
	}
	proof := f.otpProof(t, admin, activity.StepUpIntent{Purpose: "activity_archive", ActivityID: a.ID, Version: completed.Version, Reason: "Archive workshop"})
	archived, err := f.service.Archive(f.ctx, admin, a.ID, completed.Version, "Archive workshop", proof)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.service.Update(ctx, admin, a.ID, archived.Version, in); !errors.Is(err, activity.ErrConflict) {
		t.Fatalf("archived cover edit: %v", err)
	}
	f.checkImageState(t, in.CoverChange.ImageID, "ready")
}

func TestActivityLegacyCoverURL(t *testing.T) {
	f := setupFixture(t)
	adminID, admin := f.createUser(t, "cover-legacy", true, authorization.ActivityAdmin)
	in := sampleDraft("legacy-cover", nil, false)
	legacy, changed, local := "https://cdn.example.org/old.jpg", "https://cdn.example.org/new.jpg", "/brand/cover.jpg"
	in.CoverURL = &legacy
	if _, err := f.service.Create(f.ctx, admin, in); !errors.Is(err, activity.ErrInvalid) {
		t.Fatalf("new external cover: %v", err)
	}
	in.CoverURL = &local
	if _, err := f.service.Create(f.ctx, admin, in); !errors.Is(err, activity.ErrInvalid) {
		t.Fatalf("new static cover: %v", err)
	}
	in.CoverURL = nil
	draft, err := f.service.Create(f.ctx, admin, in)
	if err != nil {
		t.Fatal(err)
	}
	in.CoverURL = &local
	if _, err := f.service.Update(f.ctx, admin, draft.ID, draft.Version, in); !errors.Is(err, activity.ErrInvalid) {
		t.Fatalf("added static cover: %v", err)
	}
	var version int64
	if err := f.pool.QueryRow(f.ctx, `UPDATE activities SET cover_url=$2 WHERE id=$1 RETURNING version`, draft.ID, local).Scan(&version); err != nil {
		t.Fatal(err)
	}
	if updated, err := f.service.Update(f.ctx, admin, draft.ID, version, in); err != nil || updated.CoverURL == nil || *updated.CoverURL != local {
		t.Fatalf("static round trip: %v", err)
	}
	if err := f.pool.QueryRow(f.ctx, `UPDATE activities SET cover_url=$2 WHERE id=$1 RETURNING version`, draft.ID, legacy).Scan(&version); err != nil {
		t.Fatal(err)
	}
	in.CoverURL = &changed
	if _, err := f.service.Update(f.ctx, admin, draft.ID, version, in); !errors.Is(err, activity.ErrInvalid) {
		t.Fatalf("changed external cover: %v", err)
	}
	for _, value := range []*string{&legacy, nil, new(string)} {
		in.CoverURL = value
		updated, err := f.service.Update(f.ctx, admin, draft.ID, version, in)
		if err != nil || updated.CoverURL == nil || *updated.CoverURL != legacy || updated.CoverImage != nil {
			t.Fatalf("legacy cover lost: %+v, %v", updated.ActivitySummary, err)
		}
		version = updated.Version
	}
	in.CoverChange = f.readyCover(t, adminID, "activity-cover", draft.ID)
	bound, err := f.service.Update(f.coverActor(t, adminID), admin, draft.ID, version, in)
	if err != nil {
		t.Fatal(err)
	}
	requireCover(t, bound.ActivitySummary, in.CoverChange.ImageID)
}
