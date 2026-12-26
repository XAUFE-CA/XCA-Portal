//go:build integration

package migrations_test

import (
	"strings"
	"testing"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/testdb"
	"github.com/XAUFE-CA/XCA-Portal/backend/migrations"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func mediaRuntime(t *testing.T, dsn string, owner *pgx.Conn) (*pgx.Conn, string, *pgxpool.Pool) {
	t.Helper()
	app, role := isolatedLogin(t, owner, "_app")
	execPreset(t, owner, `ALTER DATABASE `+pgx.Identifier{owner.Config().Database}.Sanitize()+` SET gallery.app_role TO `+role+`;
		ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO `+role)
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal("invalid isolated pool configuration")
	}
	cfg.ConnConfig = app.Config()
	pool, err := pgxpool.NewWithConfig(t.Context(), cfg)
	if err != nil {
		t.Fatal("cannot create isolated API pool")
	}
	t.Cleanup(pool.Close)
	return app, role, pool
}

func TestMediaSchemaUpgradeAndRuntimePrivileges(t *testing.T) {
	for _, scenario := range []string{"fresh", "v20"} {
		t.Run(scenario, func(t *testing.T) {
			dsn := testdb.New(t)
			owner := connect(t, dsn)
			app, role, pool := mediaRuntime(t, dsn, owner)
			if scenario == "v20" {
				if err := migrations.MigrateTo(dsn, 20); err != nil {
					t.Fatal(err)
				}
				execPreset(t, owner, `INSERT INTO users(email,login_name,display_name) VALUES ('artist@example.invalid','artist','Artist');
					INSERT INTO gallery.projects(author_id,request_id,content)
					SELECT id,gen_random_uuid(),'{"thumbnail":"/vibe-thumbnails/old.png"}' FROM users;
					INSERT INTO activities(slug,title,categories,cover_url,starts_at,ends_at,created_by,updated_by)
					SELECT 'existing','Existing',ARRAY['other'],'https://example.invalid/old.jpg',now(),now()+interval '1 hour',id,id FROM users;
					GRANT UPDATE ON gallery.projects TO `+role+`;
					ALTER DEFAULT PRIVILEGES GRANT ALL ON TABLES TO `+role)
			}
			if err := migrations.CheckMediaSchema(t.Context(), pool); err == nil {
				t.Fatal("accepted a database without upload storage")
			}
			if err := migrations.Up(dsn); err != nil {
				t.Fatal(err)
			}
			assertMigrationVersion(t, owner, latestMigration)
			if err := migrations.CheckMediaSchema(t.Context(), pool); err != nil {
				t.Fatal(err)
			}
			if scenario == "v20" {
				requirePreset(t, app, "legacy cover or version changed", `SELECT thumbnail_image_id IS NULL
					AND content->>'thumbnail'='/vibe-thumbnails/old.png' AND cover_image_id IS NULL
					AND cover_url='https://example.invalid/old.jpg' AND version=1 FROM gallery.projects CROSS JOIN activities`)
			}
			assertPostgresCode(t, app, "42501", `UPDATE gallery.projects SET thumbnail_image_id=NULL`)
			assertPostgresCode(t, app, "42501", `UPDATE media.images SET owner_id=gen_random_uuid()`)
			assertPostgresCode(t, app, "42501", `UPDATE media.images SET object_key=gen_random_uuid()::text`)
			assertPostgresCode(t, app, "42501", `DELETE FROM media.images`)
			assertPostgresCode(t, app, "42501", `TRUNCATE media.deletions`)
			for _, column := range []string{"content_type", "expires_at"} {
				execPreset(t, owner, `REVOKE UPDATE (`+column+`) ON media.images FROM `+role)
				if err := migrations.CheckMediaSchema(t.Context(), pool); err == nil || !strings.Contains(err.Error(), "media permissions") {
					t.Fatalf("missing permission to update %s: %v", column, err)
				}
				execPreset(t, owner, `GRANT UPDATE (`+column+`) ON media.images TO `+role)
			}
			execPreset(t, owner, `GRANT UPDATE ON media.images TO `+role)
			if err := migrations.CheckMediaSchema(t.Context(), pool); err == nil || !strings.Contains(err.Error(), "media permissions") {
				t.Fatalf("expected rejection of a login that can reassign another author's image: %v", err)
			}
			for version := latestMigration - 1; version >= 20; version-- {
				if err := migrations.Down(dsn); err != nil {
					t.Fatal(err)
				}
				assertMigrationVersion(t, owner, version)
			}
			requirePreset(t, app, "rollback retained media objects or widened gallery access", `SELECT
				to_regnamespace('media') IS NULL AND has_column_privilege('gallery.projects','status','UPDATE')
				AND NOT has_column_privilege('gallery.projects','content','UPDATE')`)
		})
	}
}

func TestMediaWebPUpgradeAndRollback(t *testing.T) {
	dsn := testdb.New(t)
	owner := connect(t, dsn)
	app, _, pool := mediaRuntime(t, dsn, owner)
	if err := migrations.MigrateTo(dsn, 21); err != nil {
		t.Fatal(err)
	}
	execPreset(t, owner, `INSERT INTO users(email,login_name,display_name) VALUES ('artist@example.invalid','artist','Artist');
		INSERT INTO media.images(owner_id,upload_id,purpose,input_digest,input_bytes,object_key,state,content_type,width,height,bytes)
		SELECT id,gen_random_uuid(),purpose,decode(repeat('01',32),'hex'),2048,gen_random_uuid()::text,'bound',mime,640,360,1024
		FROM users CROSS JOIN (VALUES ('gallery-thumbnail','image/jpeg'),('activity-cover','image/png')) AS legacy(purpose,mime);
		INSERT INTO gallery.projects(author_id,request_id,content,thumbnail_image_id)
		SELECT owner_id,gen_random_uuid(),'{}',id FROM media.images WHERE purpose='gallery-thumbnail';
		INSERT INTO activities(slug,title,categories,starts_at,ends_at,created_by,updated_by,cover_image_id)
		SELECT 'existing','Existing',ARRAY['other'],now(),now()+interval '1 hour',owner_id,owner_id,id
		FROM media.images WHERE purpose='activity-cover'`)
	snapshot := func() string {
		t.Helper()
		var data string
		if err := app.QueryRow(t.Context(), `SELECT jsonb_build_array(
			(SELECT jsonb_agg(i ORDER BY id) FROM media.images i),
			(SELECT thumbnail_image_id FROM gallery.projects), (SELECT cover_image_id FROM activities))::text`).Scan(&data); err != nil {
			t.Fatal(err)
		}
		return data
	}
	before := snapshot()
	checkLegacy := func() {
		t.Helper()
		assertMigrationVersion(t, owner, 21)
		if err := migrations.CheckMediaSchema(t.Context(), pool); err == nil || !strings.Contains(err.Error(), "media schema 000022") {
			t.Fatalf("expected API to require the WebP migration: %v", err)
		}
		assertPostgresCode(t, app, "23514", `UPDATE media.images SET content_type='image/webp'`)
		assertPostgresCode(t, app, "42501", `UPDATE media.images SET owner_id=gen_random_uuid()`)
		if snapshot() != before {
			t.Fatal("legacy receipts or bindings changed")
		}
	}
	checkLegacy()
	if err := migrations.MigrateTo(dsn, 22); err != nil {
		t.Fatal(err)
	}
	assertMigrationVersion(t, owner, 22)
	if err := migrations.CheckMediaSchema(t.Context(), pool); err != nil {
		t.Fatal(err)
	}
	if snapshot() != before {
		t.Fatal("WebP upgrade changed a legacy receipt or cover reference")
	}
	assertPostgresCode(t, app, "23514", `UPDATE media.images SET content_type='image/gif'`)
	if err := migrations.Down(dsn); err != nil {
		t.Fatal(err)
	}
	checkLegacy()
	if err := migrations.MigrateTo(dsn, 22); err != nil {
		t.Fatal(err)
	}
	execPreset(t, app, `INSERT INTO media.images(owner_id,upload_id,purpose,input_digest,input_bytes,object_key,state,expires_at)
		SELECT id,gen_random_uuid(),'activity-cover',decode(repeat('02',32),'hex'),1024,gen_random_uuid()::text,'processing',now()+interval '5 minutes' FROM users;
		UPDATE media.images SET state='ready',content_type='image/webp',width=640,height=360,bytes=500 WHERE state='processing'`)
	for _, state := range []string{"ready", "bound", "deleting", "deleted"} {
		if _, err := app.Exec(t.Context(), `UPDATE media.images SET state=$1,expires_at=CASE WHEN $1='ready' THEN expires_at END
			WHERE content_type='image/webp'`, state); err != nil {
			t.Fatal(err)
		}
		current := snapshot()
		if err := migrations.Down(dsn); err == nil || !strings.Contains(err.Error(), "WebP image records require migration 000022") || strings.Contains(err.Error(), dsn) {
			t.Fatalf("unsafe downgrade of %s WebP receipt: %v", state, err)
		}
		assertMigrationVersion(t, owner, 22)
		if snapshot() != current {
			t.Fatal("blocked rollback changed receipts or bindings")
		}
	}
}

func TestMediaReceiptsAndCoverReferences(t *testing.T) {
	dsn := testdb.New(t)
	if err := migrations.Up(dsn); err != nil {
		t.Fatal(err)
	}
	c := connect(t, dsn)
	execPreset(t, c, `INSERT INTO users(email,login_name,display_name) VALUES ('artist@example.invalid','artist','Artist');
		INSERT INTO activities(slug,title,categories,starts_at,ends_at,created_by,updated_by)
		SELECT 'existing','Existing',ARRAY['other'],now(),now()+interval '1 hour',id,id FROM users`)
	const insert = `INSERT INTO media.images(owner_id,upload_id,purpose,input_digest,input_bytes,object_key,state,expires_at)
		SELECT id,$1,'gallery-thumbnail',decode(repeat('01',32),'hex'),786432,$2,'processing',now()+interval '5 minutes' FROM users`
	const upload = "10000000-0000-4000-8000-000000000001"
	const other = "10000000-0000-4000-8000-000000000002"
	const key = "10000000-0000-4000-8000-000000000003"
	assertPostgresCode(t, c, "23514", insert, upload, "../"+key)
	if _, err := c.Exec(t.Context(), insert, upload, key); err != nil {
		t.Fatal(err)
	}
	assertPostgresCode(t, c, "23505", insert, upload, other)
	assertPostgresCode(t, c, "23505", insert, other, key)
	assertPostgresCode(t, c, "23514", `UPDATE media.images SET expires_at=NULL`)
	assertPostgresCode(t, c, "23514", `UPDATE media.images SET target_activity_id=(SELECT id FROM activities)`)
	assertPostgresCode(t, c, "23514", `UPDATE media.images SET input_digest='short'`)
	assertPostgresCode(t, c, "23514", `UPDATE media.images SET input_bytes=786433`)
	assertPostgresCode(t, c, "23514", `UPDATE media.images SET state='ready'`)
	execPreset(t, c, `UPDATE media.images SET state='bound',content_type='image/jpeg',width=1280,height=720,bytes=1024,expires_at=NULL`)
	const project = `INSERT INTO gallery.projects(author_id,request_id,content,thumbnail_image_id)
		SELECT owner_id,gen_random_uuid(),$1,id FROM media.images`
	assertPostgresCode(t, c, "23514", project, `{"thumbnail":"/vibe-thumbnails/old.png"}`)
	if _, err := c.Exec(t.Context(), project, `{}`); err != nil {
		t.Fatal(err)
	}
	assertPostgresCode(t, c, "23505", project, `{}`)
	assertPostgresCode(t, c, "23503", `UPDATE activities SET cover_image_id=gen_random_uuid()`)
	assertPostgresCode(t, c, "23514", `UPDATE activities SET cover_image_id=(SELECT id FROM media.images),cover_url='/brand/old.png'`)
	assertPostgresCode(t, c, "23503", `INSERT INTO media.deletions(object_key) VALUES (gen_random_uuid()::text)`)
	if err := migrations.MigrateTo(dsn, 21); err != nil {
		t.Fatal(err)
	}
	assertMigrationVersion(t, c, 21)
	for _, state := range []string{"bound", "deleting", "deleted"} {
		if _, err := c.Exec(t.Context(), `UPDATE media.images SET state=$1`, state); err != nil {
			t.Fatal(err)
		}
		if err := migrations.Down(dsn); err == nil || !strings.Contains(err.Error(), "require migration 000021") {
			t.Fatalf("unsafe downgrade of %s receipt: %v", state, err)
		}
		assertMigrationVersion(t, c, 21)
	}
}
