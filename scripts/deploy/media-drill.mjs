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
    record: { id: randomUUID(), previousSchema: db.MAX_SCHEMA },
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
 var err error
 switch os.Args[1] {
 case "20": err=migrations.MigrateTo(dsn,20)
 case "22": err=migrations.MigrateTo(dsn,22)
 case "23": err=migrations.MigrateTo(dsn,23)
 case "24": err=migrations.MigrateTo(dsn,24)
 case "up": err=migrations.Up(dsn)
 case "down": err=migrations.Down(dsn)
 default: panic("unsupported drill version")
 }
 if err!=nil{panic(err)}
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
  db.checkMigration(ctx, 0, true, db.MAX_SCHEMA);
  run("20");
  sql(ctx, "GRANT UPDATE ON gallery.projects TO runtime;");
  assert.throws(() => db.checkMigration(ctx, 20, true, db.MAX_SCHEMA), /runtime role privileges/);
  sql(
    ctx,
    "REVOKE UPDATE ON gallery.projects FROM runtime; GRANT UPDATE (status) ON gallery.projects TO runtime;",
  );
  db.checkMigration(ctx, 20, true, db.MAX_SCHEMA);
  createMedia(ctx);
  checkMedia(ctx, { write: true, empty: true });
  run("22");
  db.checkMigration(ctx, 22, true, 23);
  run("23");
  db.checkMigration(ctx, 23, true, 24);
  sql(ctx, "ALTER TABLE gallery.projects ADD COLUMN revision_of uuid;");
  assert.throws(() => db.checkMigration(ctx, 23, true, 24), /Unrecognized PostgreSQL schema/);
  sql(ctx, "ALTER TABLE gallery.projects DROP COLUMN revision_of;");
  sql(ctx, "REVOKE DELETE ON totp_credentials FROM runtime;");
  assert.throws(() => db.checkMigration(ctx, 23, true), /runtime role privileges/);
  sql(ctx, "GRANT DELETE ON totp_credentials TO runtime;");
  sql(
    ctx,
    `INSERT INTO users(email,login_name,display_name) VALUES('admin@example.invalid','approver','Administrator');
     INSERT INTO memberships(user_id,status,joined_at) SELECT id,'active',now() FROM users;
     INSERT INTO role_assignments(user_id,role_id,scope,grant_source,grant_operator,grant_reason)
       SELECT u.id,r.id,'global','cli','ops','existing roles' FROM users u CROSS JOIN roles r WHERE r.id<>'access_admin';
     INSERT INTO role_assignments(user_id,role_id,scope,grant_source,grant_operator,grant_reason)
       SELECT id,'access_admin','global','cli','ops','existing access' FROM users;
     INSERT INTO gallery.projects(author_id,request_id,content,status)
       SELECT id,gen_random_uuid(),'{}','rejected' FROM users WHERE login_name='approver';
     INSERT INTO gallery.reviews(project_id,reviewer_id,decision,reason)
       SELECT id,author_id,status,'legacy review' FROM gallery.projects WHERE status='rejected';`,
  );
  db.checkMigration(ctx, 23, true, 24);
  run("24");
  db.checkMigration(ctx, 24, true);
  sql(ctx, "DELETE FROM role_permissions WHERE permission_id='gallery.audit.read';");
  assert.throws(() => db.checkMigration(ctx, 24, true), /Unrecognized PostgreSQL schema/);
  sql(ctx, "INSERT INTO role_permissions VALUES ('content_admin','gallery.audit.read');");
  sql(ctx, "ALTER TABLE gallery.reviews ALTER COLUMN event_id DROP DEFAULT;");
  assert.throws(() => db.checkMigration(ctx, 24, true), /Unrecognized PostgreSQL schema/);
  sql(ctx, "ALTER TABLE gallery.reviews ALTER COLUMN event_id SET DEFAULT gen_random_uuid();");
  sql(ctx, "DROP INDEX gallery.author_actions_cursor;");
  assert.throws(() => db.checkMigration(ctx, 24, true), /Unrecognized PostgreSQL schema/);
  sql(
    ctx,
    "CREATE UNIQUE INDEX author_actions_cursor ON gallery.author_actions (acted_at DESC, event_id DESC);",
  );
  for (const table of ["gallery.reviews", "gallery.author_actions", "gallery.admin_purges"]) {
    sql(ctx, `REVOKE SELECT ON ${table} FROM runtime;`);
    assert.throws(() => db.checkMigration(ctx, 24, true), /runtime role privileges/);
    sql(ctx, `GRANT SELECT ON ${table} TO runtime; GRANT UPDATE(event_id) ON ${table} TO runtime;`);
    assert.throws(() => db.checkMigration(ctx, 24, true), /Unrecognized PostgreSQL schema/);
    sql(ctx, `REVOKE UPDATE(event_id) ON ${table} FROM runtime;`);
  }
  sql(ctx, "GRANT UPDATE(approval_content_id) ON invitations TO runtime;");
  assert.throws(() => db.checkMigration(ctx, 24, true), /runtime role privileges/);
  sql(ctx, "REVOKE UPDATE(approval_content_id) ON invitations FROM runtime;");
  sql(ctx, "ALTER TABLE invitations DROP CONSTRAINT invitations_approval_content_id_fkey;");
  assert.throws(() => db.checkMigration(ctx, 24, true), /Unrecognized PostgreSQL schema/);
  sql(
    ctx,
    "ALTER TABLE invitations ADD FOREIGN KEY (approval_content_id) REFERENCES role_assignments(id);",
  );
  sql(ctx, "REVOKE EXECUTE ON FUNCTION gallery.purge_project(uuid,uuid,text) FROM runtime;");
  assert.throws(() => db.checkMigration(ctx, 24, true), /runtime role privileges/);
  sql(ctx, "GRANT EXECUTE ON FUNCTION gallery.purge_project(uuid,uuid,text) TO runtime;");
  db.checkMigration(ctx, 24, true);
  const purge = "gallery.admin_purge_project(uuid,text)";
  sql(ctx, `REVOKE EXECUTE ON FUNCTION ${purge} FROM runtime;`);
  assert.throws(() => db.checkMigration(ctx, 24, true), /runtime role privileges/);
  sql(ctx, `GRANT EXECUTE ON FUNCTION ${purge} TO runtime, PUBLIC;`);
  assert.throws(() => db.checkMigration(ctx, 24, true), /Unrecognized PostgreSQL schema/);
  sql(ctx, `REVOKE EXECUTE ON FUNCTION ${purge} FROM PUBLIC;`);
  drillOAuth(ctx, run);
}

function drillOAuth(ctx, run) {
  const intent = () =>
    sql(
      ctx,
      `SELECT pg_get_expr(conbin,conrelid) FROM pg_constraint
       WHERE conrelid='passkey_step_up'::regclass AND conname='passkey_step_up_intent'`,
    );
  const previous = intent();
  db.checkMigration(ctx, 24, true, 25);
  run("up");
  db.checkMigration(ctx, 25, true);
  const current = intent();
  for (const grant of [
    "UPDATE (oauth_binding_id) ON sessions",
    "UPDATE (effect) ON oauth_operation_effects",
    "DELETE ON oauth_operation_effects",
  ]) {
    sql(ctx, `GRANT ${grant} TO runtime;`);
    assert.throws(() => db.checkMigration(ctx, 25, true), /runtime role privileges/);
    sql(ctx, `REVOKE ${grant} FROM runtime;`);
  }
  sql(ctx, "REVOKE DELETE ON oauth_flows FROM runtime;");
  assert.throws(() => db.checkMigration(ctx, 25, true), /runtime role privileges/);
  sql(ctx, "GRANT DELETE ON oauth_flows TO runtime;");
  sql(
    ctx,
    "ALTER TABLE sessions ADD CONSTRAINT stale_methods CHECK (authentication_method IN ('email_otp','passkey','totp','oauth_github'));",
  );
  assert.throws(() => db.checkMigration(ctx, 25, true), /Unrecognized PostgreSQL schema/);
  sql(ctx, "ALTER TABLE sessions DROP CONSTRAINT stale_methods;");
  const rejectSchema = () => {
    assert.throws(() => db.checkMigration(ctx, 25, true), /Unrecognized PostgreSQL schema/);
    assert.throws(() => db.checkRestoredSchema(ctx), /Unrecognized PostgreSQL schema/);
  };
  sql(ctx, "ALTER TABLE oauth_flows ALTER COLUMN provider DROP NOT NULL;");
  rejectSchema();
  sql(ctx, "ALTER TABLE oauth_flows ALTER COLUMN provider SET NOT NULL;");
  sql(ctx, "ALTER TABLE oauth_flows ADD CONSTRAINT stale_provider CHECK (provider='github');");
  rejectSchema();
  sql(ctx, "ALTER TABLE oauth_flows DROP CONSTRAINT stale_provider;");
  sql(ctx, "ALTER TABLE sessions DROP CONSTRAINT sessions_oauth_binding_id_fkey;");
  sql(
    ctx,
    "ALTER TABLE sessions ADD FOREIGN KEY (oauth_binding_id) REFERENCES oauth_bindings(id) ON DELETE SET NULL;",
  );
  rejectSchema();
  sql(
    ctx,
    `ALTER TABLE sessions DROP CONSTRAINT sessions_oauth_binding_id_fkey,
       ADD CONSTRAINT sessions_oauth_binding_id_fkey FOREIGN KEY (oauth_binding_id,user_id,authentication_method)
       REFERENCES oauth_bindings(id,user_id,authentication_method) ON DELETE SET NULL (oauth_binding_id);`,
  );
  sql(
    ctx,
    "ALTER TABLE passkey_step_up ADD CONSTRAINT stale_intent CHECK (purpose <> 'qq_manage') NOT VALID;",
  );
  rejectSchema();
  sql(ctx, "ALTER TABLE passkey_step_up DROP CONSTRAINT stale_intent;");
  const drop = "ALTER TABLE passkey_step_up DROP CONSTRAINT passkey_step_up_intent;";
  const add = (rule) =>
    `ALTER TABLE passkey_step_up ADD CONSTRAINT passkey_step_up_intent CHECK (${rule});`;
  sql(ctx, drop);
  rejectSchema();
  for (const rule of [
    previous,
    current.replace(", 'qq_manage'::text", ""),
    `${current} OR purpose='github_manage'`,
    `${current} OR purpose='qq_manage'`,
  ]) {
    sql(ctx, add(rule));
    rejectSchema();
    sql(ctx, drop);
  }
  sql(ctx, add(current));
  db.checkMigration(ctx, 25, true);
  run("down");
  db.checkMigration(ctx, 24, true, 25);
  assert.equal(intent(), previous);
  run("up");
  db.checkMigration(ctx, 25, true);
  assert.equal(intent(), current);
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
 SELECT id,gen_random_uuid(),'gallery-thumbnail',decode(repeat('00',32),'hex'),${size},'${key}','ready','image/webp',16,9,${size},now()+interval '1 hour' FROM users WHERE login_name='artist';`,
  );
  assert.throws(() => checkMedia(source), /Missing/);
  docker([...helper(source, "write"), `umask 077; base64 -d > /data/images/${key}`], webp);
  sql(
    source,
    `SET ROLE runtime;
     UPDATE gallery.projects SET purge_at=now() WHERE status='rejected';
     SELECT gallery.purge_trash();`,
  );
  const events = `SET ROLE runtime;
    SELECT r.event_id,a.event_id FROM gallery.reviews r JOIN gallery.author_actions a USING(project_id)
    WHERE r.reason='legacy review' AND a.action='auto_purge'`;
  const before = sql(source, events);
  assert.match(before, /^[0-9a-f-]{36}\|[0-9a-f-]{36}$/);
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
  assert.equal(result.targetSchema, db.MAX_SCHEMA);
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
    FROM pg_proc p WHERE p.pronamespace IN ('public'::regnamespace,'gallery'::regnamespace) AND p.prokind='f'
    ORDER BY 1`;
  assert.equal(sql(dest, functions), sql(source, functions));
  assert.equal(sql(dest, events), before);
  db.checkMigration(dest, db.MAX_SCHEMA, true);
  assert.throws(() => restore({}), /existing media volume|nonempty|empty database/);
  console.log(
    "PASS v20 → v22 → v23 → v24 ⇄ v25, private volume, paired backup and isolated restore",
  );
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
