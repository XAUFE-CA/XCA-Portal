//go:build integration

package httpapi

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/passkey"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/config"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/gallery"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/httpapi/galleryhttp"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/testpasskey"
)

func galleryTarget(id string) string {
	return fmt.Sprintf(`{"projectId":%q,"reason":"  rights complaint  ","confirmationName":"Portal"}`, id)
}

func purgeRequest(target, proof string) string {
	return fmt.Sprintf(`{"target":%s,"step_up_id":%q}`, target, proof)
}

func TestGalleryAdminPurgePasskey(t *testing.T) {
	f := mediaSetup(t)
	f.access, f.accessID = f.contentAdmin(t)
	f.cfg.Passkeys = config.PasskeyConfig{Enabled: true, RPID: "localhost", RPName: "Gallery test", RecentOTP: time.Minute}
	var err error
	f.h, err = NewAuthHandler(f.pool, nil, f.cfg)
	if err != nil {
		t.Fatal(err)
	}
	post := func(path, body string, status int) string {
		t.Helper()
		return f.request(t, f.access, f.accessID, "POST", path, body, adminOrigin, status)
	}
	list := func() string {
		t.Helper()
		return f.request(t, f.access, f.accessID, "GET", galleryhttp.Purge, "", "", 200)
	}
	f.request(t, f.access, "", "GET", galleryhttp.Purge, "", "", 400)
	f.request(t, f.access, f.managerID, "GET", galleryhttp.Purge, "", "", 401)
	f.request(t, f.manager, f.managerID, "GET", galleryhttp.Purge, "", "", 403)
	f.request(t, f.author, f.user, "GET", galleryhttp.Purge, "", "", 403)
	if !strings.Contains(f.request(t, f.access, f.accessID, "GET", galleryhttp.Mine, "", "", 200), `"canPurge":true`) ||
		strings.Contains(f.request(t, f.manager, f.managerID, "GET", galleryhttp.Mine, "", "", 200), `"canPurge":true`) {
		t.Fatal("purge capability does not distinguish content and membership administrators")
	}
	image := receiptID(t, f.check(t, f.author, f.user, "PUT", covers+firstUpload, samplePNG(t, 42), 201))
	submit := func(n int, base, cover string) string {
		t.Helper()
		var input gallery.Submission
		if err := json.Unmarshal(submission(cover), &input); err != nil {
			t.Fatal(err)
		}
		input.RevisionOf = base
		input.Project.Version = fmt.Sprint(n)
		input.RequestID = fmt.Sprintf("fa5615f0-8b62-408e-b903-%012d", n)
		raw, err := json.Marshal(input)
		if err != nil {
			t.Fatal(err)
		}
		var reply struct{ ID string }
		if err := json.Unmarshal(f.check(t, f.author, f.user, "POST", projectsPath, raw, 200), &reply); err != nil || reply.ID == "" {
			t.Fatalf("invalid submission result: %v", err)
		}
		return reply.ID
	}
	review := func(id, decision string) {
		t.Helper()
		post(reviewsPath, fmt.Sprintf(`{"projectId":%q,"decision":%q,"reason":"moderation"}`, id, decision), 204)
	}
	options := func(id string) string { return `{"method":"passkey","target":` + galleryTarget(id) + `}` }
	root := submit(1, "", image)
	post(galleryhttp.PurgeOptions, options(root), 409)
	review(root, "approved")
	post(galleryhttp.PurgeOptions, options(root), 409)
	draft := submit(2, root, "")
	review(draft, "rejected")
	// Resubmission keeps the withdrawn cover on its retention clock. A live replacement
	// would have retired it at approval, before the administrator performs any purge.
	// 重新送审保留原封面的期限，线上直接换图则在审核通过时已回收旧图。
	f.request(t, f.author, f.user, "POST", reviewsPath, fmt.Sprintf(`{"projectId":%q,"decision":"author_withdrawn"}`, root), adminOrigin, 204)
	replacement := receiptID(t, f.check(t, f.author, f.user, "PUT", covers+nextUpload, samplePNG(t, 73), 201))
	current := submit(3, root, replacement)
	review(current, "approved")
	post(galleryhttp.PurgeOptions, options(root), 409)
	review(current, "withdrawn")
	f.check(t, f.author, "", "GET", images+image, nil, 200)
	var candidates []gallery.PurgeCandidate
	if err := json.Unmarshal([]byte(list()), &candidates); err != nil || len(candidates) != 1 || candidates[0].ID != current || candidates[0].Version != "3" || candidates[0].Author != "Student" {
		t.Fatalf("wrong candidates: %+v %v", candidates, err)
	}
	opts := options(current)
	f.request(t, f.manager, f.managerID, "POST", galleryhttp.PurgeOptions, opts, adminOrigin, 403)
	post(galleryhttp.PurgeOptions, strings.Replace(opts, "Portal", "portal", 1), 409)
	post(galleryhttp.PurgeOptions, strings.Replace(opts, "Portal", "Portal ", 1), 409)
	post(galleryhttp.PurgeOptions, strings.Replace(opts, "rights complaint", "", 1), 400)
	post(galleryhttp.PurgeOptions, strings.Replace(opts, "rights complaint", "otp:123456", 1), 400)
	post(galleryhttp.PurgeOptions, strings.Replace(opts, "passkey", "email_otp", 1), 400)
	post(galleryhttp.PurgeOptions, opts, 403)
	device, credential, handle := registerAdminPasskey(t, f.adminFixture)
	var flow passkey.PasskeyAuthenticationOptions
	if err := json.Unmarshal([]byte(post(galleryhttp.PurgeOptions, opts, 200)), &flow); err != nil {
		t.Fatal(err)
	}
	target := galleryTarget(current)
	body := purgeRequest(target, flow.FlowID)
	post(galleryhttp.Purge, body, 400)
	assertion := device.Assertion(t, flow.PublicKey.Challenge.String(), "localhost", adminOrigin, credential, handle, testpasskey.AssertionOptions{SignCount: 1})
	verify, err := json.Marshal(map[string]any{"target": json.RawMessage(target), "flow_id": flow.FlowID, "credential": assertion})
	if err != nil {
		t.Fatal(err)
	}
	post(galleryhttp.PurgeVerify, string(verify), 204)
	post(galleryhttp.Purge, "["+body+","+body+"]", 400)
	post(galleryhttp.Purge, strings.Replace(body, "rights complaint", "other complaint", 1), 400)
	post(galleryhttp.Purge, strings.Replace(body, current, root, 1), 400)
	f.request(t, f.manager, f.managerID, "POST", galleryhttp.Purge, body, adminOrigin, 403)
	if _, err := f.pool.Exec(t.Context(), `ALTER TABLE gallery.admin_purges ADD CONSTRAINT reject_audit CHECK (false)`); err != nil {
		t.Fatal(err)
	}
	post(galleryhttp.Purge, body, 503)
	if _, err := f.pool.Exec(t.Context(), `ALTER TABLE gallery.admin_purges DROP CONSTRAINT reject_audit`); err != nil {
		t.Fatal(err)
	}
	f.check(t, f.author, "", "GET", images+replacement, nil, 200)
	post(galleryhttp.Purge, body, 204)
	post(galleryhttp.Purge, body, 400)
	f.check(t, f.author, "", "GET", images+replacement, nil, 404)
	if strings.TrimSpace(list()) != "[]" {
		t.Fatal("purged version remained in admin list")
	}
	var cleared, reviews, events int
	var queued, shared bool
	err = f.pool.QueryRow(t.Context(), `SELECT
		(SELECT count(*) FROM gallery.projects WHERE id IN ($1,$2) AND content='{}' AND purged_at IS NOT NULL),
		(SELECT count(*) FROM gallery.reviews WHERE project_id IN ($1,$2)),
		(SELECT count(*) FROM gallery.admin_purges WHERE project_id=$2 AND actor_id=$3 AND reason='rights complaint'),
		EXISTS (SELECT FROM media.images JOIN media.deletions USING(object_key) WHERE id=$4 AND state='deleting'),
		EXISTS (SELECT FROM media.images i JOIN gallery.projects p ON p.thumbnail_image_id=i.id
			JOIN gallery.projects d ON d.cover_source_id=p.id WHERE i.id=$5 AND i.state='bound' AND d.id=$6 AND d.purged_at IS NULL)`,
		root, current, f.accessID, replacement, image, draft).Scan(&cleared, &reviews, &events, &queued, &shared)
	if err != nil || cleared != 2 || reviews < 3 || events != 1 || !queued || !shared {
		t.Fatalf("cleared=%d reviews=%d events=%d queued=%v shared=%v err=%v", cleared, reviews, events, queued, shared, err)
	}
	page := f.galleryAudit(t, f.access, f.accessID, "project_id="+current)
	if len(page.Events) != 3 {
		t.Fatal("permanent deletion removed audit history or recorded failed attempts")
	}
	reasons := make(map[string]string)
	for _, event := range page.Events {
		if event.ActorID == nil || *event.ActorID != f.accessID || event.RootID != root || event.ProjectID != current {
			t.Fatal("permanent deletion lost version or moderator attribution")
		}
		if event.Reason != nil {
			reasons[event.Operation] = *event.Reason
		}
	}
	if len(reasons) != 2 || reasons["withdrawn"] != "moderation" || reasons["admin_purge"] != "rights complaint" {
		t.Fatal("wrong reason after permanent deletion")
	}
}

func TestGalleryAdminPurgeTOTPAndResubmission(t *testing.T) {
	a := enrolled(t)
	var input gallery.Submission
	if err := json.Unmarshal(submission(""), &input); err != nil {
		t.Fatal(err)
	}
	author, user := a.activeMember(t, "gallery-owner")
	submit := func() string {
		t.Helper()
		raw, err := json.Marshal(input)
		if err != nil {
			t.Fatal(err)
		}
		var reply struct{ ID string }
		if err := json.Unmarshal([]byte(a.request(t, author, user, "POST", projectsPath, string(raw), adminOrigin, 200)), &reply); err != nil {
			t.Fatal(err)
		}
		return reply.ID
	}
	action := func(id, decision string) {
		t.Helper()
		a.request(t, author, user, "POST", reviewsPath, fmt.Sprintf(`{"projectId":%q,"decision":%q}`, id, decision), adminOrigin, 204)
	}
	id := submit()
	a.post(t, reviewsPath, fmt.Sprintf(`{"projectId":%q,"decision":"approved"}`, id), 204)
	action(id, "author_withdrawn")
	target := galleryTarget(id)
	opts := fmt.Sprintf(`{"method":"totp","code":%q,"target":%s}`, a.code(t, 0), target)
	if !strings.Contains(a.post(t, galleryhttp.PurgeOptions, opts, 403), "totp_not_ready") {
		t.Fatal("new TOTP enrollment accepted")
	}
	a.mature(t)
	var proof struct {
		ID string `json:"step_up_id"`
	}
	if json.Unmarshal([]byte(a.post(t, galleryhttp.PurgeOptions, opts, 200)), &proof) != nil || proof.ID == "" {
		t.Fatal("missing proof")
	}
	input.RevisionOf, input.RequestID = id, "fa5615f0-8b62-408e-b903-c23b19a89b59"
	pending := submit()
	body := purgeRequest(target, proof.ID)
	a.post(t, galleryhttp.Purge, body, 409)
	action(pending, "cancel_submission")
	action(id, "trash")
	a.post(t, galleryhttp.Purge, body, 204)
	a.post(t, galleryhttp.PurgeOptions, opts, 409)
}
