package migrations

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5/pgxpool"
)

const mediaAbsentFingerprint = `SELECT to_regnamespace('media') IS NULL AND NOT EXISTS (
	SELECT FROM pg_catalog.pg_attribute WHERE NOT attisdropped AND
		((attrelid=to_regclass('gallery.projects') AND attname='thumbnail_image_id') OR
		 (attrelid=to_regclass('public.activities') AND attname='cover_image_id')))`

// Compare both output checks verbatim, including validation and enforcement, without counting PostgreSQL 18 NOT NULL entries.
// 完整核对两条成品约束及其校验和强制执行状态，不计入 PostgreSQL 18 新增的非空约束。
const mediaStructureFingerprint = `WITH objects AS (
	SELECT c.oid, c.relname::text AS rel FROM pg_catalog.pg_class c WHERE c.relkind='r' AND
		((c.relnamespace=to_regnamespace('media') AND c.relname IN ('images','deletions','quotas'))
			OR c.oid IN (to_regclass('gallery.projects'), to_regclass('public.activities')))
), fields(rel,col,typ,required,initial) AS (VALUES
	('images','id','uuid',true,'gen_random_uuid()'), ('images','owner_id','uuid',true,NULL),
	('images','upload_id','uuid',true,NULL), ('images','purpose','text',true,NULL),
	('images','target_activity_id','uuid',false,NULL), ('images','input_digest','bytea',true,NULL),
	('images','input_bytes','integer',true,NULL), ('images','object_key','text',true,NULL),
	('images','state','text',true,NULL), ('images','content_type','text',false,NULL),
	('images','width','integer',false,NULL), ('images','height','integer',false,NULL),
	('images','bytes','integer',false,NULL), ('images','created_at','timestamp with time zone',true,'clock_timestamp()'),
	('images','expires_at','timestamp with time zone',false,NULL), ('deletions','object_key','text',true,NULL),
	('deletions','attempts','integer',true,'0'), ('deletions','next_attempt_at','timestamp with time zone',true,'clock_timestamp()'),
	('quotas','scope','text',true,NULL), ('quotas','window_start','timestamp with time zone',true,NULL),
	('quotas','bytes','bigint',true,NULL), ('projects','thumbnail_image_id','uuid',false,NULL),
	('activities','cover_image_id','uuid',false,NULL)
), keys(rel,definition) AS (VALUES
	('images','PRIMARY KEY (id)'), ('images','UNIQUE (object_key)'), ('images','UNIQUE (owner_id, upload_id)'),
	('deletions','PRIMARY KEY (object_key)'), ('quotas','PRIMARY KEY (scope, window_start)'),
	('projects','UNIQUE (thumbnail_image_id)'), ('activities','UNIQUE (cover_image_id)')
), links(rel,col,target,ref) AS (VALUES
	('images','owner_id','public.users','id'), ('images','target_activity_id','public.activities','id'),
	('deletions','object_key','media.images','object_key'), ('projects','thumbnail_image_id','media.images','id'),
	('activities','cover_image_id','media.images','id')
), rules AS (
	SELECT o.rel, k.conname, translate(replace(pg_get_expr(k.conbin,k.conrelid),'::text',''),'()','') AS rule
	FROM objects o JOIN pg_catalog.pg_constraint k ON k.conrelid=o.oid WHERE k.contype='c' AND k.convalidated
), output_checks AS (
	SELECT k.conname, pg_get_constraintdef(k.oid) AS definition, k.convalidated AND k.coninhcount=0 AS valid
	FROM objects o JOIN pg_catalog.pg_attribute a ON a.attrelid=o.oid
	JOIN pg_catalog.pg_constraint k ON k.conrelid=o.oid AND k.contype='c' AND a.attnum=ANY(k.conkey)
	WHERE o.rel='images' AND a.attname='content_type' AND NOT a.attisdropped
), indexes(rel,idx) AS (VALUES
	('images','images_expiry'), ('images','images_owner_created'),
	('deletions','deletions_due'), ('quotas','quotas_window')
)
SELECT NOT EXISTS (
	SELECT * FROM fields EXCEPT
	SELECT o.rel, a.attname::text, format_type(a.atttypid,a.atttypmod), a.attnotnull, pg_get_expr(d.adbin,d.adrelid)
	FROM objects o JOIN pg_catalog.pg_attribute a ON a.attrelid=o.oid
	LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid=o.oid AND d.adnum=a.attnum
	WHERE a.attnum>0 AND NOT a.attisdropped AND a.attgenerated=''
) AND NOT EXISTS (
	SELECT * FROM keys EXCEPT
	SELECT o.rel, pg_get_constraintdef(k.oid) FROM objects o JOIN pg_catalog.pg_constraint k ON k.conrelid=o.oid
	WHERE k.contype IN ('p','u') AND k.convalidated AND NOT k.condeferrable
) AND NOT EXISTS (
	SELECT rel,col,to_regclass(target)::oid,ref FROM links EXCEPT
	SELECT o.rel, a.attname::text, k.confrelid, r.attname::text FROM objects o
	JOIN pg_catalog.pg_constraint k ON k.conrelid=o.oid
	JOIN pg_catalog.pg_attribute a ON a.attrelid=o.oid AND k.conkey=ARRAY[a.attnum]
	JOIN pg_catalog.pg_attribute r ON r.attrelid=k.confrelid AND k.confkey=ARRAY[r.attnum]
	WHERE k.contype='f' AND k.convalidated AND NOT k.condeferrable AND k.confdeltype='a' AND k.confupdtype='a'
) AND NOT EXISTS (
	SELECT * FROM indexes EXCEPT
	SELECT o.rel, c.relname::text FROM objects o JOIN pg_catalog.pg_index i ON i.indrelid=o.oid
	JOIN pg_catalog.pg_class c ON c.oid=i.indexrelid WHERE i.indisvalid
) AND EXISTS (SELECT FROM rules WHERE rel='projects' AND conname='projects_thumbnail_source'
	AND rule=$rule$thumbnail_image_id IS NULL OR NOT content ? 'thumbnail'$rule$)
AND EXISTS (SELECT FROM rules WHERE rel='activities' AND conname='activities_cover_source'
	AND rule='cover_image_id IS NULL OR cover_url IS NULL')
AND EXISTS (SELECT FROM rules WHERE rel='images' AND conname='images_target_check'
	AND rule=$rule$target_activity_id IS NULL OR purpose = 'activity-cover'$rule$)
AND EXISTS (SELECT FROM rules WHERE rel='images' AND conname='images_input_digest_check' AND rule='octet_lengthinput_digest = 32')
AND (SELECT count(*)=6 FROM rules WHERE rel='images' AND conname IN ('images_purpose_check', 'images_object_key_check',
	'images_input_bytes_check', 'images_state_check', 'images_bytes_check', 'images_expiry_check'))
AND (SELECT count(*)=2 AND bool_and(valid) FROM output_checks)
AND EXISTS (SELECT FROM output_checks WHERE conname='images_content_type_check' AND definition=CASE WHEN $1 THEN
	$rule$CHECK ((content_type = ANY (ARRAY['image/jpeg'::text, 'image/png'::text, 'image/webp'::text])))$rule$
	ELSE $rule$CHECK ((content_type = ANY (ARRAY['image/jpeg'::text, 'image/png'::text])))$rule$ END)
AND EXISTS (SELECT FROM output_checks WHERE conname='images_output_check' AND definition=
	$rule$CHECK (((state <> ALL (ARRAY['ready'::text, 'bound'::text])) OR ((content_type IS NOT NULL) AND (width IS NOT NULL) AND (height IS NOT NULL) AND (bytes IS NOT NULL))))$rule$)`

// Local development may run as the owner, but a separate API login must not rewrite identities or gallery bindings.
// 本地开发可用属主运行，独立 API 角色不得改写图片身份或投稿关联。
const mediaAccessFingerprint = `SELECT has_schema_privilege('media','USAGE') AND has_schema_privilege('gallery','USAGE')
	AND NOT EXISTS (
		SELECT FROM pg_catalog.pg_class c
		WHERE c.oid IN ('media.images'::regclass,'media.quotas'::regclass,'media.deletions'::regclass,'gallery.projects'::regclass)
			AND (NOT has_table_privilege(c.oid,'SELECT') OR NOT has_table_privilege(c.oid,'INSERT')
				OR (c.relname IN ('quotas','deletions') AND
					(NOT has_table_privilege(c.oid,'UPDATE') OR NOT has_table_privilege(c.oid,'DELETE')))
				OR (c.relowner<>current_user::regrole AND (has_schema_privilege(c.relnamespace,'CREATE')
					OR has_table_privilege(c.oid,'TRUNCATE,TRIGGER,REFERENCES')
					OR (c.relname IN ('images','projects') AND has_table_privilege(c.oid,'DELETE')))))
	) AND NOT EXISTS (
		SELECT FROM pg_catalog.pg_class c JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid
		WHERE c.oid IN ('media.images'::regclass, 'gallery.projects'::regclass)
			AND a.attnum>0 AND NOT a.attisdropped AND c.relowner<>current_user::regrole
			AND has_column_privilege(c.oid,a.attnum,'UPDATE') <> CASE WHEN c.relname='images'
				THEN a.attname IN ('state','content_type','width','height','bytes','expires_at')
				ELSE a.attname IN ('status','purge_at') END
	) AND has_column_privilege('public.activities','cover_image_id','SELECT')
	AND has_column_privilege('public.activities','cover_image_id','INSERT')
	AND has_column_privilege('public.activities','cover_image_id','UPDATE')`

// CheckMediaSchema requires WebP storage and the existing restricted upload grants before serving images.
// CheckMediaSchema 在提供图片前核验 WebP 存储支持和原有的受限上传权限。
func CheckMediaSchema(ctx context.Context, pool *pgxpool.Pool) error {
	var compatible bool
	if err := pool.QueryRow(ctx, mediaStructureFingerprint, true).Scan(&compatible); err != nil || !compatible {
		return errors.New("cannot verify media schema 000022; run migrate up before starting the API")
	}
	if err := pool.QueryRow(ctx, mediaAccessFingerprint).Scan(&compatible); err != nil || !compatible {
		return errors.New("cannot verify media permissions; check runtime grants for migration 000021")
	}
	return nil
}
