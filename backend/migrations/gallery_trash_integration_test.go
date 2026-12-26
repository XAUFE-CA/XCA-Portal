//go:build integration

package migrations_test

import (
	"testing"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/testdb"
	"github.com/XAUFE-CA/XCA-Portal/backend/migrations"
)

func TestGalleryTrashUpgradeAndPurge(t *testing.T) {
	dsn := testdb.New(t)
	owner := connect(t, dsn)
	app, _, pool := mediaRuntime(t, dsn, owner)
	if err := migrations.MigrateTo(dsn, 23); err != nil {
		t.Fatal(err)
	}
	if err := migrations.CheckGalleryTrashSchema(t.Context(), pool); err == nil {
		t.Fatal("API accepted a database without trash support")
	}
	execPreset(t, owner, `INSERT INTO users(email,login_name,display_name) VALUES ('artist@example.invalid','artist','Artist');
		INSERT INTO gallery.projects(author_id,request_id,content,status)
		SELECT id,gen_random_uuid(),'{"title":"root"}','withdrawn' FROM users`)
	if err := migrations.MigrateTo(dsn, 24); err != nil {
		t.Fatal(err)
	}
	if err := migrations.CheckGalleryTrashSchema(t.Context(), pool); err != nil {
		t.Fatal(err)
	}
	execPreset(t, app, `UPDATE gallery.projects SET purge_at=now()+interval '1 day'`)
	assertBlockedRollback(t, dsn, owner, 24, galleryRollbackReason)
	execPreset(t, owner, `UPDATE gallery.projects SET purge_at=NULL, purged_at=now()`)
	assertBlockedRollback(t, dsn, owner, 24, galleryRollbackReason)
	execPreset(t, owner, `UPDATE gallery.projects SET purged_at=NULL`)
	execPreset(t, app, `INSERT INTO gallery.projects(author_id,request_id,content,status,revision_of)
		SELECT author_id,gen_random_uuid(),'{"title":"base"}','withdrawn',id FROM gallery.projects;
		INSERT INTO gallery.projects(author_id,request_id,content,status,revision_of)
		SELECT author_id,gen_random_uuid(),jsonb_build_object('title',s),s,id FROM gallery.projects
		CROSS JOIN (VALUES ('withdrawn'),('rejected')) states(s) WHERE content->>'title'='base';
		INSERT INTO gallery.reviews(project_id,reviewer_id,decision,reason)
		SELECT id,author_id,status,'kept' FROM gallery.projects`)
	assertPostgresCode(t, app, "23514", `INSERT INTO gallery.author_actions SELECT id,author_id,'unknown' FROM gallery.projects`)
	execPreset(t, app, `UPDATE gallery.projects SET purge_at=now()-interval '1 day' WHERE status='rejected';
		UPDATE gallery.projects SET purge_at=now()+interval '1 day' WHERE content->>'title'='withdrawn'`)
	assertBlockedRollback(t, dsn, owner, 24, galleryRollbackReason)
	execPreset(t, owner, `BEGIN; SELECT FROM gallery.projects WHERE status='rejected' FOR UPDATE`)
	execPreset(t, app, `SELECT gallery.purge_trash()`)
	execPreset(t, owner, `COMMIT`)
	requirePreset(t, app, "purged locked project", `SELECT bool_and(content ? 'title') FROM gallery.projects`)
	requirePreset(t, app, "logged locked or future project", `SELECT NOT EXISTS (SELECT FROM gallery.author_actions)`)
	execPreset(t, owner, `ALTER TABLE gallery.author_actions ADD CONSTRAINT reject_automatic CHECK (action <> 'auto_purge')`)
	assertPostgresCode(t, app, "23514", `SELECT gallery.purge_trash()`)
	requirePreset(t, app, "purge survived failed audit", `SELECT bool_and(content ? 'title' AND purged_at IS NULL) FROM gallery.projects`)
	execPreset(t, owner, `ALTER TABLE gallery.author_actions DROP CONSTRAINT reject_automatic`)
	execPreset(t, app, `SELECT gallery.purge_trash()`)
	requirePreset(t, app, "rejected revision affected its base or a future deadline", `SELECT bool_and(CASE WHEN status='rejected'
		THEN content='{}' AND purged_at IS NOT NULL AND purge_at IS NULL ELSE content ? 'title' AND purged_at IS NULL END) FROM gallery.projects`)
	execPreset(t, app, `UPDATE gallery.projects SET purge_at=now() WHERE content->>'title'='withdrawn'; SELECT gallery.purge_trash()`)
	requirePreset(t, app, "lost audit or retained historical content", `SELECT count(*)=4 AND bool_and(content='{}' AND purged_at IS NOT NULL
		AND purge_at IS NULL AND reason='kept') FROM gallery.projects p JOIN gallery.reviews r ON p.id=r.project_id`)
	execPreset(t, app, `SELECT gallery.purge_trash()`)
	requirePreset(t, app, "expected exactly one automatic purge per expired target", `SELECT count(*)=2
		AND count(DISTINCT a.event_id)=2 AND count(DISTINCT p.status)=2 AND bool_and(a.action='auto_purge'
			AND a.author_id=p.author_id AND NOT EXISTS (SELECT FROM gallery.projects child WHERE child.revision_of=p.id))
		FROM gallery.author_actions a JOIN gallery.projects p ON p.id=a.project_id`)
	assertBlockedRollback(t, dsn, owner, 24, galleryRollbackReason)
}

func TestGalleryAuthorActionsPreventRollback(t *testing.T) {
	dsn := testdb.New(t)
	owner := connect(t, dsn)
	app, _, _ := mediaRuntime(t, dsn, owner)
	if err := migrations.MigrateTo(dsn, 24); err != nil {
		t.Fatal(err)
	}
	execPreset(t, app, `INSERT INTO users(email,login_name,display_name) VALUES ('artist@example.invalid','artist','Artist');
		INSERT INTO gallery.projects(author_id,request_id,content,status) SELECT id,gen_random_uuid(),'{}','rejected' FROM users;
		INSERT INTO gallery.author_actions(project_id,author_id,action)
		SELECT id,author_id,a FROM gallery.projects CROSS JOIN (VALUES ('cancel_submission'),('trash'),('restore')) actions(a)`)
	assertBlockedRollback(t, dsn, owner, 24, galleryRollbackReason)
	requirePreset(t, app, "lost author history", `SELECT count(DISTINCT action)=3 AND bool_and(acted_at<=clock_timestamp()) FROM gallery.author_actions`)
}
