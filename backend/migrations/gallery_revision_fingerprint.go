package migrations

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5/pgxpool"
)

const galleryRevisionFingerprint = `WITH fields AS (
	SELECT * FROM pg_catalog.pg_attribute WHERE attrelid=to_regclass('gallery.projects')
	AND NOT attisdropped AND attname IN ('revision_of','root_id','cover_source_id')
), indexes AS (
	SELECT i.*, pg_get_expr(i.indpred,i.indrelid) AS predicate FROM pg_catalog.pg_index i
	WHERE i.indrelid=to_regclass('gallery.projects') AND i.indexrelid IN (
		to_regclass('gallery.gallery_pending_revision'),to_regclass('gallery.gallery_cover_source'))
)
SELECT CASE WHEN $1 THEN (
	SELECT count(*)=3 FROM fields a WHERE a.atttypid='uuid'::regtype AND NOT a.attnotnull AND NOT a.atthasdef
	AND EXISTS (SELECT FROM pg_catalog.pg_constraint k JOIN pg_catalog.pg_attribute r
		ON r.attrelid=k.confrelid AND k.confkey=ARRAY[r.attnum] AND r.attname='id'
		WHERE k.conrelid=a.attrelid AND k.confrelid=a.attrelid AND k.conkey=ARRAY[a.attnum]
		AND k.contype='f' AND k.convalidated AND k.conenforced AND NOT k.condeferrable
		AND k.confdeltype='a' AND k.confupdtype='a')
) AND (
	SELECT count(*)=2 FROM indexes i JOIN fields a ON i.indkey[0]=a.attnum
	WHERE i.indisvalid AND i.indisready AND i.indnatts=1 AND (
		(i.indexrelid=to_regclass('gallery.gallery_pending_revision') AND i.indisunique AND a.attname='revision_of'
		AND i.predicate=$rule$((status = 'pending'::text) AND (revision_of IS NOT NULL))$rule$)
		OR (i.indexrelid=to_regclass('gallery.gallery_cover_source') AND NOT i.indisunique AND a.attname='cover_source_id'
		AND i.predicate='(cover_source_id IS NOT NULL)'))
) ELSE NOT EXISTS (SELECT FROM fields) AND NOT EXISTS (SELECT FROM indexes) END`

// CheckGalleryRevisionSchema rejects incomplete revision storage before serving submissions.
// CheckGalleryRevisionSchema 在接受投稿前拒绝缺少修订字段或索引的数据库。
func CheckGalleryRevisionSchema(ctx context.Context, pool *pgxpool.Pool) error {
	var compatible bool
	if err := pool.QueryRow(ctx, galleryRevisionFingerprint, true).Scan(&compatible); err != nil || !compatible {
		return errors.New("cannot verify gallery revision schema 000024; run migrate up before starting the API")
	}
	return nil
}
