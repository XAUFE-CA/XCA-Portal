//go:build integration

package migrations_test

import (
	"testing"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/testdb"
	"github.com/XAUFE-CA/XCA-Portal/backend/migrations"
)

func TestGalleryPurgeUpgradeAndRollback(t *testing.T) {
	dsn := testdb.New(t)
	owner := connect(t, dsn)
	app, role, pool := mediaRuntime(t, dsn, owner)
	if err := migrations.MigrateTo(dsn, 23); err != nil {
		t.Fatal(err)
	}
	execPreset(t, app, `INSERT INTO users(email,login_name,display_name) VALUES ('artist@example.invalid','artist','Artist');
		INSERT INTO gallery.projects(author_id,request_id,content,status)
		SELECT id,gen_random_uuid(),'{"name":"作品 A"}','rejected' FROM users;
		INSERT INTO gallery.reviews(project_id,reviewer_id,decision,reason)
		SELECT id,author_id,status,'kept' FROM gallery.projects`)
	before := gallerySnapshot(t, owner)
	if err := migrations.MigrateTo(dsn, 24); err != nil {
		t.Fatal(err)
	}
	requirePreset(t, app, "legacy review missing event ID", `SELECT event_id IS NOT NULL AND reason='kept' FROM gallery.reviews`)
	assertPostgresCode(t, app, "42501", `UPDATE gallery.reviews SET event_id=gen_random_uuid()`)
	assertPostgresCode(t, app, "42501", `DELETE FROM gallery.reviews`)
	if err := migrations.Down(dsn); err != nil {
		t.Fatal(err)
	}
	assertMigrationVersion(t, owner, 23)
	if gallerySnapshot(t, owner) != before {
		t.Fatal("round trip changed the original project or review")
	}
	requirePreset(t, app, "rollback retained lifecycle objects", `SELECT to_regclass('gallery.author_actions') IS NULL
		AND NOT EXISTS (SELECT FROM information_schema.columns WHERE table_schema='gallery' AND table_name='reviews' AND column_name='event_id')
		AND to_regprocedure('gallery.purge_trash()') IS NULL AND to_regprocedure('gallery.purge_project(uuid,uuid,text)') IS NULL
		AND NOT EXISTS (SELECT FROM information_schema.columns WHERE table_schema='gallery' AND table_name='projects'
			AND column_name IN ('revision_of','root_id','cover_source_id','purge_at','purged_at'))`)
	if err := migrations.MigrateTo(dsn, 24); err != nil {
		t.Fatal(err)
	}
	if err := migrations.CheckGalleryTrashSchema(t.Context(), pool); err != nil {
		t.Fatal(err)
	}
	for _, grant := range []string{"SELECT ON gallery.reviews", "INSERT ON gallery.reviews", "SELECT ON gallery.author_actions"} {
		execPreset(t, owner, `REVOKE `+grant+` FROM `+role)
		if err := migrations.CheckGalleryTrashSchema(t.Context(), pool); err == nil {
			t.Fatalf("API accepted missing %s", grant)
		}
		execPreset(t, owner, `GRANT `+grant+` TO `+role)
	}
	for _, fn := range []string{"gallery.purge_trash()", "gallery.purge_project(uuid,uuid,text)"} {
		execPreset(t, owner, `REVOKE EXECUTE ON FUNCTION `+fn+` FROM `+role)
		if err := migrations.CheckGalleryTrashSchema(t.Context(), pool); err == nil {
			t.Fatalf("API accepted missing execute privilege on %s", fn)
		}
		execPreset(t, owner, `GRANT EXECUTE ON FUNCTION `+fn+` TO `+role)
	}
	execPreset(t, app, `UPDATE gallery.projects SET purge_at=now()+interval '1 day';
		INSERT INTO gallery.author_actions SELECT id,author_id,'trash' FROM gallery.projects`)
	assertBlockedRollback(t, dsn, owner, 24, galleryRollbackReason)
	requirePreset(t, app, "lost trash after failed rollback", `SELECT action='trash' AND content->>'name'='作品 A'
		AND purge_at>now() FROM gallery.author_actions a JOIN gallery.projects p ON p.id=a.project_id`)
	assertPostgresCode(t, app, "42501", `UPDATE gallery.projects SET content='{}'`)
	assertPostgresCode(t, app, "42501", `UPDATE gallery.projects SET purged_at=now()`)
	assertPostgresCode(t, app, "42501", `DELETE FROM gallery.author_actions`)
	assertPostgresCode(t, app, "42501", `UPDATE gallery.author_actions SET action='purge'`)
	requirePreset(t, app, "accepted wrong author", `SELECT NOT EXISTS (SELECT FROM gallery.projects p,
		gallery.purge_project(p.id,gen_random_uuid(),'作品 A'))`)
	requirePreset(t, app, "accepted inexact name", `SELECT NOT EXISTS (SELECT FROM gallery.projects p,
		(VALUES ('作品 A '),(' 作品 A'),('作品 a'),('作品'),(''),(NULL)) n(name),gallery.purge_project(p.id,p.author_id,n.name))`)
	requirePreset(t, app, "wrong project returned", `SELECT p.id=purged.id FROM gallery.projects p,
		gallery.purge_project(p.id,p.author_id,'作品 A') purged(id)`)
	requirePreset(t, app, "purged twice or wrote audit outside caller", `SELECT (SELECT count(*)=1 FROM gallery.author_actions)
		AND NOT EXISTS (SELECT FROM gallery.projects p,gallery.purge_project(p.id,p.author_id,'作品 A'))`)
	execPreset(t, app, `INSERT INTO gallery.author_actions SELECT id,author_id,'purge' FROM gallery.projects`)
	assertBlockedRollback(t, dsn, owner, 24, galleryRollbackReason)
	requirePreset(t, app, "lost permanent deletion history", `SELECT count(DISTINCT action)=2 AND bool_and(content='{}'
		AND purge_at IS NULL AND purged_at IS NOT NULL) FROM gallery.author_actions a JOIN gallery.projects p ON p.id=a.project_id`)
}

func TestGalleryPurgeOnlyClearsReplacedHistory(t *testing.T) {
	dsn := testdb.New(t)
	owner := connect(t, dsn)
	app, _, _ := mediaRuntime(t, dsn, owner)
	if err := migrations.MigrateTo(dsn, 24); err != nil {
		t.Fatal(err)
	}
	execPreset(t, owner, `INSERT INTO users(email,login_name,display_name) VALUES ('artist@example.invalid','artist','Artist');
		INSERT INTO gallery.projects(author_id,request_id,content,status,purge_at)
		SELECT id,gen_random_uuid(),jsonb_build_object('name',items.name),items.status,deadline FROM users CROSS JOIN (VALUES
			('root','withdrawn',NULL),('expired','rejected',now()),('live','approved',now()+interval '1 day'),
			('pending','pending',now()+interval '1 day')) items(name,status,deadline);
		INSERT INTO gallery.projects(author_id,request_id,content,status,revision_of)
		SELECT author_id,gen_random_uuid(),'{"name":"base"}','withdrawn',id FROM gallery.projects WHERE content->>'name'='root';
		INSERT INTO gallery.projects(author_id,request_id,content,status,revision_of,purge_at)
		SELECT author_id,gen_random_uuid(),jsonb_build_object('name',s),s,id,now()+interval '1 day' FROM gallery.projects
		CROSS JOIN (VALUES ('withdrawn'),('rejected')) states(s) WHERE content->>'name'='base';
		INSERT INTO gallery.reviews(project_id,reviewer_id,decision,reason)
		SELECT id,author_id,status,content->>'name' FROM gallery.projects WHERE status IN ('withdrawn','rejected')`)
	requirePreset(t, app, "purged expired or non-trash content", `SELECT NOT EXISTS (SELECT FROM gallery.projects p,
		gallery.purge_project(p.id,p.author_id,p.content->>'name') WHERE p.revision_of IS NULL)`)
	requirePreset(t, app, "rejected revision purged its base", `SELECT count(*)=1 AND bool_and(p.id=purged.id)
		FROM gallery.projects p,gallery.purge_project(p.id,p.author_id,'rejected') purged(id)`)
	requirePreset(t, app, "missing or unrelated purged IDs", `SELECT array_agg(r.reason ORDER BY r.reason)=ARRAY['base','root','withdrawn']
		FROM gallery.projects p,gallery.purge_project(p.id,p.author_id,'withdrawn') purged(id)
		JOIN gallery.reviews r ON r.project_id=purged.id`)
	requirePreset(t, app, "purge scope or deadlines changed", `SELECT count(*)=7 AND bool_and(CASE WHEN r.reason IN ('base','root','withdrawn','rejected')
		THEN content='{}' AND purged_at IS NOT NULL AND purge_at IS NULL ELSE content ? 'name' AND purged_at IS NULL END)
		FROM gallery.projects p LEFT JOIN gallery.reviews r ON r.project_id=p.id`)
}
