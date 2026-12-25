import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import * as db from "../../deploy/scripts/lib/database.mjs";
import { buildSanitizedDockerEnv, writeSecretFile } from "../../deploy/scripts/lib/env.mjs";
import { checkMedia, createMedia, helper } from "../../deploy/scripts/lib/media.mjs";
import { archiveMedia } from "../../deploy/scripts/lib/media-archive.mjs";
import { restoreDatabase } from "../../deploy/scripts/lib/postgres.mjs";

const root = mkdtempSync(join(tmpdir(), "xca-covers-"));
const image = readFileSync("backend/compose.test.yaml", "utf8").match(
  /image: (postgres:\S+@sha256:[a-f0-9]{64})/,
)[1];
const docker = (args, input) =>
  execFileSync("docker", args, {
    input,
    encoding: "utf8",
    windowsHide: true,
    env: buildSanitizedDockerEnv(),
    timeout: 120000,
  }).trim();
const dsn = (role) =>
  `postgres://${role}:fixture@db:5432/portal?sslmode=verify-full&sslrootcert=/ca.crt`;
const created = [];
function sql(ctx, stmt, database = "portal") {
  return docker(
    [
      "exec",
      "-i",
      ctx.options.container,
      "psql",
      "-XAtq",
      "-v",
      "ON_ERROR_STOP=1",
      "-U",
      "postgres",
      "-d",
      database,
    ],
    stmt,
  );
}
async function isolated() {
  const name = `xca-restore-${randomUUID()}`;
  const label = `net.xcac.restore=${name}`;
  const volume = `${name}_pg`;
  docker(["volume", "create", "--label", label, volume]);
  const id = docker([
    "run",
    "--pull",
    "never",
    "--network",
    "none",
    "--detach",
    "--label",
    label,
    "--mount",
    `type=volume,src=${volume},dst=/var/lib/postgresql`,
    "-e",
    "POSTGRES_HOST_AUTH_METHOD=trust",
    image,
  ]);
  created.push({ id, name });
  const env = {
    COMPOSE_PROJECT_NAME: name,
    API_DATABASE_URL: dsn("runtime"),
    MIGRATE_DATABASE_URL: dsn("migrator"),
  };
  const ctx = {
    env,
    options: { container: id },
    run: (_, args) => docker(args),
    db,
    record: { id: randomUUID(), previousSchema: 22 },
    minBytes: 1048576,
  };
  for (let i = 0; i < 60; i++) {
    if (
      docker(["exec", id, "sh", "-c", "pg_isready -h 127.0.0.1 -U postgres || true"]).includes(
        "accepting connections",
      )
    )
      break;
    await pause(500);
  }
  sql(
    ctx,
    "CREATE ROLE runtime LOGIN; CREATE ROLE migrator LOGIN; CREATE DATABASE portal OWNER migrator;",
    "postgres",
  );
  return ctx;
}

function migrate(ctx) {
  const source = join(root, "migrate.go");
  writeFileSync(
    source,
    `package main
import ("os"; "github.com/XAUFE-CA/XCA-Portal/backend/migrations")
func main(){
 dsn:="postgres://migrator@127.0.0.1:5432/portal?sslmode=disable"
 if os.Args[1]=="20" {if err:=migrations.MigrateTo(dsn,20);err!=nil{panic(err)}} else if err:=migrations.Up(dsn);err!=nil{panic(err)}
}`,
  );
  const binary = join(root, "migrate");
  execFileSync("go", ["build", "-mod=readonly", "-tags=integration", "-o", binary, source], {
    cwd: "backend",
    windowsHide: true,
    env: {
      ...process.env,
      CGO_ENABLED: "0",
      GOOS: "linux",
      GOARCH: docker(["image", "inspect", "--format", "{{.Architecture}}", image]),
    },
  });
  const container = ctx.options.container;
  docker(["cp", binary, `${container}:/tmp/migrate`]);
  docker(["exec", container, "chmod", "755", "/tmp/migrate"]);
  const run = (version) => docker(["exec", "-u", "postgres", container, "/tmp/migrate", version]);
  sql(
    ctx,
    `ALTER DATABASE portal SET gallery.app_role TO 'runtime';
 CREATE TABLE schema_migrations(version bigint PRIMARY KEY,dirty boolean NOT NULL);
 ALTER TABLE schema_migrations OWNER TO migrator;
 ALTER DEFAULT PRIVILEGES FOR ROLE migrator IN SCHEMA public GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO runtime;`,
  );
  db.checkMigration(ctx, 0, true, 22);
  run("20");
  sql(ctx, "GRANT UPDATE ON gallery.projects TO runtime;");
  assert.throws(() => db.checkMigration(ctx, 20, true, 22), /runtime role privileges/);
  sql(
    ctx,
    "REVOKE UPDATE ON gallery.projects FROM runtime; GRANT UPDATE (status) ON gallery.projects TO runtime;",
  );
  db.checkMigration(ctx, 20, true, 22);
  createMedia(ctx);
  checkMedia(ctx, { write: true, empty: true });
  run("22");
  db.checkMigration(ctx, 22, true);
}

async function drill() {
  const source = await isolated();
  migrate(source);
  const key = randomUUID();
  // The fixture is a 16 × 9 grayscale WebP from the same encoder as the Go API.
  // 样本是用 Go API 同款编码器生成的 16 × 9 灰度 WebP。
  const webp = "UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoQAAkAAQAcCAAwOYAA/v36wAA=";
  const size = Buffer.from(webp, "base64").length;
  sql(
    source,
    `INSERT INTO users(email,login_name,display_name) VALUES('cover@example.invalid','artist','Artist');
 INSERT INTO media.images(owner_id,upload_id,purpose,input_digest,input_bytes,object_key,state,content_type,width,height,bytes,expires_at)
 SELECT id,gen_random_uuid(),'gallery-thumbnail',decode(repeat('00',32),'hex'),${size},'${key}','ready','image/webp',16,9,${size},now()+interval '1 hour' FROM users;`,
  );
  assert.throws(() => checkMedia(source), /Missing/);
  docker([...helper(source, "write"), `umask 077; base64 -d > /data/images/${key}`], webp);
  const backup = db.backup(source, join(root, "portal.dump"));
  archiveMedia(source, backup);
  assert.equal(backup.media.files, 1);
  const dest = await isolated();
  const config = join(root, "restore.env");
  writeSecretFile(
    config,
    Object.entries(dest.env)
      .map(([k, v]) => `${k}=${v}`)
      .join("\n"),
  );
  const restore = (options) =>
    restoreDatabase([config], {
      ...dest.options,
      in: backup.path,
      confirm: true,
      sha256: backup.sha256,
      pairSha256: backup.pair.sha256,
      ...options,
    });
  assert.throws(() => restore({ pairSha256: "0".repeat(64) }), /checksum/);
  assert.throws(() => restore({ pairSha256: undefined }), /pair/);
  assert.equal(db.readSchema(dest).version, 0);
  const cli = (...args) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [
          "deploy/scripts/deploy.mjs",
          "restore",
          "-c",
          config,
          "--container",
          dest.options.container,
          "--in",
          backup.path,
          "--sha256",
          backup.sha256,
          "--pair-sha256",
          backup.pair.sha256,
          "--json",
          ...args,
        ],
        { encoding: "utf8", windowsHide: true },
      ),
    );
  assert.equal(cli("--dry-run").readOnly, true);
  assert.equal(db.readSchema(dest).version, 0);
  const result = cli("--confirm");
  assert.equal(result.targetSchema, 22);
  assert.equal(result.restored.sourceDeployment, source.record.id);
  assert.equal(
    JSON.parse(
      readFileSync(
        join(root, `.xca-deploy-${dest.env.COMPOSE_PROJECT_NAME}`, `${result.id}.json`),
        "utf8",
      ),
    ).volumeId,
    result.volumeId,
  );
  assert.equal(docker([...helper(dest), `base64 /data/images/${key}`]), webp);
  const functions = `SELECT p.oid::regprocedure::text, p.proowner::regrole,
    has_function_privilege('runtime', p.oid, 'EXECUTE')
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.prokind='f'
    ORDER BY 1`;
  assert.equal(sql(dest, functions), sql(source, functions));
  db.checkMigration(dest, 22, true);
  assert.throws(() => restore({}), /existing media volume|nonempty|empty database/);
  console.log("PASS v20 → v22, private volume, paired backup and isolated restore");
}

function cleanup() {
  for (const { id, name } of created) {
    if (docker(["inspect", "--format", '{{index .Config.Labels "net.xcac.restore"}}', id]) !== name)
      throw new Error("Unexpected fixture owner");
    docker(["rm", "-f", id]);
    for (const suffix of ["_pg", "_media"]) {
      const volume = name + suffix;
      if (docker(["volume", "ls", "-q", "--filter", `name=^${volume}$`]) !== volume) continue;
      const [info] = JSON.parse(docker(["volume", "inspect", volume]));
      const owner = suffix === "_pg" ? "net.xcac.restore" : "com.docker.compose.project";
      if (info.Labels?.[owner] !== name) throw new Error("Unexpected test volume owner");
      docker(["volume", "rm", volume]);
    }
  }
  rmSync(root, { recursive: true, force: true });
}

const failures = [];
try {
  await drill();
} catch (error) {
  failures.push(error);
}
try {
  cleanup();
} catch (error) {
  failures.push(error);
}
if (failures.length) throw new AggregateError(failures, "Media drill or cleanup failed");
