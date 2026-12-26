package migrations

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5/pgxpool"
)

const galleryAdminPurgeFingerprint = `WITH audit AS (
	SELECT oid,relowner,relacl FROM pg_catalog.pg_class WHERE oid=to_regclass('gallery.admin_purges') AND relkind='r'
), fields AS (
	SELECT a.* FROM audit t JOIN pg_catalog.pg_attribute a ON a.attrelid=t.oid WHERE a.attnum>0 AND NOT a.attisdropped
), keys AS (
	SELECT k.* FROM audit t JOIN pg_catalog.pg_constraint k ON k.conrelid=t.oid WHERE k.convalidated AND k.conenforced
)
SELECT CASE WHEN $1 THEN EXISTS (
	SELECT FROM audit t JOIN pg_catalog.pg_proc p ON p.proowner=t.relowner
	WHERE p.oid=to_regprocedure('gallery.admin_purge_project(uuid,text)') AND p.prokind='f' AND p.prosecdef
	AND p.proretset AND p.prorettype='uuid'::regtype AND p.provolatile='v'
	AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp']
	AND t.relowner=(SELECT relowner FROM pg_catalog.pg_class WHERE oid=to_regclass('gallery.author_actions'))
	AND NOT EXISTS (SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) WHERE grantee=0)
	AND NOT EXISTS (SELECT FROM aclexplode(t.relacl) WHERE grantee=0 OR (grantee<>t.relowner
		AND (is_grantable OR privilege_type NOT IN ('SELECT','INSERT'))))
) AND NOT EXISTS (SELECT FROM fields a, LATERAL aclexplode(a.attacl) WHERE grantee=0 OR privilege_type IN ('UPDATE','REFERENCES'))
AND (SELECT count(*)=5 AND bool_and(a.attnotnull AND CASE a.attname
	WHEN 'event_id' THEN a.atttypid='uuid'::regtype AND a.atthasdef
	WHEN 'project_id' THEN a.atttypid='uuid'::regtype AND EXISTS (SELECT FROM keys WHERE contype='p' AND conkey=ARRAY[a.attnum])
	WHEN 'actor_id' THEN a.atttypid='uuid'::regtype
	WHEN 'reason' THEN a.atttypid='text'::regtype AND EXISTS (SELECT FROM keys WHERE contype='c' AND conkey=ARRAY[a.attnum]
		AND pg_get_expr(conbin,conrelid)=$rule$(((char_length(reason) >= 1) AND (char_length(reason) <= 240)) AND (reason !~ '^[[:space:]]|[[:space:]]$'::text))$rule$)
	WHEN 'purged_at' THEN a.atttypid='timestamptz'::regtype AND EXISTS (SELECT FROM pg_catalog.pg_attrdef
		WHERE adrelid=a.attrelid AND adnum=a.attnum AND pg_get_expr(adbin,adrelid)='clock_timestamp()')
	ELSE false END) FROM fields a)
AND (SELECT count(*)=2 FROM fields a JOIN keys k ON k.conkey=ARRAY[a.attnum] AND k.contype='f'
	JOIN pg_catalog.pg_attribute r ON r.attrelid=k.confrelid AND k.confkey=ARRAY[r.attnum] AND r.attname='id'
	WHERE k.confdeltype='a' AND k.confupdtype='a' AND k.confrelid=to_regclass(CASE a.attname
		WHEN 'project_id' THEN 'gallery.projects' WHEN 'actor_id' THEN 'public.users' END))
ELSE to_regclass('gallery.admin_purges') IS NULL AND to_regprocedure('gallery.admin_purge_project(uuid,text)') IS NULL END`

// CheckGalleryAdminPurgeSchema requires an append-only audit trail and a restricted purge function.
// CheckGalleryAdminPurgeSchema 核对只允许追加的管理删除记录和受限清理函数。
func CheckGalleryAdminPurgeSchema(ctx context.Context, pool *pgxpool.Pool) error {
	var compatible bool
	const query = galleryAdminPurgeFingerprint + ` AND has_function_privilege(to_regprocedure('gallery.admin_purge_project(uuid,text)'),'EXECUTE')
		AND has_table_privilege(to_regclass('gallery.admin_purges'),'SELECT')
		AND has_table_privilege(to_regclass('gallery.admin_purges'),'INSERT')
		AND NOT EXISTS (SELECT FROM audit WHERE relowner<>current_user::regrole AND (
			has_any_column_privilege(oid,'UPDATE,REFERENCES') OR has_table_privilege(oid,'DELETE,TRUNCATE,TRIGGER,MAINTAIN')))`
	if err := pool.QueryRow(ctx, query, true).Scan(&compatible); err != nil || !compatible {
		return errors.New("cannot verify gallery admin purge schema 000024; run migrate up and check permissions before starting the API")
	}
	return nil
}
