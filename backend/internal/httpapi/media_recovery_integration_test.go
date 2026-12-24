//go:build integration

package httpapi

import (
	"bytes"
	"crypto/sha256"
	"errors"
	"os"
	"testing"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/account"
	az "github.com/XAUFE-CA/XCA-Portal/backend/internal/authorization"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/media"
)

func TestMediaCancelAndRecheck(t *testing.T) {
	f := mediaSetup(t)
	ctx, err := az.WithExpectedSubject(t.Context(), f.user)
	if err != nil {
		t.Fatal(err)
	}
	data := samplePNG(t, 80)
	digest := sha256.Sum256(data)
	u := media.Upload{Volume: media.Volume(f.cfg.Media.Root), Capacity: media.Capacity{BudgetBytes: 10 << 30}, ID: firstUpload, Purpose: media.Gallery, Source: "global-test", Size: len(data), Digest: digest[:]}
	service := az.New(f.pool)
	reserve := func() media.Reservation {
		t.Helper()
		r, err := service.ReserveUpload(ctx, f.author.Value, u)
		if err != nil || r.Key == "" {
			t.Fatalf("reserve: %v", err)
		}
		return r
	}
	r := reserve()
	pending := f.call(f.author, f.user, "PUT", covers+firstUpload, data)
	if pending.Code != 202 || pending.Header().Get("Retry-After") == "" || bytes.Contains(pending.Body.Bytes(), []byte(r.Key)) {
		t.Fatal("processing receipt not isolated")
	}
	f.check(t, f.author, f.user, "GET", uploads+firstUpload, nil, 202)
	f.check(t, f.author, f.user, "DELETE", uploads+firstUpload, nil, 204)
	out, err := media.Inspect(data, "image/png", media.Gallery)
	if err != nil {
		t.Fatal(err)
	}
	v := media.Volume(f.cfg.Media.Root)
	if err := v.Put(r.Key, data); err != nil {
		t.Fatal(err)
	}
	if _, err := service.CompleteUpload(ctx, f.author.Value, u, r.Receipt.ImageID, out); !errors.Is(err, media.ErrConflict) {
		t.Fatalf("cancelled upload completed: %v", err)
	}
	f.check(t, f.author, "", "GET", images+r.Receipt.ImageID, nil, 404)
	u.ID = nextUpload
	r = reserve()
	if err := v.Put(r.Key, data); err != nil {
		t.Fatal(err)
	}
	if err := account.New(f.pool).SetMembershipStatus(ctx, f.user, "suspended"); err != nil {
		t.Fatal(err)
	}
	if _, err := service.CompleteUpload(ctx, f.author.Value, u, r.Receipt.ImageID, out); !errors.Is(err, az.ErrForbidden) {
		t.Fatalf("membership not rechecked: %v", err)
	}
	if err := media.Discard(ctx, f.pool, r.Receipt.ImageID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(ctx, `UPDATE media.deletions SET next_attempt_at=clock_timestamp()`); err != nil {
		t.Fatal(err)
	}
	if err := v.Cleanup(ctx, f.pool); err != nil {
		t.Fatal(err)
	}
	if files, err := os.ReadDir(string(v)); err != nil || len(files) != 0 {
		t.Fatal("late object was not removed")
	}
}

func TestMediaExpiryAndDeletionRetry(t *testing.T) {
	f := mediaSetup(t)
	ctx := t.Context()
	body := samplePNG(t, 100)
	id := receiptID(t, f.check(t, f.author, f.user, "PUT", covers+firstUpload, body, 201))
	if _, err := f.pool.Exec(ctx, `UPDATE media.images SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1`, id); err != nil {
		t.Fatal(err)
	}
	f.check(t, f.author, f.user, "POST", projectsPath, submission(id), 409)
	f.check(t, f.author, f.user, "GET", uploads+firstUpload, nil, 409)
	f.check(t, f.author, f.user, "PUT", covers+firstUpload, body, 409)
	if err := media.Volume(f.cfg.Media.Root+"/unmounted").Cleanup(ctx, f.pool); err != nil {
		t.Fatal(err)
	}
	var queued bool
	if err := f.pool.QueryRow(ctx, `SELECT EXISTS (SELECT FROM media.deletions WHERE attempts=1 AND next_attempt_at>clock_timestamp())`).Scan(&queued); err != nil || !queued {
		t.Fatal("lost cleanup reservation while volume unavailable")
	}
	if _, err := f.pool.Exec(ctx, `UPDATE media.deletions SET next_attempt_at=clock_timestamp()`); err != nil {
		t.Fatal(err)
	}
	if err := media.Volume(f.cfg.Media.Root).Cleanup(ctx, f.pool); err != nil {
		t.Fatal(err)
	}
	if files, err := os.ReadDir(f.cfg.Media.Root); err != nil || len(files) != 0 {
		t.Fatal("expired object was not removed")
	}
}

func TestMediaFailedCommitReclaimsFile(t *testing.T) {
	f := mediaSetup(t)
	ctx := t.Context()
	if _, err := f.pool.Exec(ctx, `CREATE FUNCTION fail_media_commit() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN IF NEW.state='ready' THEN RAISE EXCEPTION 'reject completion'; END IF; RETURN NEW; END; $$;
		CREATE CONSTRAINT TRIGGER fail_ready AFTER UPDATE ON media.images DEFERRABLE INITIALLY DEFERRED
		FOR EACH ROW EXECUTE FUNCTION fail_media_commit()`); err != nil {
		t.Fatal(err)
	}
	f.check(t, f.author, f.user, "PUT", covers+firstUpload, samplePNG(t, 129), 503)
	f.check(t, f.author, f.user, "GET", uploads+firstUpload, nil, 409)
	files, err := os.ReadDir(f.cfg.Media.Root)
	if err != nil || len(files) != 1 {
		t.Fatal("expected a private file awaiting cleanup")
	}
	if err := media.Volume(f.cfg.Media.Root).Cleanup(ctx, f.pool); err != nil {
		t.Fatal(err)
	}
	if files, err := os.ReadDir(f.cfg.Media.Root); err != nil || len(files) != 0 {
		t.Fatal("failed commit leaked a file")
	}
}

func TestMediaPressurePreservesReplays(t *testing.T) {
	f := mediaSetup(t)
	data := samplePNG(t, 90)
	f.check(t, f.author, f.user, "PUT", covers+firstUpload, data, 201)
	for _, setting := range []string{"budget", "disk"} {
		cfg := f.cfg
		if setting == "budget" {
			cfg.Media.BudgetBytes = media.MaxBytes
		} else {
			cfg.Media.MinFreeBytes = 1 << 60
		}
		var err error
		f.h, err = NewAuthHandler(f.pool, nil, cfg)
		if err != nil {
			t.Fatal(err)
		}
		f.check(t, f.author, f.user, "PUT", covers+firstUpload, data, 200)
		f.check(t, f.author, f.user, "PUT", covers+nextUpload, data, 503)
		f.check(t, f.author, f.user, "GET", uploads+nextUpload, nil, 404)
	}
}
