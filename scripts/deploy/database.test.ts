import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type ArchiveRunner,
  backup,
  checkDatabase,
  checkMigration,
  checkRestoredSchema,
  type DatabaseContext,
  MAX_SCHEMA,
  postgresAdmin,
  readSchema,
  verifyArchive,
} from "../../deploy/scripts/lib/database.mjs";

const dirs: string[] = [];
function directory() {
  const dir = mkdtempSync(join(tmpdir(), "xca-pg-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const id = "a".repeat(64);
const other = "b".repeat(64);
const app =
  "postgres://portal_app:apiTestPass@db.internal:5433/portal?sslmode=verify-full&sslrootcert=/ca.crt";
const migration = app.replace("portal_app:apiTestPass", "migrator:migTestPass");
const payload = Buffer.from([80, 71, 68, 77, 80, 0, 255, 1]);
const digest = createHash("sha256").update(payload).digest("hex");
const toc = "; Archive\n245; 1259 2345 TABLE public.users owner\n";

function archive(args: string[], input: number | null, output: number | null) {
  expect(args.join(" ")).not.toMatch(/apiTestPass|migTestPass|postgres:\/\//);
  if (output !== null) {
    expect(args).toContain("pg_dump");
    expect(args).toContain("-Fc");
    expect(args).toContain("portal");
    expect(args).toContain("5433");
    writeFileSync(output, payload);
    return "";
  }
  if (input === null || !args.includes("pg_restore") || args.includes("-d")) {
    throw new Error("Verification must not connect to a database");
  }
  expect(readFileSync(input)).toEqual(payload);
  if (args.includes("--list")) return toc;
  expect(args).toContain("--file=/dev/null");
  expect(args).toContain("--exit-on-error");
  return "";
}

function fixture() {
  const state = {
    endpoints: [
      { db_net: { Aliases: ["db.internal"], IPAddress: "10.25.0.2" } },
      { db_net: { Aliases: ["portal-api"], IPAddress: "10.25.0.3" } },
    ],
    identity: "portal|5433|on|t",
    table: "present",
    row: "11|false",
    empty: "f",
    structure: "t|f|",
    appRole: "portal_app",
    grants: "t",
    admins: "3|2|1",
    clients: "0",
    missing: "",
  };
  function readOnlyQuery(args: string[]) {
    expect(args).toContain("operator");
    expect(args).toContain("portal");
    expect(args).toContain("5433");
    expect(args).toContain("-X");
    expect(args).toContain("-w");
    expect(args).toContain("ON_ERROR_STOP=1");
    expect(args.join(" ")).toContain("default_transaction_read_only=on");
    const sql = args.at(-1) ?? "";
    if (
      !args.includes("psql") ||
      !/^(SELECT|WITH) /.test(sql) ||
      /\b(UPDATE|ALTER|INSERT|DELETE|TRUNCATE|DROP)\b/i.test(
        sql.replaceAll(/\x27[^\x27]*\x27/g, ""),
      )
    ) {
      throw new Error("Refusing non-read-only SQL");
    }
    if (sql.includes("FROM pg_roles r")) return state.grants;
    if (sql.includes("inet_server_addr")) return state.identity;
    if (sql.includes("pg_largeobject_metadata")) return state.empty;
    if (sql.includes("CASE WHEN to_regclass")) return state.table;
    if (sql.includes("dirty::text")) return state.row;
    if (sql.includes("activity_categories")) return state.structure;
    if (sql.includes("gallery.app_role")) return state.appRole;
    if (sql.includes("role_assignments")) return state.admins;
    if (sql.includes("pg_stat_activity")) return state.clients;
    throw new Error("Unexpected query");
  }
  const ctx: DatabaseContext = {
    env: { API_DATABASE_URL: app, MIGRATE_DATABASE_URL: migration, POSTGRES_NETWORK: "db_net" },
    options: { container: "postgres-one", adminUser: "operator", osUser: "db_owner" },
    runArchive: archive,
    run(file, args) {
      expect(file).toBe("docker");
      expect(args.join(" ")).not.toMatch(/apiTestPass|migTestPass|postgres:\/\//);
      if (args[0] === "network" && args.includes("db_net")) {
        return JSON.stringify({ [id]: { Name: "postgres-one" }, [other]: { Name: "api" } });
      }
      if (args[0] === "inspect")
        return state.endpoints.map((entry) => JSON.stringify(entry)).join("\n");
      if (args[0] !== "exec" || !args.includes("db_owner"))
        throw new Error("Invalid Docker operation");
      if (args.includes("--version")) {
        if (args.includes(state.missing)) throw new Error("Missing PostgreSQL tool");
        return "PostgreSQL 18.4";
      }
      return readOnlyQuery(args);
    },
  };
  return { ctx, state };
}

test("runtime-only configuration resolves the unique network alias without a default container or SMTP", () => {
  const { ctx } = fixture();
  delete ctx.options.container;
  delete ctx.env.MIGRATE_DATABASE_URL;
  checkDatabase(ctx);
  expect(ctx.options).toMatchObject({ container: id });
  ctx.env.API_DATABASE_URL = app.replace("db.internal", "10.25.0.2");
  ctx.env.DEPLOY_PG_CONTAINER = "postgres-one";
  delete ctx.options.container;
  checkDatabase(ctx);
  expect(ctx.options).toMatchObject({ container: id });
});

test("binding fails on mismatched container, absent network, ambiguous DNS or missing client tools", () => {
  const { ctx, state } = fixture();
  ctx.options.container = "api";
  expect(() => checkDatabase(ctx)).toThrow(/container does not match/);
  delete ctx.options.container;
  state.endpoints[1]?.db_net.Aliases.push("db.internal");
  expect(() => checkDatabase(ctx)).toThrow(/exactly one/);
  state.endpoints[1]?.db_net.Aliases.pop();
  for (const tool of ["psql", "pg_dump", "pg_restore"]) {
    state.missing = tool;
    expect(() => checkDatabase(ctx)).toThrow(/Missing PostgreSQL tool/);
  }
  state.endpoints.pop();
  expect(() => checkDatabase(ctx)).toThrow(/network membership/);
});

test("rejects database or endpoint ambiguity and management roles before taking a backup", () => {
  const { ctx, state } = fixture();
  for (const url of [
    migration.replace("db.internal", "db2.internal"),
    migration.replace("5433", "5432"),
    migration.replace("/portal?", "/other?"),
    migration.replace("migrator", "portal_app"),
    `${migration}&port=6666`,
    `${migration}&dbname=other`,
    `${migration}&options=search_path=untrusted`,
  ]) {
    ctx.env.MIGRATE_DATABASE_URL = url;
    expect(() => checkDatabase(ctx)).toThrow(/endpoint|sslmode/);
  }
  ctx.env.MIGRATE_DATABASE_URL = migration;
  for (const result of [
    "portal|5432|on|t",
    "other|5433|on|t",
    "portal|5433|off|t",
    "portal|5433|on|f",
  ]) {
    state.identity = result;
    expect(() => checkDatabase(ctx)).toThrow(/socket/);
  }
  ctx.options.adminUser = "migrator";
  expect(() => checkDatabase(ctx)).toThrow(/management/);
  ctx.options.adminUser = "--help";
  expect(() => checkDatabase(ctx)).toThrow(/Unsafe/);
});

test("only a confirmed new database has schema zero, with or without a pre-created version table", () => {
  const { ctx, state } = fixture();
  state.row = "";
  for (const table of ["present", "absent"]) {
    state.table = table;
    state.empty = "f";
    expect(() => readSchema(ctx)).toThrow(/nonempty/);
    state.empty = "t";
    expect(readSchema(ctx)).toEqual({ version: 0, dirty: false });
    state.clients = "1";
    expect(() => checkMigration(ctx, 0, true)).toThrow(/clients/);
  }
  state.table = "invalid";
  expect(() => readSchema(ctx)).toThrow(/schema_migrations/);
});

test("malformed, multiple or unsafe versions cannot masquerade as first deployment", () => {
  const { ctx, state } = fixture();
  state.empty = "t";
  for (const row of [
    "0|false",
    "-1|true",
    "01|true",
    "11|f",
    "11|",
    "11|false\n12|false",
    "9007199254740992|false",
  ]) {
    state.row = row;
    expect(() => readSchema(ctx)).toThrow(/schema_migrations/);
  }
  state.row = "12|true";
  expect(readSchema(ctx)).toEqual({ version: 12, dirty: true });
  expect(() => checkMigration(ctx, 12, false)).toThrow(/dirty/);
  state.row = "12|false";
  expect(() => checkMigration(ctx, 11, true)).toThrow(/changed/);
  for (const version of [-1, 1, 10, 11.5, MAX_SCHEMA + 1]) {
    expect(() => checkMigration(ctx, version, false)).toThrow(/Unsupported/);
  }
});

test("history without a full global administrator blocks migration even after every grant was revoked", () => {
  const { ctx, state } = fixture();
  for (const counts of ["4|0|0", "1|1|0", "0|2|1", "2|1|2", "1|1|1\n1|1|1"]) {
    state.admins = counts;
    expect(() => checkMigration(ctx, 11, false)).toThrow(/administrator/);
  }
  state.admins = "3|2|1";
  state.clients = "2";
  checkMigration(ctx, 11, false);
  expect(() => checkMigration(ctx, 11, true)).toThrow(/clients/);
  state.row = "12|false";
  expect(() => checkMigration(ctx, 12, false)).toThrow(/administrator/);
  state.admins = "0|0|0";
  expect(() => checkMigration(ctx, 12, true)).toThrow(/clients/);
});

test("unrecognized experimental profiles and incomplete category schemas never reach migration", () => {
  const { ctx, state } = fixture();
  state.structure = "f";
  for (const version of [13, 14]) {
    state.row = `${version}|false`;
    expect(() => checkMigration(ctx, version, false)).toThrow(/Unrecognized/);
  }
});

test("v18 and v19 require the legacy gallery table; v20 assigns review to membership_admin", () => {
  const { ctx, state } = fixture();
  state.admins = "1|1|1";
  for (const version of [18, 19]) {
    state.row = `${version}|false`;
    state.structure = "t|t|";
    checkMigration(ctx, version, true);
    state.structure = "t|f|";
    expect(() => checkMigration(ctx, version, true)).toThrow(/Unrecognized/);
    state.structure = "t|t|membership_admin";
    expect(() => checkMigration(ctx, version, true)).toThrow(/Unrecognized/);
  }

  state.row = "20|false";
  for (const structure of [
    "f|f|membership_admin",
    "t|t|membership_admin",
    "t|f|",
    "t|f|activity_admin",
    "t|f|membership_admin,activity_admin",
  ]) {
    state.structure = structure;
    expect(() => checkMigration(ctx, 20, true)).toThrow(/Unrecognized/);
  }
  state.structure = "t|f|membership_admin";
  checkMigration(ctx, 20, true);
  state.clients = "1";
  expect(() => checkMigration(ctx, 20, true)).toThrow(/clients/);
});

const jpegPng = "(content_type = ANY (ARRAY['image/jpeg'::text, 'image/png'::text]))";
const jpegPngWebp =
  "(content_type = ANY (ARRAY['image/jpeg'::text, 'image/png'::text, 'image/webp'::text]))";

test("upgrading to v21 requires a matching runtime login and a complete media schema afterwards", () => {
  const { ctx, state } = fixture();
  state.row = "20|false";
  state.admins = "1|1|1";
  state.structure = "t|f|membership_admin";
  for (const role of ["", "another_app"]) {
    state.appRole = role;
    expect(() => checkMigration(ctx, 20, true, 21)).toThrow(/gallery.app_role/);
  }
  state.appRole = "portal_app";
  state.grants = "f";
  expect(() => checkMigration(ctx, 20, true, 22)).toThrow(/runtime role/);
  state.grants = "t";
  checkMigration(ctx, 20, true, 22);
  checkMigration(ctx, 20, true, 21);
  state.row = "21|false";
  state.structure = "f|f|membership_admin";
  expect(() => checkMigration(ctx, 21, true)).toThrow(/Unrecognized/);
  state.structure = `t|f|membership_admin|${jpegPng}`;
  checkMigration(ctx, 21, true);
});

test("a v21 upgrade requires the original JPEG/PNG constraint before migration and WebP only afterwards", () => {
  const { ctx, state } = fixture();
  state.admins = "1|1|1";
  state.row = "21|false";
  state.structure = `t|f|membership_admin|${jpegPng}`;
  checkMigration(ctx, 21, true, 22);
  state.row = "22|false";
  expect(() => checkMigration(ctx, 22, true)).toThrow(/images_content_type_check/);
  state.structure = `t|f|membership_admin|${jpegPngWebp}`;
  checkMigration(ctx, 22, true);
  expect(() => checkMigration(ctx, 22, true, 21)).toThrow(/downgrade/);
  state.row = "21|false";
  expect(() => checkMigration(ctx, 21, false, 22)).toThrow(/images_content_type_check/);
});

test("v24 moves review exclusively to content_admin without changing the v23 preflight", () => {
  const { ctx, state } = fixture();
  state.admins = "1|1|1";
  state.row = "23|false";
  state.structure = `t|f|membership_admin|${jpegPngWebp}`;
  checkMigration(ctx, 23, true, 24);
  state.row = "24|false";
  for (const reviewer of [
    "membership_admin",
    "access_admin",
    "membership_admin,content_admin",
    "",
  ]) {
    state.structure = `t|f|${reviewer}|${jpegPngWebp}`;
    expect(() => checkMigration(ctx, 24, true)).toThrow(/Unrecognized/);
    expect(() => checkRestoredSchema(ctx)).toThrow(/Unrecognized/);
  }
  state.structure = `t|f|content_admin|${jpegPngWebp}`;
  checkMigration(ctx, 24, true);
  state.admins = "2|2|1";
  expect(() => checkMigration(ctx, 24, true)).toThrow(/administrator/);
  state.row = "23|false";
  expect(() => checkMigration(ctx, 23, true, 24)).toThrow(/Unrecognized/);
});

test("restored media archives must match their own version before administrator recovery or upgrade", () => {
  const { ctx, state } = fixture();
  state.admins = "1|0|0";
  state.row = "20|false";
  expect(checkRestoredSchema(ctx)).toBe(20);
  for (const [version, rule] of [
    [21, jpegPng],
    [22, jpegPngWebp],
    [23, jpegPngWebp],
    [24, jpegPngWebp],
    [25, jpegPngWebp],
  ] as const) {
    state.row = `${version}|false`;
    const reviewer = version >= 24 ? "content_admin" : "membership_admin";
    for (const invalid of [
      "",
      "(content_type = 'image/webp'::text)",
      rule.replace("image/jpeg", "image/gif"),
    ]) {
      state.structure = `t|f|${reviewer}|${invalid}`;
      expect(() => checkRestoredSchema(ctx)).toThrow(/images_content_type_check/);
    }
    state.structure = `t|f|${reviewer}|${rule}`;
    expect(checkRestoredSchema(ctx)).toBe(version);
    expect(() => checkMigration(ctx, version, false)).toThrow(/administrator/);
    state.row = `${version}|true`;
    expect(() => checkRestoredSchema(ctx)).toThrow(/dirty/);
  }
  state.row = "26|false";
  expect(() => checkRestoredSchema(ctx)).toThrow(/Unsupported/);
  expect(() => checkMigration(ctx, 26, false)).toThrow(/Unsupported/);
  expect(() => checkMigration(ctx, 25, false, 26)).toThrow(/Unsupported migration target/);
});

test("backup publishes only a fully read archive and its SHA-256 sidecar with private modes", () => {
  const { ctx } = fixture();
  const folder = join(directory(), "private");
  const path = join(folder, "before.dump");
  const verified: string[] = [];
  ctx.runArchive = (args, input, output) => {
    expect(existsSync(path)).toBe(false);
    if (input !== null) verified.push(args.includes("--list") ? "toc" : "data");
    return archive(args, input, output);
  };
  expect(backup(ctx, path)).toEqual({ path, bytes: payload.length, sha256: digest });
  expect(verified).toEqual(["toc", "data"]);
  expect(readFileSync(path)).toEqual(payload);
  expect(readFileSync(`${path}.sha256`, "utf8")).toBe(`${digest}  before.dump\n`);
  if (process.platform !== "win32") {
    expect(statSync(folder).mode & 0o777).toBe(0o700);
    for (const file of [path, `${path}.sha256`]) expect(statSync(file).mode & 0o777).toBe(0o600);
  }
});

test("incomplete dump, bad TOC and late archive corruption never publish either file", () => {
  const folder = directory();
  const path = join(folder, "broken.dump");
  const { ctx } = fixture();
  for (const failure of ["empty", "dump", "toc", "data"]) {
    ctx.runArchive = (args, input, output) => {
      if (failure === "empty") return "";
      const result = archive(args, input, output);
      if (failure === "dump" && output !== null) throw new Error("partial dump");
      if (failure === "toc" && args.includes("--list")) return "; TOC\nnot a TOC row";
      if (failure === "data" && args.includes("--file=/dev/null"))
        throw new Error("unexpected EOF");
      return result;
    };
    expect(() => backup(ctx, path)).toThrow(/Empty|partial|TOC|EOF/);
    expect(readdirSync(folder)).toEqual([]);
  }
});

test("existing files and publication races cannot replace an operator's archive or checksum", () => {
  for (const suffix of ["", ".sha256"]) {
    const { ctx } = fixture();
    const folder = directory();
    const path = join(folder, "saved.dump");
    const existing = `${path}${suffix}`;
    writeFileSync(existing, "preserve");
    expect(() => backup(ctx, path)).toThrow(/overwrite/);
    expect(readFileSync(existing, "utf8")).toBe("preserve");
    rmSync(existing);
    ctx.runArchive = (args, input, output) => {
      if (args.includes("--file=/dev/null")) writeFileSync(existing, "racing writer");
      return archive(args, input, output);
    };
    expect(() => backup(ctx, path)).toThrow(/EEXIST|exists/);
    expect(readFileSync(existing, "utf8")).toBe("racing writer");
    expect(readdirSync(folder)).toEqual([`saved.dump${suffix}`]);
  }
});

test("a symlinked directory cannot redirect a dump", () => {
  const { ctx } = fixture();
  const folder = directory();
  const target = directory();
  const link = join(folder, "alias");
  symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir");
  expect(() => backup(ctx, join(link, "saved.dump"))).toThrow(/symlink/);
  expect(readdirSync(target)).toEqual([]);
});

if (process.platform !== "win32") {
  test("refuses public backup directories and dangling symlinks without touching their targets", () => {
    const { ctx } = fixture();
    const folder = directory();
    const path = join(folder, "saved.dump");
    chmodSync(folder, 0o755);
    expect(() => backup(ctx, path)).toThrow(/700/);
    chmodSync(folder, 0o700);
    for (const file of [path, `${path}.sha256`]) {
      symlinkSync(join(folder, "missing"), file);
      expect(() => backup(ctx, path)).toThrow(/overwrite/);
      expect(lstatSync(file).isSymbolicLink()).toBe(true);
      rmSync(file);
    }
  });
}

test("restore consumes the original bytes only after checksum, TOC and full archive verification", () => {
  const path = join(directory(), "saved.dump");
  writeFileSync(path, payload);
  const admin = postgresAdmin({ container: "pg" });
  const restored: Buffer[] = [];
  const restore = (fd: number) => restored.push(readFileSync(fd));
  const truncated: ArchiveRunner = (args, input, output) => {
    if (!args.includes("--list")) throw new Error("truncated data");
    return archive(args, input, output);
  };
  expect(() => verifyArchive(admin, path, archive, "a".repeat(64), restore)).toThrow(/checksum/);
  expect(() => verifyArchive(admin, path, truncated, digest, restore)).toThrow(/truncated/);
  expect(restored).toEqual([]);
  verifyArchive(admin, path, archive, digest, restore);
  expect(restored).toEqual([payload]);
});
