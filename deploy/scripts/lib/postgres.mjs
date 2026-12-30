import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  adminExec,
  assertSafeIdentifier,
  checkRestoredSchema,
  discover,
  MAX_SCHEMA,
  postgresAdmin,
  query,
  readSchema,
  runArchive,
  verifyArchive,
} from "./database.mjs";
import {
  buildSanitizedDockerEnv,
  parseEnvFile,
  parsePostgresURL,
  redactSecrets,
  restrictPermissions,
} from "./env.mjs";
import { privatePath } from "./journal.mjs";
import { checkIsolation, restoreMedia, verifyPair } from "./media-archive.mjs";
import { oauthChecks, publicFields, withoutOAuth } from "./runtime-grants.mjs";

function escapeSqlLiteral(value) {
  return value.replaceAll("'", "''");
}

// Provisioning can precede the database's attachment to the application network.
// 初始化时数据库可能尚未接入应用网络。
function manualAdmin(options, env) {
  let container = options.container || env.DEPLOY_PG_CONTAINER;
  if (!container) {
    const { host } = parsePostgresURL(env.API_DATABASE_URL, "API_DATABASE_URL");
    container = discover({ options, env, run: (_, args) => runDockerExec(args).trim() }, host);
  }
  return postgresAdmin({
    ...options,
    container,
    adminUser: options.adminUser || env.DEPLOY_PG_ADMIN_USER || undefined,
    osUser: options.osUser || env.DEPLOY_PG_OS_USER || undefined,
  });
}

function runDockerExec(args, input = undefined, secrets = []) {
  const res = spawnSync("docker", args, {
    input,
    env: buildSanitizedDockerEnv(),
    encoding: "utf8",
    windowsHide: true,
  });
  if (res.error || res.status !== 0) {
    throw new Error(
      `docker ${args[0]} failed: ${redactSecrets(res.stderr || res.error?.message, secrets)}`,
    );
  }
  return res.stdout;
}

// Inspects the IPv4 subnet assigned to a Docker network for tight pg_hba.conf scoping.
// 查询 Docker 网络实际分配的 IPv4 子网，用于收敛 pg_hba.conf 访问来源。
export function inspectNetworkSubnet(networkName) {
  const res = spawnSync(
    "docker",
    ["network", "inspect", "--format", "{{(index .IPAM.Config 0).Subnet}}", networkName],
    { encoding: "utf8", windowsHide: true },
  );
  if (res.error || res.status !== 0) return "";
  return res.stdout.trim();
}

// Renders a tightly scoped pg_hba.conf replacing template placeholders with the actual DB, roles, and subnet.
// 使用实际数据库、角色与 Docker 子网渲染收敛后的 pg_hba.conf。
export function renderPgHba(
  templateContent,
  { dbName, migratorRole, appRole, xcaSubnet, adminUser = "postgres", osUser = "postgres" },
) {
  assertSafeIdentifier(dbName, "database");
  assertSafeIdentifier(migratorRole, "migrator role");
  assertSafeIdentifier(appRole, "app role");
  assertSafeIdentifier(adminUser, "database admin role");
  if (!xcaSubnet || !/^[0-9a-fA-F:.]+\/\d{1,3}$/.test(xcaSubnet)) {
    throw new Error(`Invalid Docker network subnet for pg_hba.conf: ${xcaSubnet}`);
  }
  return templateContent
    .replaceAll("__DB_NAME__", dbName)
    .replaceAll("__MIGRATOR_ROLE__", migratorRole)
    .replaceAll("__APP_ROLE__", appRole)
    .replaceAll("__XCA_NET_SUBNET__", xcaSubnet)
    .replaceAll("__ADMIN_ROLE__", adminUser)
    .replaceAll("__ADMIN_PEER_OPTIONS__", osUser === adminUser ? "" : " map=xca_container_admin");
}

// Writes a review candidate without replacing an existing HBA file, including symlinks.
// 仅生成访问控制候选文件，不覆盖已有文件或符号链接。
export function writePgHbaCandidate(outPath, rendered) {
  const hbaPath = resolve(outPath);
  mkdirSync(dirname(hbaPath), { recursive: true });
  try {
    writeFileSync(hbaPath, rendered, { encoding: "utf8", mode: 0o640, flag: "wx" });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    throw new Error(
      `Refusing to overwrite existing HBA path ${hbaPath}; choose a fresh candidate path`,
    );
  }
  restrictPermissions(hbaPath, 0o640);
}

// Only the immutable identifiers need UPDATE privilege for SELECT FOR SHARE.
// SELECT FOR SHARE 仅需在不可变标识列上授予 UPDATE 权限。
function runtimeRestrictions(appRole) {
  return `DO $$
DECLARE obj record;
  current_version bigint;
BEGIN
  current_version := (SELECT version FROM public.schema_migrations);
  IF EXISTS (SELECT FROM public.schema_migrations WHERE dirty) OR current_version > ${MAX_SCHEMA} OR
     (${publicFields} SELECT CASE WHEN current_version >= 25 THEN ${oauthChecks(25)}
       ELSE ${withoutOAuth} END) IS NOT TRUE OR
     (coalesce(current_version, 0) >= 23) <> (to_regclass('public.totp_credentials') IS NOT NULL) OR
     (coalesce(current_version, 0) >= 24) <> EXISTS (
       SELECT FROM pg_attribute WHERE attrelid=to_regclass('public.invitations')
         AND attname='approval_content_id' AND NOT attisdropped
     ) OR
     (coalesce(current_version, 0) >= 24) <> EXISTS (
       SELECT FROM pg_attribute WHERE attrelid=to_regclass('gallery.projects')
         AND attname='revision_of' AND NOT attisdropped
     ) THEN
    RAISE EXCEPTION 'Unrecognized PostgreSQL schema';
  END IF;
  IF current_version >= 25 THEN
    REVOKE ALL ON TABLE public.oauth_bindings, public.oauth_flows, public.oauth_operation_effects,
      public.sessions FROM PUBLIC, "${appRole}";
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.oauth_bindings, public.oauth_flows TO "${appRole}";
    GRANT SELECT, INSERT ON public.oauth_operation_effects TO "${appRole}";
    GRANT SELECT, INSERT, DELETE, UPDATE (id, session_digest, user_id, created_at, last_used_at,
      expires_at, revoked_at, otp_verified_at, authentication_method) ON public.sessions TO "${appRole}";
  END IF;
  IF to_regclass('public.invitations') IS NOT NULL THEN
    REVOKE ALL ON TABLE public.invitations FROM PUBLIC, "${appRole}";
    GRANT SELECT, INSERT, UPDATE (active_slot, used_at, revoked_at, user_id)
      ON TABLE public.invitations TO "${appRole}";
  END IF;
   IF to_regclass('public.role_assignments') IS NOT NULL THEN
     REVOKE ALL ON TABLE public.roles, public.permissions, public.role_permissions, public.role_assignments
       FROM PUBLIC, "${appRole}";
     GRANT SELECT, UPDATE (id) ON TABLE public.roles TO "${appRole}";
     GRANT SELECT ON TABLE public.permissions TO "${appRole}";
     GRANT SELECT, UPDATE (role_id) ON TABLE public.role_permissions TO "${appRole}";
     GRANT SELECT, INSERT, UPDATE (revoked_at, revoked_by, revoke_operator, revoke_source, revoke_reason)
       ON TABLE public.role_assignments TO "${appRole}";
   END IF;
  IF to_regclass('public.audit_events') IS NOT NULL THEN
    REVOKE ALL ON TABLE public.audit_events FROM PUBLIC, "${appRole}";
    GRANT SELECT ON TABLE public.audit_events TO "${appRole}";
  END IF;
  IF to_regclass('public.activity_categories') IS NOT NULL THEN
    REVOKE ALL ON TABLE public.activity_categories FROM PUBLIC, "${appRole}";
    GRANT SELECT, INSERT (name_zh, name_en), UPDATE (name_zh, name_en)
      ON TABLE public.activity_categories TO "${appRole}";
  END IF;
  IF to_regclass('public.activity_audit_events') IS NOT NULL THEN
    REVOKE ALL ON TABLE public.activity_audit_events FROM PUBLIC, "${appRole}";
    GRANT SELECT ON TABLE public.activity_audit_events TO "${appRole}";
  END IF;
  IF to_regclass('gallery.projects') IS NOT NULL THEN
    REVOKE ALL ON TABLE gallery.projects, gallery.reviews FROM PUBLIC, "${appRole}";
    GRANT USAGE ON SCHEMA gallery TO "${appRole}";
    GRANT SELECT, INSERT, UPDATE (status) ON gallery.projects TO "${appRole}";
    GRANT SELECT, INSERT ON gallery.reviews TO "${appRole}";
    IF current_version >= 24 THEN
      REVOKE ALL ON TABLE gallery.author_actions FROM PUBLIC, "${appRole}";
      REVOKE ALL ON FUNCTION gallery.purge_trash() FROM PUBLIC, "${appRole}";
      GRANT UPDATE (purge_at) ON gallery.projects TO "${appRole}";
      GRANT SELECT, INSERT ON gallery.author_actions TO "${appRole}";
      GRANT EXECUTE ON FUNCTION gallery.purge_trash() TO "${appRole}";
      REVOKE ALL ON FUNCTION gallery.purge_project(uuid,uuid,text) FROM PUBLIC, "${appRole}";
      GRANT EXECUTE ON FUNCTION gallery.purge_project(uuid,uuid,text) TO "${appRole}";
      REVOKE ALL ON TABLE gallery.admin_purges FROM PUBLIC, "${appRole}";
      REVOKE ALL ON FUNCTION gallery.admin_purge_project(uuid,text) FROM PUBLIC, "${appRole}";
      GRANT SELECT, INSERT ON gallery.admin_purges TO "${appRole}";
      GRANT EXECUTE ON FUNCTION gallery.admin_purge_project(uuid,text) TO "${appRole}";
    END IF;
    IF to_regclass('gallery.access') IS NOT NULL AND EXISTS (
      SELECT FROM public.schema_migrations WHERE version < 20 AND NOT dirty
    ) THEN
      REVOKE ALL ON TABLE gallery.access FROM PUBLIC, "${appRole}";
      GRANT SELECT ON gallery.access TO "${appRole}";
    END IF;
  END IF;
  IF to_regclass('media.images') IS NOT NULL THEN
    REVOKE ALL ON SCHEMA media FROM PUBLIC, "${appRole}";
    REVOKE ALL ON TABLE media.images, media.deletions, media.quotas FROM PUBLIC, "${appRole}";
    GRANT USAGE ON SCHEMA media TO "${appRole}";
    GRANT SELECT, INSERT, UPDATE (state, content_type, width, height, bytes, expires_at)
      ON media.images TO "${appRole}";
    GRANT SELECT, INSERT, UPDATE, DELETE ON media.deletions, media.quotas TO "${appRole}";
  END IF;
  IF to_regclass('public.oidc_provider') IS NOT NULL THEN
    REVOKE ALL ON TABLE public.oidc_provider FROM PUBLIC, "${appRole}";
    GRANT SELECT, UPDATE (singleton) ON TABLE public.oidc_provider TO "${appRole}";
  END IF;
  IF to_regclass('public.oidc_clients') IS NOT NULL THEN
    REVOKE ALL ON TABLE public.oidc_clients, public.oidc_keys, public.oidc_audit
      FROM PUBLIC, "${appRole}";
    GRANT SELECT, UPDATE (id) ON TABLE public.oidc_clients TO "${appRole}";
    GRANT SELECT, UPDATE (kid) ON TABLE public.oidc_keys TO "${appRole}";
    REVOKE ALL ON TABLE public.oidc_requests, public.oidc_grants, public.oidc_sessions,
      public.oidc_codes, public.oidc_tokens, public.oidc_logouts FROM PUBLIC;
    REVOKE ALL ON TABLE public.oidc_outbox FROM PUBLIC, "${appRole}";
    GRANT SELECT, UPDATE, DELETE ON TABLE public.oidc_outbox TO "${appRole}";
  END IF;
  FOR obj IN SELECT p.oid::regprocedure AS fn FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.prokind = 'f' AND (p.prosecdef OR p.proname IN (
      'invitation_guard_preset', 'invitation_preserve_approval', 'invitation_require_membership',
      'invitation_guard_roles', 'invitation_require_roles', 'rbac_guard_assignment', 'rbac_guard_last_full',
      'rbac_end_access', 'rbac_end_account_assignments',
      'activity_categories_preserve_identity', 'activities_validate_categories')) LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, %I', obj.fn, '${appRole}');
  END LOOP;
END $$;`;
}

// Builds post-restore SQL that reassigns all public objects to the migrator role and enforces least-privilege app grants.
// 生成恢复后权限修复 SQL：将 public 下对象归属迁回迁移角色、重授业务表 DML 并撤销 schema_migrations 权限。
export function buildPostRestorePrivilegeSql(dbName, migratorRole, appRole) {
  assertSafeIdentifier(dbName, "database");
  assertSafeIdentifier(migratorRole, "migrator role");
  assertSafeIdentifier(appRole, "app role");
  return [
    "\\set ON_ERROR_STOP on",
    "BEGIN;",
    `ALTER DATABASE "${dbName}" OWNER TO "${migratorRole}";`,
    `ALTER DATABASE "${dbName}" SET gallery.app_role TO '${appRole}';`,
    `REVOKE ALL ON DATABASE "${dbName}" FROM PUBLIC;`,
    `GRANT CONNECT, TEMP ON DATABASE "${dbName}" TO "${migratorRole}";`,
    `GRANT CONNECT ON DATABASE "${dbName}" TO "${appRole}";`,
    `REVOKE CREATE ON SCHEMA public FROM PUBLIC;`,
    `REVOKE ALL ON SCHEMA public FROM "${appRole}";`,
    `GRANT USAGE, CREATE ON SCHEMA public TO "${migratorRole}";`,
    `GRANT USAGE ON SCHEMA public TO "${appRole}";`,
    "DO $$",
    "DECLARE obj record;",
    "BEGIN",
    "  FOR obj IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP",
    `    EXECUTE format('ALTER TABLE public.%I OWNER TO %I', obj.tablename, '${migratorRole}');`,
    "  END LOOP;",
    "  FOR obj IN SELECT sequencename FROM pg_sequences WHERE schemaname = 'public' LOOP",
    `    EXECUTE format('ALTER SEQUENCE public.%I OWNER TO %I', obj.sequencename, '${migratorRole}');`,
    "  END LOOP;",
    "  FOR obj IN SELECT viewname FROM pg_views WHERE schemaname = 'public' LOOP",
    `    EXECUTE format('ALTER VIEW public.%I OWNER TO %I', obj.viewname, '${migratorRole}');`,
    "  END LOOP;",
    "  FOR obj IN SELECT p.oid::regprocedure AS fn FROM pg_proc p",
    "    JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prokind='f'",
    "    AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid='pg_proc'::regclass",
    "      AND d.objid=p.oid AND d.deptype='e') LOOP",
    `    EXECUTE format('ALTER FUNCTION %s OWNER TO %I', obj.fn, '${migratorRole}');`,
    "  END LOOP;",
    "END $$;",
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${appRole}";`,
    `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${appRole}";`,
    "DO $$",
    "BEGIN",
    "  IF to_regclass('gallery.projects') IS NOT NULL THEN",
    `    ALTER SCHEMA gallery OWNER TO "${migratorRole}";`,
    `    ALTER TABLE gallery.projects OWNER TO "${migratorRole}";`,
    `    ALTER TABLE IF EXISTS gallery.access OWNER TO "${migratorRole}";`,
    `    ALTER TABLE gallery.reviews OWNER TO "${migratorRole}";`,
    "    IF EXISTS (SELECT FROM public.schema_migrations WHERE version >= 24 AND NOT dirty) THEN",
    `      ALTER TABLE gallery.author_actions OWNER TO "${migratorRole}";`,
    `      ALTER FUNCTION gallery.purge_trash() OWNER TO "${migratorRole}";`,
    `      ALTER FUNCTION gallery.purge_project(uuid,uuid,text) OWNER TO "${migratorRole}";`,
    `      ALTER TABLE gallery.admin_purges OWNER TO "${migratorRole}";`,
    `      ALTER FUNCTION gallery.admin_purge_project(uuid,text) OWNER TO "${migratorRole}";`,
    "    END IF;",
    "  END IF;",
    "  IF to_regclass('media.images') IS NOT NULL THEN",
    `    ALTER SCHEMA media OWNER TO "${migratorRole}";`,
    `    ALTER TABLE media.images OWNER TO "${migratorRole}";`,
    `    ALTER TABLE media.deletions OWNER TO "${migratorRole}";`,
    `    ALTER TABLE media.quotas OWNER TO "${migratorRole}";`,
    "  END IF;",
    "  IF to_regclass('public.schema_migrations') IS NOT NULL THEN",
    `    EXECUTE format('ALTER TABLE public.schema_migrations OWNER TO %I', '${migratorRole}');`,
    `    EXECUTE format('REVOKE ALL ON TABLE public.schema_migrations FROM PUBLIC, %I', '${appRole}');`,
    `    EXECUTE format('GRANT ALL ON TABLE public.schema_migrations TO %I', '${migratorRole}');`,
    "  END IF;",
    "END $$;",
    runtimeRestrictions(appRole),
    `ALTER DEFAULT PRIVILEGES FOR ROLE "${migratorRole}" IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO "${appRole}";`,
    `ALTER DEFAULT PRIVILEGES FOR ROLE "${migratorRole}" IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO "${appRole}";`,
    "COMMIT;",
  ].join("\n");
}

// Ensures the dedicated XCA Docker network exists without disrupting existing networks.
// 确保独立的 XCA Docker 网络存在，且不影响既有网络配置。
export function ensureNetwork(networkName) {
  const inspect = spawnSync("docker", ["network", "inspect", networkName], {
    encoding: "utf8",
    windowsHide: true,
  });
  if (inspect.status === 0) {
    console.log(`Docker network ${networkName} already exists`);
    return inspectNetworkSubnet(networkName);
  }
  runDockerExec(["network", "create", "--driver", "bridge", networkName]);
  console.log(`Created dedicated Docker network ${networkName}`);
  return inspectNetworkSubnet(networkName);
}

function loadDatabaseRoles(envFiles) {
  const merged = {};
  for (const file of envFiles) Object.assign(merged, parseEnvFile(file));
  if (!merged.MIGRATE_DATABASE_URL || !merged.API_DATABASE_URL) {
    throw new Error("Both MIGRATE_DATABASE_URL and API_DATABASE_URL are required");
  }
  const migrator = parsePostgresURL(merged.MIGRATE_DATABASE_URL, "MIGRATE_DATABASE_URL", true);
  const app = parsePostgresURL(merged.API_DATABASE_URL, "API_DATABASE_URL", true);
  if (migrator.dbName !== app.dbName) {
    throw new Error("MIGRATE_DATABASE_URL and API_DATABASE_URL must target the same database");
  }
  if (migrator.role === app.role) {
    throw new Error("Migration role and runtime app role must be distinct");
  }
  assertSafeIdentifier(migrator.dbName, "database");
  assertSafeIdentifier(migrator.role, "migrator role");
  assertSafeIdentifier(app.role, "app role");
  return { merged, migrator, app };
}

function assertAppDatabase(admin, migrator, app) {
  if (migrator.dbName === admin.adminDatabase || migrator.dbName === "postgres") {
    throw new Error("XCA database must differ from the PostgreSQL management database");
  }
  if ([migrator.role, app.role].includes(admin.adminUser)) {
    throw new Error("XCA application roles must differ from the PostgreSQL admin role");
  }
}

// Idempotently provisions an isolated database and least-privilege migrator/app roles on an existing PostgreSQL container.
// 在既有 PostgreSQL 容器上幂等初始化独立数据库及分离的迁移/运行角色，不破坏既有数据库。
export function initPostgresDatabase(deployDir, envFiles, options) {
  const { merged, migrator, app } = loadDatabaseRoles(envFiles);
  const admin = manualAdmin(options, merged);
  assertAppDatabase(admin, migrator, app);
  if (options.writeHba && existsSync(resolve(options.writeHba))) {
    throw new Error("Refusing to overwrite an existing HBA file; choose a fresh candidate path");
  }
  const network = merged.POSTGRES_NETWORK || "xca_net";
  const subnet = ensureNetwork(network);

  if (options.backupComposeFile) {
    const src = resolve(options.backupComposeFile);
    if (!existsSync(src)) throw new Error(`Compose file to backup not found: ${src}`);
    const stamp = new Date().toISOString().replaceAll(/[:.]/g, "-");
    const dst = `${src}.bak-${stamp}`;
    copyFileSync(src, dst);
    console.log(`Backed up PostgreSQL compose configuration to ${dst}`);
  }

  const template = readFileSync(resolve(deployDir, "postgres/init-db.sql.template"), "utf8");
  const replacements = {
    __DB_NAME__: migrator.dbName,
    __MIGRATOR_ROLE__: migrator.role,
    __MIGRATOR_PASSWORD__: escapeSqlLiteral(migrator.password),
    __APP_ROLE__: app.role,
    __APP_PASSWORD__: escapeSqlLiteral(app.password),
    __RUNTIME_RESTRICTIONS__: runtimeRestrictions(app.role),
  };
  const sql = template.replaceAll(
    /__(?:DB_NAME|MIGRATOR_ROLE|MIGRATOR_PASSWORD|APP_ROLE|APP_PASSWORD|RUNTIME_RESTRICTIONS)__/g,
    (placeholder) => replacements[placeholder],
  );

  runDockerExec([...adminExec(admin, "psql", { input: true }), "-v", "ON_ERROR_STOP=1"], sql, [
    migrator.password,
    app.password,
    escapeSqlLiteral(migrator.password),
    escapeSqlLiteral(app.password),
  ]);

  if (options.writeHba) {
    if (!subnet) throw new Error(`Unable to determine subnet for Docker network ${network}`);
    const hbaTemplate = readFileSync(
      resolve(deployDir, "postgres/pg_hba.tls.conf.example"),
      "utf8",
    );
    const rendered = renderPgHba(hbaTemplate, {
      dbName: migrator.dbName,
      migratorRole: migrator.role,
      appRole: app.role,
      xcaSubnet: subnet,
      adminUser: admin.adminUser,
      osUser: admin.osUser,
    });
    const hbaPath = resolve(options.writeHba);
    writePgHbaCandidate(hbaPath, rendered);
    console.log(`HBA review candidate written to ${hbaPath} (subnet=${subnet}); not applied`);
  }

  console.log(
    `Provisioned database ${migrator.dbName} with separated roles (${migrator.role} DDL, ${app.role} DML-only) in ${admin.container}`,
  );
}

// Verifies archive integrity and checksum before restoring, then reconciles ownership and least-privilege grants.
// 恢复前先验证校验和与归档完整性，恢复后立即修复对象属主、默认权限与业务角色最小权限。
export function restoreDatabase(envFiles, options) {
  if (!options.confirm && !options.dryRun) {
    throw new Error("Pass --confirm for an isolated restore");
  }
  const { merged, migrator, app } = loadDatabaseRoles(envFiles);
  const admin = manualAdmin(options, merged);
  assertAppDatabase(admin, migrator, app);
  const inPath = resolve(options.in);
  if (!existsSync(inPath)) throw new Error(`Backup dump file not found: ${inPath}`);

  const expectedSha = options.sha256;
  if (!/^[0-9a-f]{64}$/.test(expectedSha ?? ""))
    throw new Error("Require --sha256 from the deployment record");
  privatePath(dirname(inPath), true);
  privatePath(inPath);
  const ctx = {
    env: merged,
    options: { ...admin, container: options.container, pairSha256: options.pairSha256 },
    run: (_, args) => runDockerExec(args).trim(),
  };
  checkIsolation(ctx, admin);
  const pair = options.pairSha256 ? verifyPair(ctx, inPath, expectedSha) : null;
  const blank = () => {
    if (
      readSchema(ctx).version !== 0 ||
      query(
        ctx,
        `SELECT to_regclass('public.schema_migrations') IS NULL AND
      NOT EXISTS (SELECT FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend')
      AND (SELECT count(*) FROM pg_roles WHERE rolname IN ('${migrator.role}','${app.role}') AND rolcanlogin
      AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls))=2`,
      ) !== "t"
    )
      throw new Error("Restore requires a new empty database, restricted roles and no clients");
  };
  blank();
  const target = { input: true, database: migrator.dbName, port: migrator.port };
  verifyArchive(
    admin,
    inPath,
    runArchive,
    expectedSha,
    (fd) => {
      checkIsolation(ctx, admin);
      blank();
      if (options.dryRun) return;
      runArchive(
        [
          ...adminExec(admin, "pg_restore", target),
          "--single-transaction",
          "--no-owner",
          "--no-privileges",
          "--exit-on-error",
        ],
        fd,
        null,
      );
    },
    (toc) => {
      if (/\bTABLE media images\b/.test(toc) !== !!pair)
        throw new Error("Missing or unexpected media pair for this archive");
    },
  );

  const restored = {
    path: inPath,
    sha256: expectedSha,
    pairSha256: options.pairSha256,
    sourceDeployment: pair?.manifest.deployment,
    container: admin.container,
  };
  if (options.dryRun) return restored;
  const postSql = buildPostRestorePrivilegeSql(migrator.dbName, migrator.role, app.role);
  runDockerExec([...adminExec(admin, "psql", target), "-v", "ON_ERROR_STOP=1"], postSql, [
    migrator.password,
    app.password,
  ]);
  const version = checkRestoredSchema(ctx);
  if (pair) {
    if (version !== pair.manifest.schema)
      throw new Error("Restored database version disagrees with media pair");
    restoreMedia(ctx, pair);
  } else if (version >= 21) throw new Error("Media pair required");
  return { ...restored, version, volumeId: ctx.volumeId };
}
