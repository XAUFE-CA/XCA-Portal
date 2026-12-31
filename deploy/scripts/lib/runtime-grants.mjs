const purgeTrash = "gallery.purge_trash()";
const purgeProject = "gallery.purge_project(uuid,uuid,text)";
const adminPurge = "gallery.admin_purge_project(uuid,text)";

function restrictedFunction(signature, available, returnsIDs) {
  const fn = `to_regprocedure('${signature}')`;
  if (!available) return `${fn} IS NULL`;
  return `EXISTS (SELECT FROM pg_proc p WHERE oid=${fn} AND prokind='f' AND prosecdef
    AND proretset=${returnsIDs} AND prorettype='${returnsIDs ? "uuid" : "void"}'::regtype
    AND proowner=(SELECT relowner FROM pg_class WHERE oid=to_regclass('gallery.author_actions'))
    AND proconfig=ARRAY['search_path=pg_catalog, pg_temp']
    AND NOT EXISTS (SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) WHERE grantee=0))`;
}

function adminPurgeChecks(version) {
  if (version < 24)
    return `to_regclass('gallery.admin_purges') IS NULL
      AND NOT EXISTS (SELECT FROM public.roles WHERE id='content_admin')
      AND NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid=to_regclass('public.invitations')
        AND attname='approval_content_id' AND NOT attisdropped)
      AND NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid=to_regclass('gallery.reviews')
        AND attname='event_id' AND NOT attisdropped)
      AND NOT EXISTS (SELECT FROM public.permissions WHERE id IN ('gallery.purge','gallery.audit.read'))`;
  return `EXISTS (SELECT FROM pg_class t WHERE t.oid=to_regclass('gallery.admin_purges') AND relkind='r'
      AND relowner=(SELECT relowner FROM pg_class WHERE oid=to_regclass('gallery.author_actions')))
    AND (SELECT count(*)=4 FROM pg_attribute WHERE attrelid=to_regclass('gallery.admin_purges')
      AND NOT attisdropped AND attnotnull AND (attname,atttypid) IN (
        ('project_id','uuid'::regtype), ('actor_id','uuid'::regtype),
        ('reason','text'::regtype), ('purged_at','timestamptz'::regtype)))
    AND (SELECT count(*)=20 FROM public.permissions)
    AND (SELECT count(*)=20 FROM public.role_permissions)
    AND (SELECT count(*)=3 AND bool_and(rp.role_id='content_admin' AND r.requires_active_member AND r.web_delegable
      AND p.id IN ('gallery.review','gallery.purge','gallery.audit.read')) FROM public.role_permissions rp
      JOIN public.permissions p ON p.id=rp.permission_id JOIN public.roles r ON r.id=rp.role_id
      WHERE rp.role_id='content_admin' OR p.id IN ('gallery.review','gallery.purge','gallery.audit.read'))
    AND (SELECT count(*)=2 FROM pg_constraint WHERE (conrelid,conname) IN (
      (to_regclass('public.permissions'),'permissions_id_check'),
      (to_regclass('public.role_permissions'),'role_permissions_check'))
      AND convalidated AND conenforced AND strpos(pg_get_expr(conbin,conrelid),'''gallery.audit.read''')>0)
    AND EXISTS (SELECT FROM pg_attribute a JOIN pg_constraint k ON k.conrelid=a.attrelid AND k.conkey=ARRAY[a.attnum]
      JOIN pg_attribute id ON id.attrelid=k.confrelid AND k.confkey=ARRAY[id.attnum]
      WHERE a.attrelid=to_regclass('public.invitations') AND a.attname='approval_content_id'
      AND a.atttypid='uuid'::regtype AND NOT a.attnotnull AND NOT a.atthasdef AND NOT a.attisdropped
      AND id.attrelid=to_regclass('public.role_assignments') AND id.attname='id'
      AND k.contype='f' AND k.convalidated AND k.conenforced AND NOT k.condeferrable
      AND k.confdeltype='a' AND k.confupdtype='a')
    AND EXISTS (SELECT FROM pg_constraint WHERE conrelid=to_regclass('public.passkey_step_up')
      AND conname='passkey_step_up_intent' AND convalidated AND conenforced
      AND strpos(pg_get_expr(conbin,conrelid),'''gallery_purge''') BETWEEN 1
        AND strpos(pg_get_expr(conbin,conrelid),'NOT verified_by_otp'))`;
}

const auditTrails = `(SELECT count(*)=3 FROM (VALUES
    ('reviews','reviewed_at'), ('author_actions','acted_at'), ('admin_purges','purged_at')
  ) s(relname,stamp) JOIN pg_class t ON t.relnamespace=to_regnamespace('gallery')
    AND t.relname=s.relname AND t.relkind='r'
  JOIN pg_attribute e ON e.attrelid=t.oid AND e.attname='event_id' AND NOT e.attisdropped
  JOIN pg_attrdef d ON d.adrelid=t.oid AND d.adnum=e.attnum
  JOIN pg_attribute a ON a.attrelid=t.oid AND a.attname=s.stamp AND NOT a.attisdropped
  JOIN pg_index i ON i.indrelid=t.oid AND i.indexrelid=to_regclass('gallery.'||s.relname||'_cursor')
  WHERE e.atttypid='uuid'::regtype AND e.attnotnull AND pg_get_expr(d.adbin,d.adrelid)='gen_random_uuid()'
    AND a.atttypid='timestamptz'::regtype AND a.attnotnull
    AND i.indisunique AND i.indisvalid AND i.indisready AND i.indimmediate AND i.indpred IS NULL
    AND i.indnatts=2 AND i.indnkeyatts=2 AND i.indkey[0]=a.attnum AND i.indkey[1]=e.attnum
    AND i.indoption[0]=3 AND i.indoption[1]=3
    AND NOT EXISTS (SELECT FROM aclexplode(t.relacl) WHERE grantee=0 OR (grantee<>t.relowner
      AND (is_grantable OR privilege_type NOT IN ('SELECT','INSERT'))))
    AND NOT EXISTS (SELECT FROM pg_attribute c, LATERAL aclexplode(c.attacl)
      WHERE c.attrelid=t.oid AND (grantee=0 OR (grantee<>t.relowner
        AND (is_grantable OR privilege_type NOT IN ('SELECT','INSERT'))))))`;

export function galleryPurgeChecks(version) {
  const functions = `${restrictedFunction(purgeTrash, version >= 24, false)}
    AND ${restrictedFunction(purgeProject, version >= 24, true)}
    AND ${restrictedFunction(adminPurge, version >= 24, true)}
    AND ${adminPurgeChecks(version)}`;
  if (version < 24) return functions;
  return `${functions}
    AND ${auditTrails}
    AND strpos(pg_get_functiondef(to_regprocedure('${purgeTrash}')),'''auto_purge''')>0
    AND (SELECT count(*)=1 AND bool_and(conname='author_actions_action_check' AND convalidated AND conenforced
      AND pg_get_expr(conbin,conrelid)=$rule$(action = ANY (ARRAY['trash'::text, 'restore'::text, 'cancel_submission'::text, 'purge'::text, 'auto_purge'::text]))$rule$)
      FROM pg_constraint WHERE conrelid=to_regclass('gallery.author_actions') AND contype='c')`;
}

export const publicFields = `WITH fields AS (
    SELECT c.relname, a.attname FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid
    WHERE c.relnamespace='public'::regnamespace AND c.relkind='r' AND a.attnum>0 AND NOT a.attisdropped
  )`;

const proofRules = `(SELECT conname, convalidated, conenforced, pg_get_expr(conbin,conrelid) AS rule
    FROM pg_constraint k WHERE k.contype='c' AND k.conrelid=to_regclass('public.passkey_step_up')
    AND EXISTS (SELECT FROM pg_attribute a WHERE a.attrelid=k.conrelid AND a.attnum=ANY(k.conkey)
      AND a.attname IN ('purpose','operation_target','verified_by_otp','credential_id','totp_id'))) checks`;

export const withoutOAuth = `to_regclass('public.oauth_flows') IS NULL
    AND to_regclass('public.oauth_bindings') IS NULL
    AND to_regclass('public.oauth_operation_effects') IS NULL
    AND NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid=to_regclass('public.sessions')
      AND attname='oauth_binding_id' AND NOT attisdropped)
    AND NOT EXISTS (SELECT FROM ${proofRules}
      WHERE strpos(rule,'''github_manage''')>0 OR strpos(rule,'''qq_manage''')>0)`;

// Match both PostgreSQL 18 proof rules before applying grants or accepting a restored database.
// 设置权限或接受恢复库前，按 PostgreSQL 18 的表达式核对两项证明约束。
const target = `(operation_target IS NOT NULL) AND ((operation_target COLLATE "C") ~ '^[0-9a-f]{64}$'::text)`;
const oauthStepUp = `(SELECT count(*)=2 AND bool_and(convalidated AND conenforced)
    AND bool_or(conname='passkey_step_up_totp' AND rule=$rule$((totp_id IS NULL) OR ((operation_target IS NOT NULL) AND (credential_id IS NULL) AND (NOT verified_by_otp) AND (purpose <> 'oidc_reauth'::text)))$rule$)
    AND bool_or(conname='passkey_step_up_intent' AND rule=(
      $rule$(((purpose = ANY (ARRAY['oidc_reauth'::text, 'activity_checkin'::text, 'rbac_full_admin'::text, 'invitation_full_admin'::text, 'gallery_purge'::text]))$rule$
      || $rule$ AND (NOT verified_by_otp) AND ${target})$rule$
      || $rule$ OR ((purpose = ANY (ARRAY['register'::text, 'revoke'::text])) AND (operation_target IS NULL) AND (NOT verified_by_otp))$rule$
      || $rule$ OR ((purpose = ANY (ARRAY['rbac_grant'::text, 'rbac_revoke'::text, 'membership_status'::text, 'invitation_create'::text, 'invitation_revoke'::text, $rule$
      || $rule$'activity_cancel'::text, 'activity_archive'::text, 'activity_organizer'::text, 'activity_attendance_override'::text, 'github_manage'::text, 'qq_manage'::text$rule$
      || $rule$])) AND ${target} AND ((NOT verified_by_otp) OR (credential_id IS NULL))))$rule$))
    FROM ${proofRules})`;

// Check both sides of the provider boundary before restoring API privileges.
// 恢复 API 权限前，核对绑定和授权流程各自的身份约束。
const oauthIdentities = `(SELECT count(*)=2 AND bool_and(convalidated AND conenforced)
    AND bool_or(conrelid=to_regclass('public.oauth_bindings') AND rule=(
      $rule$(((provider = 'github'::text) AND (namespace = 'github.com'::text) AND (subject ~ '^[1-9][0-9]{0,19}$'::text))$rule$
      || $rule$ OR ((provider = 'qq'::text) AND ((namespace COLLATE "C") ~ '^[1-9][0-9]{0,19}$'::text) AND (subject ~ '^[0-9A-Fa-f]{32}$'::text)))$rule$))
    AND bool_or(conrelid=to_regclass('public.oauth_flows') AND rule=(
      $rule$(((provider = 'github'::text) AND ((subject IS NULL) OR (subject ~ '^[1-9][0-9]{0,19}$'::text)))$rule$
      || $rule$ OR ((provider = 'qq'::text) AND ((client_id COLLATE "C") ~ '^[1-9][0-9]{0,19}$'::text) AND ((subject IS NULL) OR (subject ~ '^[0-9A-Fa-f]{32}$'::text))))$rule$))
    FROM (SELECT conrelid, convalidated, conenforced, pg_get_expr(conbin,conrelid) AS rule
      FROM pg_constraint k WHERE contype='c'
      AND conrelid IN (to_regclass('public.oauth_bindings'),to_regclass('public.oauth_flows'))
      AND EXISTS (SELECT FROM pg_attribute a WHERE a.attrelid=k.conrelid AND a.attnum=ANY(k.conkey)
        AND a.attname IN ('provider','namespace'))) checks)`;

export function oauthChecks(version) {
  const enabled = version >= 25;
  const methods = ["email_otp", "passkey"];
  if (version >= 23) methods.push("totp");
  if (enabled) methods.push("oauth_github", "oauth_qq");
  const kinds = ["verify", "logout", "abandon", "passkey_manage"];
  if (enabled) kinds.push("oauth_manage");
  const check = (table, column, allowed) =>
    `(SELECT count(*)=1 AND bool_and(k.convalidated AND k.conenforced AND k.conname='${table}_${column}_check'
      AND pg_get_expr(k.conbin,k.conrelid)=$rule$(${column} = ANY (ARRAY['${allowed.join("'::text, '")}'::text]))$rule$)
      FROM pg_constraint k JOIN pg_attribute a ON a.attrelid=k.conrelid AND k.conkey=ARRAY[a.attnum]
      WHERE k.contype='c' AND k.conrelid=to_regclass('public.${table}') AND a.attname='${column}')`;
  const common = `${check("sessions", "authentication_method", methods)}
    AND ${check("auth_operations", "kind", kinds)}`;
  if (!enabled) return `${common} AND ${withoutOAuth}`;
  return `${common}
    AND ${oauthStepUp}
    AND ${oauthIdentities}
    AND EXISTS (SELECT FROM fields WHERE relname='sessions' AND attname='oauth_binding_id')
    AND (SELECT count(*)=25 FROM fields WHERE
      (relname='oauth_bindings' AND attname IN ('id','user_id','provider','namespace','subject','created_at','last_used_at','authentication_method'))
      OR (relname='oauth_flows' AND attname IN ('state_digest','browser_digest','provider','client_id','redirect_uri','user_id',
        'session_id','created_at','expires_at','claimed','result_digest','subject','binding_id'))
      OR (relname='oauth_operation_effects' AND attname IN ('operation_id','actor_session_digest','binding_id','effect')))
    AND EXISTS (SELECT FROM pg_attribute WHERE attrelid=to_regclass('public.oauth_flows')
      AND attname='provider' AND atttypid='text'::regtype AND attnotnull AND NOT attisdropped)
    AND EXISTS (SELECT FROM pg_attribute a JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
      WHERE a.attrelid=to_regclass('public.oauth_bindings') AND a.attname='authentication_method'
      AND a.attnotnull AND a.attgenerated='s' AND pg_get_expr(d.adbin,d.adrelid)=$rule$('oauth_'::text || provider)$rule$)
    AND EXISTS (SELECT FROM pg_attribute a JOIN pg_constraint k ON k.conrelid=a.attrelid
      WHERE a.attrelid=to_regclass('public.sessions') AND a.attname='oauth_binding_id' AND NOT a.attisdropped
      AND a.atttypid='uuid'::regtype AND NOT a.attnotnull AND NOT a.atthasdef AND k.contype='f'
      AND k.confrelid=to_regclass('public.oauth_bindings') AND k.confdeltype='n' AND k.confdelsetcols=ARRAY[a.attnum]
      AND k.convalidated AND k.conenforced AND NOT k.condeferrable
      AND ARRAY(SELECT attname FROM pg_attribute WHERE attrelid=k.conrelid AND attnum=ANY(k.conkey)
        ORDER BY array_position(k.conkey,attnum))=ARRAY['oauth_binding_id','user_id','authentication_method']::name[]
      AND ARRAY(SELECT attname FROM pg_attribute WHERE attrelid=k.confrelid AND attnum=ANY(k.confkey)
        ORDER BY array_position(k.confkey,attnum))=ARRAY['id','user_id','authentication_method']::name[])
    AND (SELECT count(*)=5 FROM pg_constraint WHERE convalidated AND conenforced AND NOT condeferrable AND contype='u'
      AND (conrelid,pg_get_constraintdef(oid)) IN (
        (to_regclass('public.oauth_bindings'),'UNIQUE (provider, namespace, subject)'),
        (to_regclass('public.oauth_bindings'),'UNIQUE (user_id, provider)'),
        (to_regclass('public.oauth_bindings'),'UNIQUE (id, user_id, authentication_method)'),
        (to_regclass('public.oauth_flows'),'UNIQUE (browser_digest)'),
        (to_regclass('public.oauth_flows'),'UNIQUE (result_digest)')))`;
}

// Compare effective privileges, including those inherited through PUBLIC or another role.
// 比对实际生效的权限，包含从 PUBLIC 或其他角色继承的权限。
export function runtimeGrants(role, version) {
  const tables = [
    ["gallery.projects", version >= 24 ? ["status", "purge_at"] : ["status"], false],
    ["gallery.reviews", [], false],
  ];
  if (version >= 21)
    tables.push(
      ["media.images", ["state", "content_type", "width", "height", "bytes", "expires_at"], false],
      ["media.deletions", [], true],
      ["media.quotas", [], true],
    );
  const checks = [
    "rolcanlogin AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)",
    "NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid)",
    "NOT has_database_privilege(r.oid,current_database(),'CREATE')",
    "NOT has_table_privilege(r.oid,'public.schema_migrations','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')",
    "NOT has_any_column_privilege(r.oid,'public.schema_migrations','SELECT,INSERT,UPDATE,REFERENCES')",
    "NOT has_schema_privilege(r.oid,'public','CREATE')",
  ];
  if (version >= 23) {
    tables.push(["public.totp_credentials", [], true]);
    checks.push(
      "has_column_privilege(r.oid,'public.passkey_step_up','totp_id','SELECT')",
      "has_column_privilege(r.oid,'public.passkey_step_up','totp_id','INSERT')",
    );
  }
  if (version >= 24) {
    tables.push(
      ["gallery.author_actions", [], false],
      ["gallery.admin_purges", [], false],
      ["public.invitations", ["active_slot", "used_at", "revoked_at", "user_id"], false],
      [
        "public.role_assignments",
        ["revoked_at", "revoked_by", "revoke_operator", "revoke_source", "revoke_reason"],
        false,
      ],
    );
    checks.push(
      `has_function_privilege(r.oid,'${purgeTrash}','EXECUTE')`,
      `has_function_privilege(r.oid,'${purgeProject}','EXECUTE')`,
      `has_function_privilege(r.oid,'${adminPurge}','EXECUTE')`,
    );
  }
  if (version >= 25) {
    tables.push(
      ["public.oauth_bindings", [], true],
      ["public.oauth_flows", [], true],
      ["public.oauth_operation_effects", [], false],
    );
    checks.push(
      "has_column_privilege(r.oid,'public.sessions','oauth_binding_id','SELECT')",
      "has_column_privilege(r.oid,'public.sessions','oauth_binding_id','INSERT')",
      "has_column_privilege(r.oid,'public.sessions','revoked_at','UPDATE')",
      "has_column_privilege(r.oid,'public.sessions','authentication_method','UPDATE')",
      "NOT has_column_privilege(r.oid,'public.sessions','oauth_binding_id','UPDATE,REFERENCES')",
      "NOT has_table_privilege(r.oid,'public.sessions','TRUNCATE,TRIGGER,MAINTAIN')",
    );
  }
  for (const schema of version >= 21 ? ["gallery", "media"] : ["gallery"]) {
    checks.push(
      `has_schema_privilege(r.oid,'${schema}','USAGE') AND NOT has_schema_privilege(r.oid,'${schema}','CREATE')`,
    );
  }
  for (const [name, columns, full] of tables) {
    const table = `'${name}'::regclass`;
    checks.push(
      `has_table_privilege(r.oid,${table},'SELECT') AND has_table_privilege(r.oid,${table},'INSERT')`,
      `has_table_privilege(r.oid,${table},'DELETE')=${full} AND has_table_privilege(r.oid,${table},'UPDATE')=${full}`,
      `NOT has_table_privilege(r.oid,${table},'TRUNCATE,TRIGGER,REFERENCES,MAINTAIN')`,
      `NOT has_any_column_privilege(r.oid,${table},'REFERENCES')`,
    );
    if (!full) {
      const expected = columns.length ? `attname IN ('${columns.join("','")}')` : "false";
      checks.push(`NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid=${table} AND attnum>0 AND NOT attisdropped
 AND has_column_privilege(r.oid,${table},attnum,'UPDATE')<>(${expected}))`);
    }
  }
  if (version >= 21)
    checks.push(
      "has_column_privilege(r.oid,'public.activities','cover_image_id','UPDATE')",
      "has_column_privilege(r.oid,'public.activities','cover_image_id','INSERT')",
    );
  return `SELECT ${checks.join("\n AND ")} FROM pg_roles r WHERE r.rolname='${role}'`;
}
