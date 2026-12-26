//go:build integration

package migrations_test

import (
	"testing"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/testdb"
	"github.com/XAUFE-CA/XCA-Portal/backend/migrations"
)

const galleryRollbackReason = "gallery lifecycle records or proofs require migration 000024"

func TestGalleryRevisionUpgradeAndRollback(t *testing.T) {
	dsn := testdb.New(t)
	owner := connect(t, dsn)
	app, _, pool := mediaRuntime(t, dsn, owner)
	if err := migrations.MigrateTo(dsn, 23); err != nil {
		t.Fatal(err)
	}
	if err := migrations.CheckGalleryRevisionSchema(t.Context(), pool); err == nil {
		t.Fatal("API accepted a database without revision support")
	}
	execPreset(t, owner, `INSERT INTO users(email,login_name,display_name) VALUES ('artist@example.invalid','artist','Artist');
		INSERT INTO media.images(owner_id,upload_id,purpose,input_digest,input_bytes,object_key,state,content_type,width,height,bytes)
		SELECT id,gen_random_uuid(),'gallery-thumbnail',decode(repeat('01',32),'hex'),1024,gen_random_uuid()::text,'bound','image/png',640,360,500 FROM users;
		INSERT INTO gallery.projects(author_id,request_id,content,status,thumbnail_image_id)
		SELECT owner_id,gen_random_uuid(),'{}','approved',id FROM media.images`)
	if err := migrations.MigrateTo(dsn, 24); err != nil {
		t.Fatal(err)
	}
	if err := migrations.CheckGalleryRevisionSchema(t.Context(), pool); err != nil {
		t.Fatal(err)
	}
	assertPostgresCode(t, app, "42501", `UPDATE gallery.projects SET root_id=id`)
	const submit = `INSERT INTO gallery.projects(author_id,request_id,content,revision_of,root_id,cover_source_id)
		SELECT author_id,gen_random_uuid(),content,id,id,id FROM gallery.projects WHERE status='approved'`
	execPreset(t, app, submit)
	assertPostgresCode(t, app, "23505", submit)
	execPreset(t, app, `UPDATE gallery.projects SET status='rejected' WHERE status='pending'`)
	execPreset(t, app, submit)
	assertBlockedRollback(t, dsn, owner, 24, galleryRollbackReason)
	requirePreset(t, app, "revision history lost its cover", `SELECT count(*)=2 FROM gallery.projects p
		JOIN gallery.projects source ON p.cover_source_id=source.id JOIN media.images i ON i.id=source.thumbnail_image_id
		WHERE source.status='approved' AND p.thumbnail_image_id IS NULL AND p.revision_of=source.id AND p.root_id=source.id`)
}
