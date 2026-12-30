//go:build integration

package migrations_test

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/testdb"
	"github.com/XAUFE-CA/XCA-Portal/backend/migrations"
)

func TestGalleryAdminPurgeUpgradeAndRollback(t *testing.T) {
	dsn := testdb.New(t)
	owner := connect(t, dsn)
	app, role, pool := mediaRuntime(t, dsn, owner)
	if err := migrations.MigrateTo(dsn, 23); err != nil {
		t.Fatal(err)
	}
	if err := migrations.CheckGalleryAdminPurgeSchema(t.Context(), pool); err == nil {
		t.Fatal("API accepted a database without administrator purge history")
	}
	execPreset(t, owner, `ALTER DEFAULT PRIVILEGES IN SCHEMA gallery GRANT ALL ON TABLES TO `+role)
	execPreset(t, app, `INSERT INTO users(email,login_name,display_name) VALUES ('admin@example.invalid','moderator','Admin');
		INSERT INTO sessions(user_id,session_digest,expires_at) SELECT id,decode(repeat('15',32),'hex'),now()+interval '1 hour' FROM users;
		INSERT INTO totp_credentials(user_id,sealed_secret,confirmed_at,last_step) SELECT id,decode(repeat('02',48),'hex'),now(),1 FROM users`)
	const purpose = "gallery_purge"
	passkey := strings.Replace(insertStepUp, "$3,true,", "$3,false,", 1)
	target := strings.Repeat("a", 64)
	assertPostgresCode(t, app, "23514", passkey, "11", purpose, target)
	if err := migrations.MigrateTo(dsn, 24); err != nil {
		t.Fatal(err)
	}
	if err := migrations.CheckRoleSchema(t.Context(), pool); err != nil {
		t.Fatal(err)
	}
	if err := migrations.CheckGalleryAdminPurgeSchema(t.Context(), pool); err != nil {
		t.Fatal(err)
	}
	for _, grant := range []string{"EXECUTE ON FUNCTION gallery.admin_purge_project(uuid,text)", "SELECT ON gallery.admin_purges", "INSERT ON gallery.admin_purges"} {
		execPreset(t, owner, `REVOKE `+grant+` FROM `+role)
		if err := migrations.CheckGalleryAdminPurgeSchema(t.Context(), pool); err == nil {
			t.Fatalf("accepted missing %s", grant)
		}
		execPreset(t, owner, `GRANT `+grant+` TO `+role)
	}
	assertPostgresCode(t, app, "23514", insertStepUp, "11", purpose, target)
	assertPostgresCode(t, app, "23514", passkey, "11", purpose, nil)
	assertPostgresCode(t, app, "23514", passkey, "11", purpose, strings.ToUpper(target))
	if _, err := app.Exec(t.Context(), passkey, "11", purpose, target); err != nil {
		t.Fatal(err)
	}
	assertBlockedRollback(t, dsn, owner, 24, galleryRollbackReason)
	execPreset(t, app, `UPDATE passkey_step_up SET totp_id=(SELECT id FROM totp_credentials)`)
	requirePreset(t, app, "lost proof after failed rollback", `SELECT purpose='gallery_purge' AND NOT verified_by_otp
		AND totp_id IS NOT NULL FROM passkey_step_up`)
	execPreset(t, app, `DELETE FROM passkey_step_up`)
	if err := migrations.Down(dsn); err != nil {
		t.Fatal(err)
	}
	assertMigrationVersion(t, owner, 23)
	requirePreset(t, app, "rollback left purge objects or changed TOTP data", `SELECT to_regclass('gallery.admin_purges') IS NULL
		AND to_regprocedure('gallery.admin_purge_project(uuid,text)') IS NULL AND NOT EXISTS (SELECT FROM permissions WHERE id='gallery.purge')
		AND (SELECT last_step=1 FROM totp_credentials)`)
	assertPostgresCode(t, app, "23514", passkey, "11", purpose, target)
	if err := migrations.MigrateTo(dsn, 24); err != nil {
		t.Fatal(err)
	}
	execPreset(t, app, `INSERT INTO gallery.projects(author_id,request_id,content,status)
		SELECT id,gen_random_uuid(),'{}','withdrawn' FROM users;
		INSERT INTO gallery.admin_purges(project_id,actor_id,reason)
		SELECT id,author_id,'retained audit' FROM gallery.projects`)
	assertBlockedRollback(t, dsn, owner, 24, galleryRollbackReason)
	requirePreset(t, app, "lost standalone purge audit", `SELECT reason='retained audit' FROM gallery.admin_purges`)
}

func TestGalleryAdminPurgeScopeAndAudit(t *testing.T) {
	dsn := testdb.New(t)
	owner := connect(t, dsn)
	app, _, _ := mediaRuntime(t, dsn, owner)
	if err := migrations.MigrateTo(dsn, 24); err != nil {
		t.Fatal(err)
	}
	execPreset(t, app, `INSERT INTO users(email,login_name,display_name) VALUES
		('artist@example.invalid','artist','Artist'), ('admin@example.invalid','moderator','Admin');
		INSERT INTO gallery.projects(author_id,request_id,content,status,purge_at)
		SELECT id,gen_random_uuid(),jsonb_build_object('name',name),s,deadline FROM users CROSS JOIN (VALUES
			('root','withdrawn',NULL),('expired','withdrawn',now()),('live','approved',NULL),('pending','pending',NULL),
			('rejected','rejected',NULL),('trash','withdrawn',now()+interval '1 day'),('other','withdrawn',NULL),
			('hold','withdrawn',NULL),('restored','withdrawn',NULL)) items(name,s,deadline) WHERE login_name='artist';
		INSERT INTO gallery.projects(author_id,request_id,content,status,revision_of)
		SELECT author_id,gen_random_uuid(),jsonb_build_object('name',name),s,id FROM gallery.projects
		JOIN (VALUES ('root','base','withdrawn'),('hold','review','pending'),('restored','current','approved')) items(parent,name,s)
		ON content->>'name'=parent;
		INSERT INTO gallery.projects(author_id,request_id,content,status,revision_of)
		SELECT author_id,gen_random_uuid(),'{"name":"作品 A"}','withdrawn',id FROM gallery.projects WHERE content->>'name'='base';
		INSERT INTO gallery.projects(author_id,request_id,content,status,revision_of)
		SELECT author_id,gen_random_uuid(),'{"name":"draft"}','rejected',id FROM gallery.projects WHERE content->>'name'='作品 A';
		INSERT INTO gallery.projects(author_id,request_id,content,status,revision_of)
		SELECT u.id,gen_random_uuid(),'{"name":"foreign"}','withdrawn',p.id FROM gallery.projects p CROSS JOIN users u
		WHERE content->>'name'='other' AND u.login_name='moderator';
		INSERT INTO gallery.reviews(project_id,reviewer_id,decision,reason)
		SELECT id,author_id,status,content->>'name' FROM gallery.projects WHERE status IN ('withdrawn','rejected')`)
	requirePreset(t, app, "purged invalid status, expired trash or a noncurrent version", `SELECT NOT EXISTS (
		SELECT FROM gallery.projects p CROSS JOIN LATERAL gallery.admin_purge_project(p.id,p.content->>'name')
		WHERE p.content->>'name' NOT IN ('作品 A','trash','foreign'))`)
	requirePreset(t, app, "accepted inexact name", `SELECT NOT EXISTS (SELECT FROM gallery.projects p,
		(VALUES ('作品 A '),(' 作品 A'),('作品 a'),('作品'),(''),(NULL)) n(name),gallery.admin_purge_project(p.id,n.name))`)
	requirePreset(t, app, "incorrect purge scope", `SELECT array_agg(r.reason ORDER BY r.reason COLLATE "C")=ARRAY['base','foreign','root','trash','作品 A']
		FROM gallery.projects p CROSS JOIN LATERAL gallery.admin_purge_project(p.id,p.content->>'name') purged(id)
		JOIN gallery.reviews r ON r.project_id=purged.id WHERE p.content->>'name' IN ('作品 A','trash','foreign')`)
	requirePreset(t, app, "wrong content, deadline or review history", `SELECT count(*)=15 AND bool_and(CASE WHEN r.reason IN ('base','root','作品 A','foreign','trash')
		THEN p.content='{}' AND p.purged_at IS NOT NULL AND p.purge_at IS NULL ELSE p.content ? 'name' AND p.purged_at IS NULL END)
		FROM gallery.projects p LEFT JOIN gallery.reviews r ON p.id=r.project_id`)
	requirePreset(t, app, "purged twice or inserted audit without caller", `SELECT NOT EXISTS (SELECT FROM gallery.admin_purges)
		AND NOT EXISTS (SELECT FROM gallery.reviews r, gallery.admin_purge_project(r.project_id,'作品 A'))`)
	const audit = `INSERT INTO gallery.admin_purges(project_id,actor_id,reason)
		SELECT r.project_id,u.id,$1 FROM gallery.reviews r CROSS JOIN users u WHERE r.reason='作品 A' AND u.login_name='moderator'`
	for _, reason := range []string{"", " ", " bad", "bad\t", strings.Repeat("字", 241)} {
		assertPostgresCode(t, app, "23514", audit, reason)
	}
	if _, err := app.Exec(t.Context(), audit, "approved removal"); err != nil {
		t.Fatal(err)
	}
	assertPostgresCode(t, app, "23505", audit, "retry")
	assertPostgresCode(t, app, "42501", `UPDATE gallery.admin_purges SET reason='changed'`)
	assertPostgresCode(t, app, "42501", `DELETE FROM gallery.admin_purges`)
	assertPostgresCode(t, app, "42501", `TRUNCATE gallery.admin_purges`)
	assertBlockedRollback(t, dsn, owner, 24, galleryRollbackReason)
	requirePreset(t, app, "lost purge actor or reason", `SELECT login_name='moderator' AND reason='approved removal' AND purged_at<=clock_timestamp()
		FROM gallery.admin_purges a JOIN users u ON u.id=a.actor_id`)
}

func TestGalleryAdminPurgeRechecksSuccessorsAfterLock(t *testing.T) {
	dsn := testdb.New(t)
	owner := connect(t, dsn)
	app, _, _ := mediaRuntime(t, dsn, owner)
	if err := migrations.Up(dsn); err != nil {
		t.Fatal(err)
	}
	execPreset(t, owner, `INSERT INTO users(email,login_name,display_name) VALUES ('artist@example.invalid','artist','Artist');
		INSERT INTO gallery.projects(author_id,request_id,content,status)
		SELECT id,gen_random_uuid(),'{"name":"base"}','withdrawn' FROM users`)
	execPreset(t, owner, `BEGIN; SELECT FROM gallery.projects FOR UPDATE;
		INSERT INTO gallery.projects(author_id,request_id,content,revision_of)
		SELECT author_id,gen_random_uuid(),'{"name":"revision"}',id FROM gallery.projects`)
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	pid := app.PgConn().PID()
	done := make(chan error, 1)
	go func() {
		var empty bool
		err := app.QueryRow(ctx, `SELECT NOT EXISTS (SELECT FROM gallery.projects p,
			gallery.admin_purge_project(p.id,'base'))`).Scan(&empty)
		if err == nil && !empty {
			t.Error("cleared a base with a concurrent revision")
		}
		done <- err
	}()
	tick := time.NewTicker(5 * time.Millisecond)
	defer tick.Stop()
	for {
		select {
		case err := <-done:
			t.Fatalf("purge did not wait for the locked base: %v", err)
		case <-tick.C:
			var waiting bool
			if err := owner.QueryRow(ctx, `SELECT pg_backend_pid()=ANY(pg_blocking_pids($1))`, pid).Scan(&waiting); err != nil {
				t.Fatal(err)
			}
			if waiting {
				execPreset(t, owner, `COMMIT`)
				if err := <-done; err != nil {
					t.Fatal(err)
				}
				requirePreset(t, owner, "concurrent revision lost content", `SELECT count(*)=2 AND bool_and(purged_at IS NULL AND content ? 'name') FROM gallery.projects`)
				return
			}
		}
	}
}
