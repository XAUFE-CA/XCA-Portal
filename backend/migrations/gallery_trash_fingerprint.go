package migrations

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5/pgxpool"
)

const galleryTrashFingerprint = `WITH trails(relname,stamp) AS (VALUES
	('reviews','reviewed_at'), ('author_actions','acted_at'), ('admin_purges','purged_at')
), audit AS (
	SELECT t.oid,t.relowner,t.relacl,t.relname,s.stamp FROM trails s JOIN pg_catalog.pg_class t
	ON t.relnamespace=to_regnamespace('gallery') AND t.relname=s.relname AND t.relkind='r'
), fields AS (
	SELECT * FROM pg_catalog.pg_attribute WHERE attrelid=to_regclass('gallery.projects')
	AND NOT attisdropped AND attname IN ('purge_at','purged_at')
), indexes AS (
	SELECT i.*, pg_get_expr(i.indpred,i.indrelid) AS predicate FROM pg_catalog.pg_index i
	WHERE i.indrelid=to_regclass('gallery.projects') AND i.indexrelid IN (
		to_regclass('gallery.gallery_due_purge'),to_regclass('gallery.gallery_successors'))
), actions AS (
	SELECT * FROM pg_catalog.pg_attribute WHERE attrelid=to_regclass('gallery.author_actions')
	AND NOT attisdropped AND attnum>0
)
SELECT CASE WHEN $1 THEN (
	SELECT count(*)=3 FROM audit t
	JOIN pg_catalog.pg_attribute e ON e.attrelid=t.oid AND e.attname='event_id' AND NOT e.attisdropped
	JOIN pg_catalog.pg_attrdef d ON d.adrelid=t.oid AND d.adnum=e.attnum
	JOIN pg_catalog.pg_attribute a ON a.attrelid=t.oid AND a.attname=t.stamp AND NOT a.attisdropped
	JOIN pg_catalog.pg_index i ON i.indrelid=t.oid AND i.indexrelid=to_regclass('gallery.'||t.relname||'_cursor')
	WHERE e.atttypid='uuid'::regtype AND e.attnotnull AND pg_get_expr(d.adbin,d.adrelid)='gen_random_uuid()'
	AND a.atttypid='timestamptz'::regtype AND a.attnotnull
	AND i.indisunique AND i.indisvalid AND i.indisready AND i.indimmediate AND i.indpred IS NULL
	AND i.indnatts=2 AND i.indnkeyatts=2 AND i.indkey[0]=a.attnum AND i.indkey[1]=e.attnum
	AND i.indoption[0]=3 AND i.indoption[1]=3
	AND NOT EXISTS (SELECT FROM aclexplode(t.relacl) WHERE grantee=0 OR (grantee<>t.relowner
		AND (is_grantable OR privilege_type NOT IN ('SELECT','INSERT'))))
	AND NOT EXISTS (SELECT FROM pg_catalog.pg_attribute c, LATERAL aclexplode(c.attacl)
		WHERE c.attrelid=t.oid AND (grantee=0 OR (grantee<>t.relowner
			AND (is_grantable OR privilege_type NOT IN ('SELECT','INSERT')))))
) AND (
	SELECT count(*)=2 FROM fields WHERE atttypid='timestamptz'::regtype AND NOT attnotnull AND NOT atthasdef
) AND (
	SELECT count(*)=2 FROM indexes i JOIN pg_catalog.pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=i.indkey[0]
	WHERE i.indisvalid AND i.indisready AND NOT i.indisunique AND i.indnatts=1
	AND i.predicate=format('(%I IS NOT NULL)',a.attname) AND (
		(i.indexrelid=to_regclass('gallery.gallery_due_purge') AND a.attname='purge_at') OR
		(i.indexrelid=to_regclass('gallery.gallery_successors') AND a.attname='revision_of'))
) AND (
	SELECT count(*)=4 FROM actions a WHERE attnotnull AND (
		(attname IN ('project_id','author_id') AND atttypid='uuid'::regtype AND EXISTS (
			SELECT FROM pg_catalog.pg_constraint k JOIN pg_catalog.pg_attribute r
			ON r.attrelid=k.confrelid AND k.confkey=ARRAY[r.attnum] AND r.attname='id'
			WHERE k.conrelid=a.attrelid AND k.conkey=ARRAY[a.attnum] AND k.contype='f'
			AND k.convalidated AND k.conenforced AND k.confdeltype='a' AND k.confrelid=to_regclass(
				CASE a.attname WHEN 'project_id' THEN 'gallery.projects' ELSE 'public.users' END))) OR
		(attname='action' AND atttypid='text'::regtype AND (
			SELECT count(*)=1 AND bool_and(k.conname='author_actions_action_check' AND k.convalidated AND k.conenforced
			AND pg_get_expr(k.conbin,k.conrelid)=$rule$(action = ANY (ARRAY['trash'::text, 'restore'::text, 'cancel_submission'::text, 'purge'::text, 'auto_purge'::text]))$rule$)
			FROM pg_catalog.pg_constraint k WHERE k.conrelid=a.attrelid AND k.contype='c' AND a.attnum=ANY(k.conkey))) OR
		(attname='acted_at' AND atttypid='timestamptz'::regtype AND EXISTS (
			SELECT FROM pg_catalog.pg_attrdef WHERE adrelid=a.attrelid AND adnum=a.attnum
			AND pg_get_expr(adbin,adrelid)='clock_timestamp()')))
) AND EXISTS (
	SELECT FROM pg_catalog.pg_proc p WHERE oid=to_regprocedure('gallery.purge_trash()') AND prosecdef
	AND prorettype='void'::regtype AND proconfig=ARRAY['search_path=pg_catalog, pg_temp']
	AND proowner=(SELECT relowner FROM audit WHERE relname='author_actions')
	AND strpos(pg_get_functiondef(to_regprocedure('gallery.purge_trash()')),'''auto_purge''')>0
	AND NOT EXISTS (SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) WHERE grantee=0)
) AND EXISTS (
	SELECT FROM pg_catalog.pg_proc p WHERE oid=to_regprocedure('gallery.purge_project(uuid,uuid,text)')
	AND prokind='f' AND prosecdef AND proretset AND prorettype='uuid'::regtype
	AND proowner=(SELECT relowner FROM pg_catalog.pg_class WHERE oid=to_regclass('gallery.author_actions'))
	AND proconfig=ARRAY['search_path=pg_catalog, pg_temp']
	AND NOT EXISTS (SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) WHERE grantee=0)
) ELSE NOT EXISTS (SELECT FROM fields) AND NOT EXISTS (SELECT FROM indexes)
	AND NOT EXISTS (SELECT FROM pg_catalog.pg_attribute WHERE attrelid=to_regclass('gallery.reviews')
		AND attname='event_id' AND NOT attisdropped)
	AND to_regclass('gallery.author_actions') IS NULL AND to_regprocedure('gallery.purge_trash()') IS NULL
	AND to_regprocedure('gallery.purge_project(uuid,uuid,text)') IS NULL END`

// CheckGalleryTrashSchema requires the purge worker and author history before serving requests.
// CheckGalleryTrashSchema 在接受请求前核对清理函数与作者操作记录。
func CheckGalleryTrashSchema(ctx context.Context, pool *pgxpool.Pool) error {
	var compatible bool
	const query = galleryTrashFingerprint + ` AND has_function_privilege(to_regprocedure('gallery.purge_trash()'),'EXECUTE')
		AND has_function_privilege(to_regprocedure('gallery.purge_project(uuid,uuid,text)'),'EXECUTE')
		AND has_column_privilege('gallery.projects','purge_at','UPDATE')
		AND NOT EXISTS (SELECT FROM audit WHERE NOT has_table_privilege(oid,'INSERT')
			OR NOT has_table_privilege(oid,'SELECT') OR (relowner<>current_user::regrole AND (
				has_any_column_privilege(oid,'UPDATE,REFERENCES') OR has_table_privilege(oid,'DELETE,TRUNCATE,TRIGGER,MAINTAIN'))))`
	if err := pool.QueryRow(ctx, query, true).Scan(&compatible); err != nil || !compatible {
		return errors.New("cannot verify gallery purge schema 000024; run migrate up and check permissions before starting the API")
	}
	return nil
}
