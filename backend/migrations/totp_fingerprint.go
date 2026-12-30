package migrations

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5/pgxpool"
)

const totpProofRule = `((totp_id IS NULL) OR ((operation_target IS NOT NULL) AND (credential_id IS NULL) AND (NOT verified_by_otp) AND (purpose <> 'oidc_reauth'::text)))`

const totpStructureFingerprint = `WITH objects AS (
	SELECT oid,relname FROM pg_catalog.pg_class WHERE relnamespace=to_regnamespace($1) AND relkind='r'
	AND relname IN ('users','sessions','totp_credentials','passkey_step_up','activity_attendance')
), fields(rel,col,typ,required,initial) AS (VALUES
	('totp_credentials','user_id','uuid',true,NULL), ('totp_credentials','id','uuid',true,'gen_random_uuid()'),
	('totp_credentials','sealed_secret','bytea',true,NULL), ('totp_credentials','setup_session_id','uuid',false,NULL),
	('totp_credentials','created_at','timestamp with time zone',true,'clock_timestamp()'),
	('totp_credentials','confirmed_at','timestamp with time zone',false,NULL),
	('totp_credentials','last_step','bigint',false,NULL), ('totp_credentials','recovery_digests','bytea[]',true,$rule$'{}'::bytea[]$rule$),
	('passkey_step_up','totp_id','uuid',false,NULL)
), actual AS (
	SELECT o.relname::text,a.attname::text,format_type(a.atttypid,a.atttypmod),a.attnotnull,pg_get_expr(d.adbin,d.adrelid)
	FROM objects o JOIN pg_catalog.pg_attribute a ON a.attrelid=o.oid
	LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid=o.oid AND d.adnum=a.attnum
	WHERE a.attnum>0 AND NOT a.attisdropped AND a.attgenerated=''
), constraints AS (
	SELECT o.relname,k.* FROM objects o JOIN pg_catalog.pg_constraint k ON k.conrelid=o.oid
	WHERE k.convalidated AND k.conenforced AND NOT k.condeferrable
), rules AS (
	SELECT relname,conname,pg_get_expr(conbin,conrelid) AS rule FROM constraints WHERE contype='c'
), methods AS (
	SELECT k.conname FROM objects o JOIN pg_catalog.pg_attribute a ON a.attrelid=o.oid
	JOIN pg_catalog.pg_constraint k ON k.conrelid=o.oid AND k.conkey=ARRAY[a.attnum]
	WHERE k.contype='c' AND (o.relname,a.attname) IN (
		('sessions','authentication_method'),('activity_attendance','verification_method'))
), links(rel,col,target) AS (VALUES
	('totp_credentials','user_id','users'), ('passkey_step_up','totp_id','totp_credentials')
)
SELECT (SELECT count(*)=2 FROM methods)
AND EXISTS (SELECT FROM rules WHERE relname='sessions' AND conname='sessions_authentication_method_check'
	AND rule=CASE WHEN COALESCE($3::boolean, EXISTS (SELECT FROM actual WHERE relname='sessions' AND attname='oauth_binding_id'))
	THEN CASE WHEN $4 THEN $rule$` + githubSessionRule + `$rule$ ELSE $rule$` + oauthSessionRule + `$rule$ END
	WHEN $2 THEN $rule$(authentication_method = ANY (ARRAY['email_otp'::text, 'passkey'::text, 'totp'::text]))$rule$
	ELSE $rule$(authentication_method = ANY (ARRAY['email_otp'::text, 'passkey'::text]))$rule$ END)
AND EXISTS (SELECT FROM rules WHERE relname='activity_attendance' AND conname='activity_attendance_verification_method_check'
	AND rule=CASE WHEN $2 THEN $rule$(verification_method = ANY (ARRAY['qr'::text, 'code'::text, 'qr_passkey'::text, 'code_passkey'::text, 'manual'::text, 'qr_totp'::text, 'code_totp'::text]))$rule$
	ELSE $rule$(verification_method = ANY (ARRAY['qr'::text, 'code'::text, 'qr_passkey'::text, 'code_passkey'::text, 'manual'::text]))$rule$ END)
AND CASE WHEN $2 THEN NOT EXISTS (SELECT * FROM fields EXCEPT SELECT * FROM actual)
AND EXISTS (SELECT FROM constraints WHERE relname='totp_credentials' AND contype='p' AND pg_get_constraintdef(oid)='PRIMARY KEY (user_id)')
AND EXISTS (SELECT FROM constraints WHERE relname='totp_credentials' AND contype='u' AND pg_get_constraintdef(oid)='UNIQUE (id)')
AND NOT EXISTS (
	SELECT * FROM links EXCEPT
	SELECT k.relname::text,a.attname::text,t.relname::text FROM constraints k
	JOIN pg_catalog.pg_attribute a ON a.attrelid=k.conrelid AND k.conkey=ARRAY[a.attnum]
	JOIN objects t ON t.oid=k.confrelid
	JOIN pg_catalog.pg_attribute r ON r.attrelid=t.oid AND k.confkey=ARRAY[r.attnum] AND r.attname='id'
	WHERE k.contype='f' AND k.confdeltype='c' AND k.confupdtype='a'
) AND (SELECT count(*)=1 FROM constraints WHERE relname='totp_credentials' AND contype='f')
AND EXISTS (SELECT FROM rules WHERE relname='totp_credentials' AND conname='totp_credentials_sealed_secret_check'
	AND rule='(octet_length(sealed_secret) = 48)')
AND EXISTS (SELECT FROM rules WHERE relname='totp_credentials' AND conname='totp_credentials_state'
	AND rule='(((setup_session_id IS NOT NULL) AND (confirmed_at IS NULL) AND (last_step IS NULL) AND (cardinality(recovery_digests) = 0)) OR ((setup_session_id IS NULL) AND (confirmed_at IS NOT NULL) AND (last_step IS NOT NULL) AND (cardinality(recovery_digests) <= 10)))')
AND EXISTS (SELECT FROM rules WHERE relname='passkey_step_up' AND conname='passkey_step_up_totp'
	AND rule=$rule$` + totpProofRule + `$rule$)
ELSE to_regclass(format('%I.totp_credentials',$1)) IS NULL AND NOT EXISTS (
	SELECT FROM actual WHERE relname='passkey_step_up' AND attname='totp_id') END`

// CheckTOTPSchema verifies the proof constraints and runtime privileges before serving requests.
// CheckTOTPSchema 在接受请求前核对二次认证证明约束和运行角色权限。
func CheckTOTPSchema(ctx context.Context, pool *pgxpool.Pool) error {
	const query = totpStructureFingerprint + ` AND EXISTS (
		SELECT FROM pg_catalog.pg_class WHERE oid=to_regclass('public.totp_credentials')
		AND has_table_privilege(oid,'SELECT') AND has_table_privilege(oid,'INSERT')
		AND has_table_privilege(oid,'UPDATE') AND has_table_privilege(oid,'DELETE')
		AND (relowner=current_user::regrole OR NOT has_table_privilege(oid,'TRUNCATE,TRIGGER,REFERENCES,MAINTAIN'))
	) AND has_column_privilege('public.passkey_step_up','totp_id','SELECT')
	AND has_column_privilege('public.passkey_step_up','totp_id','INSERT')`
	var compatible bool
	// The runtime login cannot read schema_migrations, so match the method check to the source column.
	// 运行角色不能读取迁移版本表，按会话来源列核对登录方式约束。
	if err := pool.QueryRow(ctx, query, "public", true, nil, false).Scan(&compatible); err != nil || !compatible {
		return errors.New("cannot verify TOTP schema 000023; run migrate up and check permissions before starting the API")
	}
	return nil
}
