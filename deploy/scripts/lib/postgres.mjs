import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseEnvFile, restrictPermissions } from "./env.mjs";

function parseDatabaseURL(rawUrl, label) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`${label} is not a valid PostgreSQL URL`);
  }
  const dbName = parsed.pathname.replace(/^\/+/, "");
  const role = decodeURIComponent(parsed.username);
  const password = decodeURIComponent(parsed.password);
  if (!dbName || !role || !password) {
    throw new Error(`${label} must include username, password, and database name`);
  }
  return { dbName, role, password };
}

function assertSafeIdentifier(value, label) {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(value)) {
    throw new Error(`Unsafe PostgreSQL identifier for ${label}: ${value}`);
  }
}

function escapeSqlLiteral(value) {
  return value.replaceAll("'", "''");
}

function runDockerExec(args, input = undefined, binaryStdout = false) {
  const res = spawnSync("docker", args, {
    input,
    encoding: binaryStdout ? undefined : "utf8",
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (res.error || res.status !== 0) {
    const stderr = binaryStdout ? res.stderr?.toString("utf8") : res.stderr;
    throw new Error(`docker ${args[0]} failed: ${stderr || res.error?.message}`);
  }
  return res.stdout;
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
    return;
  }
  runDockerExec(["network", "create", "--driver", "bridge", networkName]);
  console.log(`Created dedicated Docker network ${networkName}`);
}

// Idempotently provisions an isolated database and least-privilege migrator/app roles on an existing PostgreSQL container.
// 在既有 PostgreSQL 容器上幂等初始化独立数据库及分离的迁移/运行角色，不破坏既有数据库。
export function initPostgresDatabase(deployDir, envFiles, options) {
  const merged = {};
  for (const file of envFiles) Object.assign(merged, parseEnvFile(file));
  if (!merged.MIGRATE_DATABASE_URL || !merged.API_DATABASE_URL) {
    throw new Error("Both MIGRATE_DATABASE_URL and API_DATABASE_URL are required for pg-init");
  }
  const migrator = parseDatabaseURL(merged.MIGRATE_DATABASE_URL, "MIGRATE_DATABASE_URL");
  const app = parseDatabaseURL(merged.API_DATABASE_URL, "API_DATABASE_URL");
  if (migrator.dbName !== app.dbName) {
    throw new Error("MIGRATE_DATABASE_URL and API_DATABASE_URL must target the same database");
  }
  if (migrator.role === app.role) {
    throw new Error("Migration role and runtime app role must be distinct");
  }
  assertSafeIdentifier(migrator.dbName, "database");
  assertSafeIdentifier(migrator.role, "migrator role");
  assertSafeIdentifier(app.role, "app role");

  const network = merged.POSTGRES_NETWORK || "xca_net";
  ensureNetwork(network);

  if (options.backupComposeFile) {
    const src = resolve(options.backupComposeFile);
    if (!existsSync(src)) throw new Error(`Compose file to backup not found: ${src}`);
    const stamp = new Date().toISOString().replaceAll(/[:.]/g, "-");
    const dst = `${src}.bak-${stamp}`;
    copyFileSync(src, dst);
    console.log(`Backed up PostgreSQL compose configuration to ${dst}`);
  }

  const container = options.container || "postgresql_18_xca-postgresql_18_xca-1";
  const adminUser = options.adminUser || "postgres";
  const template = readFileSync(resolve(deployDir, "postgres/init-db.sql.template"), "utf8");
  const sql = template
    .replaceAll("__DB_NAME__", migrator.dbName)
    .replaceAll("__MIGRATOR_ROLE__", migrator.role)
    .replaceAll("__MIGRATOR_PASSWORD__", escapeSqlLiteral(migrator.password))
    .replaceAll("__APP_ROLE__", app.role)
    .replaceAll("__APP_PASSWORD__", escapeSqlLiteral(app.password));

  runDockerExec(
    ["exec", "-u", adminUser, "-i", container, "psql", "-U", adminUser, "-v", "ON_ERROR_STOP=1"],
    sql,
  );
  console.log(
    `Provisioned database ${migrator.dbName} with separated roles (${migrator.role} DDL, ${app.role} DML-only) in ${container}`,
  );
}

// Creates a custom-format logical dump of the target database with 0600 permissions and SHA-256 digest.
// 生成目标数据库的自定义格式逻辑备份（0600 权限），并输出 SHA-256 校验值。
export function backupDatabase(envFiles, options) {
  const merged = {};
  for (const file of envFiles) Object.assign(merged, parseEnvFile(file));
  const target = parseDatabaseURL(
    merged.MIGRATE_DATABASE_URL || merged.API_DATABASE_URL,
    "DATABASE_URL",
  );
  const container = options.container || "postgresql_18_xca-postgresql_18_xca-1";
  const adminUser = options.adminUser || "postgres";
  const outPath = resolve(options.out);
  mkdirSync(dirname(outPath), { recursive: true });

  const dump = runDockerExec(
    [
      "exec",
      "-u",
      adminUser,
      container,
      "pg_dump",
      "-U",
      adminUser,
      "-Fc",
      "--no-owner",
      "--no-privileges",
      target.dbName,
    ],
    undefined,
    true,
  );
  writeFileSync(outPath, dump, { mode: 0o600 });
  restrictPermissions(outPath, 0o600);
  const sha256 = createHash("sha256").update(dump).digest("hex");
  console.log(`Backup written to ${outPath} (${dump.length} bytes, sha256=${sha256})`);
}

// Restores a custom-format logical dump into the target database when --confirm is explicitly passed.
// 仅在显式提供 --confirm 时，将逻辑备份恢复至目标数据库。
export function restoreDatabase(envFiles, options) {
  if (!options.confirm) {
    throw new Error("Database restore is destructive; pass --confirm to proceed");
  }
  const merged = {};
  for (const file of envFiles) Object.assign(merged, parseEnvFile(file));
  const target = parseDatabaseURL(
    merged.MIGRATE_DATABASE_URL || merged.API_DATABASE_URL,
    "DATABASE_URL",
  );
  const container = options.container || "postgresql_18_xca-postgresql_18_xca-1";
  const adminUser = options.adminUser || "postgres";
  const inPath = resolve(options.in);
  if (!existsSync(inPath)) throw new Error(`Backup dump file not found: ${inPath}`);

  const dumpBytes = readFileSync(inPath);
  runDockerExec(
    [
      "exec",
      "-u",
      adminUser,
      "-i",
      container,
      "pg_restore",
      "-U",
      adminUser,
      "-d",
      target.dbName,
      "--clean",
      "--if-exists",
      "--no-owner",
      "--no-privileges",
    ],
    dumpBytes,
  );
  console.log(`Restored ${inPath} into database ${target.dbName} on ${container}`);
}
