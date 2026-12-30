package migrations

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5/pgxpool"
)

const githubSessionRule = `(authentication_method = ANY (ARRAY['email_otp'::text, 'passkey'::text, 'totp'::text, 'oauth_github'::text]))`
const oauthSessionRule = `(authentication_method = ANY (ARRAY['email_otp'::text, 'passkey'::text, 'totp'::text, 'oauth_github'::text, 'oauth_qq'::text]))`

// Match the entire intent so moving a purpose into another factor group also fails the check.
// 核对完整用途约束，防止将用途移到允许其他验证方式的分组。
const oauthIntentRule = `$rule$(((purpose = ANY (ARRAY['oidc_reauth'::text, 'activity_checkin'::text, 'rbac_full_admin'::text, 'invitation_full_admin'::text, 'gallery_purge'::text]))$rule$
	|| $rule$ AND (NOT verified_by_otp) AND (operation_target IS NOT NULL) AND ((operation_target COLLATE "C") ~ '^[0-9a-f]{64}$'::text))$rule$
	|| $rule$ OR ((purpose = ANY (ARRAY['register'::text, 'revoke'::text])) AND (operation_target IS NULL) AND (NOT verified_by_otp))$rule$
	|| $rule$ OR ((purpose = ANY (ARRAY['rbac_grant'::text, 'rbac_revoke'::text, 'membership_status'::text, 'invitation_create'::text, 'invitation_revoke'::text, $rule$
	|| $rule$'activity_cancel'::text, 'activity_archive'::text, 'activity_organizer'::text, 'activity_attendance_override'::text, 'github_manage'::text$rule$
	|| CASE WHEN $3 THEN '' ELSE $rule$, 'qq_manage'::text$rule$ END
	|| $rule$])) AND (operation_target IS NOT NULL) AND ((operation_target COLLATE "C") ~ '^[0-9a-f]{64}$'::text) AND ((NOT verified_by_otp) OR (credential_id IS NULL))))$rule$`

// Only the explicit upgrade may request the GitHub-only signature with $3.
// 只有显式升级才可通过 $3 请求 GitHub 单平台结构指纹。
const oauthStructureFingerprint = `WITH objects AS (
	SELECT oid,relname,relowner,relacl,relname IN ('oauth_bindings','oauth_flows','oauth_operation_effects') AS oauth
	FROM pg_catalog.pg_class WHERE relnamespace=to_regnamespace($1) AND relkind='r' AND NOT relrowsecurity
	AND relname IN ('users','sessions','auth_operations','passkey_step_up','oauth_bindings','oauth_flows','oauth_operation_effects')
), proof_fields AS (
	SELECT a.* FROM objects o JOIN pg_catalog.pg_attribute a ON a.attrelid=o.oid
	WHERE o.relname='passkey_step_up' AND NOT a.attisdropped
	AND a.attname IN ('purpose','operation_target','verified_by_otp','credential_id','totp_id')
), proof_checks AS (
	SELECT k.conname, k.convalidated AND k.conenforced AS active, pg_get_expr(k.conbin,k.conrelid) AS rule
	FROM pg_catalog.pg_constraint k WHERE k.contype='c' AND EXISTS (
		SELECT FROM proof_fields a WHERE a.attrelid=k.conrelid AND a.attnum=ANY(k.conkey))
), fields(rel,col,typ,required,initial) AS (VALUES
	('sessions','oauth_binding_id','uuid',false,NULL),
	('oauth_bindings','id','uuid',true,'gen_random_uuid()'), ('oauth_bindings','user_id','uuid',true,NULL),
	('oauth_bindings','provider','text',true,$rule$'github'::text$rule$),
	('oauth_bindings','namespace','text',true,$rule$'github.com'::text$rule$),
	('oauth_bindings','subject','text',true,NULL),
	('oauth_bindings','created_at','timestamp with time zone',true,'clock_timestamp()'),
	('oauth_bindings','last_used_at','timestamp with time zone',false,NULL),
	('oauth_flows','state_digest','bytea',true,NULL), ('oauth_flows','browser_digest','bytea',true,NULL),
	('oauth_flows','client_id','text',true,NULL), ('oauth_flows','redirect_uri','text',true,NULL),
	('oauth_flows','user_id','uuid',false,NULL), ('oauth_flows','session_id','uuid',false,NULL),
	('oauth_flows','created_at','timestamp with time zone',true,'clock_timestamp()'),
	('oauth_flows','expires_at','timestamp with time zone',true,NULL), ('oauth_flows','claimed','boolean',true,'false'),
	('oauth_flows','result_digest','bytea',false,NULL), ('oauth_flows','subject','text',false,NULL),
	('oauth_flows','binding_id','uuid',false,NULL),
	('oauth_operation_effects','operation_id','uuid',true,NULL), ('oauth_operation_effects','actor_session_digest','bytea',true,NULL),
	('oauth_operation_effects','binding_id','uuid',true,NULL), ('oauth_operation_effects','effect','text',true,NULL)
	UNION ALL SELECT 'oauth_flows','provider','text',true,$rule$'github'::text$rule$ WHERE NOT $3
	UNION ALL SELECT 'oauth_bindings','authentication_method','text',true,$rule$('oauth_'::text || provider)$rule$ WHERE NOT $3
), columns_found AS (
	SELECT o.relname::text AS rel,a.attname::text AS col,format_type(a.atttypid,a.atttypmod),a.attnotnull,
		pg_get_expr(d.adbin,d.adrelid),a.attgenerated,a.attcollation
	FROM objects o JOIN pg_catalog.pg_attribute a ON a.attrelid=o.oid
	LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid=o.oid AND d.adnum=a.attnum
	WHERE a.attnum>0 AND NOT a.attisdropped AND (o.oauth OR (o.relname='sessions' AND a.attname='oauth_binding_id'))
), constraints AS (
	SELECT o.relname::text AS rel,k.* FROM objects o JOIN pg_catalog.pg_constraint k ON k.conrelid=o.oid
	WHERE k.contype IN ('c','f','u','p') AND (o.oauth OR EXISTS (
		SELECT FROM pg_catalog.pg_attribute a WHERE a.attrelid=o.oid AND a.attnum=ANY(k.conkey)
		AND ((o.relname='sessions' AND a.attname IN ('oauth_binding_id','authentication_method'))
		OR (o.relname='auth_operations' AND a.attname='kind'))))
), provider_checks(github_only,rel,rule) AS (VALUES
	(true,'sessions',$rule$` + githubSessionRule + `$rule$),
	(true,'sessions',$rule$((oauth_binding_id IS NULL) OR ((authentication_method IS NOT NULL) AND (authentication_method = 'oauth_github'::text)))$rule$),
	(true,'sessions',$rule$((authentication_method <> 'oauth_github'::text) OR ((otp_verified_at IS NULL) AND ((oauth_binding_id IS NOT NULL) OR (revoked_at IS NOT NULL))))$rule$),
	(true,'oauth_bindings',$rule$(provider = 'github'::text)$rule$),
	(true,'oauth_bindings',$rule$(namespace = 'github.com'::text)$rule$),
	(true,'oauth_bindings',$rule$(subject ~ '^[1-9][0-9]{0,19}$'::text)$rule$),
	(true,'oauth_flows',$rule$(subject ~ '^[1-9][0-9]{0,19}$'::text)$rule$),
	(false,'sessions',$rule$` + oauthSessionRule + `$rule$),
	(false,'sessions',$rule$((oauth_binding_id IS NULL) OR ((authentication_method IS NOT NULL) AND (authentication_method = ANY (ARRAY['oauth_github'::text, 'oauth_qq'::text]))))$rule$),
	(false,'sessions',$rule$((authentication_method <> ALL (ARRAY['oauth_github'::text, 'oauth_qq'::text])) OR ((otp_verified_at IS NULL) AND ((oauth_binding_id IS NOT NULL) OR (revoked_at IS NOT NULL))))$rule$),
	(false,'oauth_bindings',$rule$(((provider = 'github'::text) AND (namespace = 'github.com'::text) AND (subject ~ '^[1-9][0-9]{0,19}$'::text))$rule$
		|| $rule$ OR ((provider = 'qq'::text) AND ((namespace COLLATE "C") ~ '^[1-9][0-9]{0,19}$'::text) AND (subject ~ '^[0-9A-Fa-f]{32}$'::text)))$rule$),
	(false,'oauth_flows',$rule$(((provider = 'github'::text) AND ((subject IS NULL) OR (subject ~ '^[1-9][0-9]{0,19}$'::text)))$rule$
		|| $rule$ OR ((provider = 'qq'::text) AND ((client_id COLLATE "C") ~ '^[1-9][0-9]{0,19}$'::text) AND ((subject IS NULL) OR (subject ~ '^[0-9A-Fa-f]{32}$'::text))))$rule$)
), checks(rel,rule) AS (VALUES
	('oauth_operation_effects','(octet_length(actor_session_digest) = 32)'),
	('oauth_operation_effects',$rule$(effect = ANY (ARRAY['bind'::text, 'unbind'::text]))$rule$),
	('oauth_flows','(octet_length(state_digest) = 32)'), ('oauth_flows','(octet_length(browser_digest) = 32)'),
	('oauth_flows',$rule$(client_id <> ''::text)$rule$), ('oauth_flows',$rule$(redirect_uri <> ''::text)$rule$),
	('oauth_flows','(octet_length(result_digest) = 32)'),
	('oauth_flows',format('((expires_at > created_at) AND (expires_at <= (created_at + %L::interval)))',interval '5 minutes')),
	('oauth_flows','((result_digest IS NULL) OR claimed)'),
	('oauth_flows','((subject IS NOT NULL) = ((result_digest IS NOT NULL) AND (user_id IS NOT NULL)))'),
	('oauth_flows','((binding_id IS NOT NULL) = ((result_digest IS NOT NULL) AND (user_id IS NULL)))')
	UNION ALL SELECT rel,rule FROM provider_checks WHERE github_only=$3
), keys(rel,definition) AS (VALUES
	('oauth_bindings','PRIMARY KEY (id)'), ('oauth_bindings','UNIQUE (provider, namespace, subject)'),
	('oauth_bindings','UNIQUE (user_id, provider)'), ('oauth_flows','PRIMARY KEY (state_digest)'),
	('oauth_flows','UNIQUE (browser_digest)'), ('oauth_flows','UNIQUE (result_digest)'),
	('oauth_operation_effects','PRIMARY KEY (operation_id)')
	UNION ALL SELECT 'oauth_bindings','UNIQUE (id, user_id, authentication_method)' WHERE NOT $3
), links(rel,cols,target,refs,removal,matching) AS (VALUES
	('oauth_bindings',ARRAY['user_id'],'users',ARRAY['id'],'a','s'),
	('sessions',CASE WHEN $3 THEN ARRAY['oauth_binding_id'] ELSE ARRAY['oauth_binding_id','user_id','authentication_method'] END,
		'oauth_bindings',CASE WHEN $3 THEN ARRAY['id'] ELSE ARRAY['id','user_id','authentication_method'] END,'n','s'),
	('oauth_flows',ARRAY['session_id','user_id'],'sessions',ARRAY['id','user_id'],'c','f'),
	('oauth_operation_effects',ARRAY['operation_id'],'auth_operations',ARRAY['id'],'c','s')
), grants AS (
	SELECT o.relname,o.relowner,a.grantee,a.is_grantable,a.privilege_type FROM objects o,LATERAL aclexplode(o.relacl) a
	WHERE o.oauth OR o.relname='sessions'
	UNION ALL
	SELECT o.relname,o.relowner,a.grantee,a.is_grantable,a.privilege_type FROM objects o
	JOIN pg_catalog.pg_attribute c ON c.attrelid=o.oid,LATERAL aclexplode(c.attacl) a
	WHERE o.oauth OR (o.relname='sessions' AND c.attname='oauth_binding_id' AND NOT c.attisdropped)
)
SELECT (SELECT count(*)=2 AND bool_and(convalidated AND conenforced AND NOT condeferrable)
	AND bool_or(conname='auth_operations_kind_check' AND pg_get_expr(conbin,conrelid)=CASE WHEN $2 THEN
		$rule$(kind = ANY (ARRAY['verify'::text, 'logout'::text, 'abandon'::text, 'passkey_manage'::text, 'oauth_manage'::text]))$rule$
		ELSE $rule$(kind = ANY (ARRAY['verify'::text, 'logout'::text, 'abandon'::text, 'passkey_manage'::text]))$rule$ END)
	AND bool_or(pg_get_expr(conbin,conrelid)=$rule$((kind = 'verify'::text) OR (session_digest IS NULL))$rule$)
	FROM constraints WHERE rel='auth_operations' AND contype='c')
AND (SELECT count(*)=2 FROM objects o JOIN pg_catalog.pg_attribute a ON a.attrelid=o.oid
	WHERE o.relname='auth_operations' AND NOT a.attisdropped AND NOT a.atthasdef
	AND ((a.attname='kind' AND a.atttypid='text'::regtype AND a.attnotnull)
	OR (a.attname='session_digest' AND a.atttypid='bytea'::regtype AND NOT a.attnotnull)))
AND CASE WHEN NOT $2 THEN NOT EXISTS (SELECT FROM proof_checks WHERE strpos(rule,'''github_manage''')>0 OR strpos(rule,'''qq_manage''')>0)
ELSE (SELECT count(*)=5 FROM proof_fields WHERE (attname,atttypid,attnotnull) IN (
	('purpose','text'::regtype,true), ('operation_target','text'::regtype,false), ('verified_by_otp','bool'::regtype,true),
	('credential_id','uuid'::regtype,false), ('totp_id','uuid'::regtype,false)))
AND (SELECT count(*)=2 AND bool_and(active)
	AND bool_or(conname='passkey_step_up_totp' AND rule=$rule$` + totpProofRule + `$rule$)
	AND bool_or(conname='passkey_step_up_intent' AND rule=(` + oauthIntentRule + `))
	FROM proof_checks) END
AND CASE WHEN NOT $2 THEN NOT EXISTS (SELECT FROM columns_found) AND NOT EXISTS (
	SELECT FROM pg_catalog.pg_class WHERE relnamespace=to_regnamespace($1)
	AND relname IN ('oauth_bindings','oauth_flows','oauth_operation_effects','oauth_flows_expiry','oauth_flows_session','sessions_oauth_binding'))
ELSE (SELECT count(*) FROM columns_found)=(SELECT count(*) FROM fields)
AND NOT EXISTS (SELECT * FROM fields EXCEPT SELECT rel,col,format_type,attnotnull,pg_get_expr FROM columns_found
	WHERE attgenerated=CASE WHEN col='authentication_method' THEN 's'::"char" ELSE ''::"char" END
	AND (col<>'subject' OR attcollation='pg_catalog."C"'::regcollation)
	AND (col NOT IN ('provider','namespace','client_id','authentication_method') OR attcollation='pg_catalog."default"'::regcollation))
AND NOT EXISTS (SELECT FROM constraints WHERE NOT convalidated OR NOT conenforced OR condeferrable)
AND (SELECT count(*) FROM constraints WHERE contype='c' AND rel<>'auth_operations')=(SELECT count(*) FROM checks)
AND NOT EXISTS (SELECT * FROM checks EXCEPT SELECT rel,pg_get_expr(conbin,conrelid) FROM constraints WHERE contype='c')
AND (SELECT count(*) FROM constraints WHERE contype IN ('p','u'))=(SELECT count(*) FROM keys)
AND NOT EXISTS (SELECT * FROM keys EXCEPT SELECT k.rel,pg_get_constraintdef(k.oid) FROM constraints k
	JOIN pg_catalog.pg_index i ON i.indexrelid=k.conindid WHERE k.contype IN ('p','u')
	AND i.indisvalid AND i.indisready AND i.indisunique AND i.indimmediate AND i.indpred IS NULL)
AND (SELECT count(*) FROM constraints WHERE contype='f')=(SELECT count(*) FROM links)
AND NOT EXISTS (SELECT * FROM links EXCEPT SELECT k.rel,
	ARRAY(SELECT attname::text FROM pg_catalog.pg_attribute WHERE attrelid=k.conrelid AND attnum=ANY(k.conkey) ORDER BY array_position(k.conkey,attnum)),
	t.relname::text,
	ARRAY(SELECT attname::text FROM pg_catalog.pg_attribute WHERE attrelid=k.confrelid AND attnum=ANY(k.confkey) ORDER BY array_position(k.confkey,attnum)),
	k.confdeltype::text,k.confmatchtype::text FROM constraints k JOIN objects t ON t.oid=k.confrelid WHERE k.contype='f' AND k.confupdtype='a'
	AND CASE WHEN k.rel='sessions' AND NOT $3 THEN k.confdelsetcols=ARRAY[k.conkey[1]] ELSE k.confdelsetcols IS NULL END)
AND (SELECT count(*)=3 FROM objects o JOIN pg_catalog.pg_index i ON i.indrelid=o.oid
	JOIN pg_catalog.pg_attribute a ON a.attrelid=o.oid AND a.attnum=i.indkey[0]
	WHERE i.indisvalid AND i.indisready AND NOT i.indisunique AND i.indnatts=1 AND (o.relname,a.attname,i.indexrelid) IN (
		('sessions','oauth_binding_id',to_regclass(format('%I.sessions_oauth_binding',$1))),
		('oauth_flows','session_id',to_regclass(format('%I.oauth_flows_session',$1))),
		('oauth_flows','expires_at',to_regclass(format('%I.oauth_flows_expiry',$1))))
	AND pg_get_expr(i.indpred,i.indrelid) IS NOT DISTINCT FROM CASE WHEN a.attname<>'expires_at' THEN format('(%I IS NOT NULL)',a.attname) END)
AND NOT EXISTS (SELECT FROM grants WHERE grantee<>relowner AND (grantee=0 OR is_grantable
	OR privilege_type NOT IN ('SELECT','INSERT','UPDATE','DELETE') OR (relname='oauth_operation_effects' AND privilege_type IN ('UPDATE','DELETE'))
	OR (relname='sessions' AND privilege_type='UPDATE'))) END`

// CheckOAuthSchema also protects binding management when new OAuth logins are disabled.
// CheckOAuthSchema 在关闭第三方登录后仍核对管理绑定所需的结构与权限。
func CheckOAuthSchema(ctx context.Context, pool *pgxpool.Pool) error {
	const query = oauthStructureFingerprint + ` AND NOT EXISTS (SELECT FROM objects WHERE oauth AND (
		NOT has_table_privilege(oid,'SELECT') OR NOT has_table_privilege(oid,'INSERT') OR
		(relname<>'oauth_operation_effects' AND (NOT has_table_privilege(oid,'UPDATE') OR NOT has_table_privilege(oid,'DELETE'))) OR
		(relowner<>current_user::regrole AND (has_table_privilege(oid,'TRUNCATE,TRIGGER,REFERENCES,MAINTAIN')
			OR has_any_column_privilege(oid,'REFERENCES') OR (relname='oauth_operation_effects'
			AND (has_table_privilege(oid,'DELETE') OR has_any_column_privilege(oid,'UPDATE')))))))
	AND (SELECT has_column_privilege(oid,'oauth_binding_id','SELECT')
		AND has_column_privilege(oid,'oauth_binding_id','INSERT') AND has_column_privilege(oid,'revoked_at','UPDATE')
		AND (relowner=current_user::regrole OR NOT has_column_privilege(oid,'oauth_binding_id','UPDATE,REFERENCES'))
		FROM objects WHERE relname='sessions')
	AND (SELECT has_table_privilege(oid,'SELECT') AND has_table_privilege(oid,'INSERT')
		AND has_table_privilege(oid,'UPDATE') AND has_table_privilege(oid,'DELETE')
		FROM objects WHERE relname='passkey_step_up')`
	var compatible bool
	if err := pool.QueryRow(ctx, query, "public", true, false).Scan(&compatible); err != nil || !compatible {
		return errors.New("cannot verify OAuth schema 000025; run migrate up and check permissions before starting the API")
	}
	return nil
}
