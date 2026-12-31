import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, win32 } from "node:path";
import { parseFlags } from "../../deploy/scripts/deploy.mjs";
import { MAX_SCHEMA } from "../../deploy/scripts/lib/database.mjs";
import { parseEnvFile, writeSecretFile } from "../../deploy/scripts/lib/env.mjs";
import { cmd, isolatedHost, maintenance, NEW, OLD, REPO, secrets, tag } from "./deployment-host";

const fixture = isolatedHost(() => mkdtempSync(join(tmpdir(), "xca cli ")));
test("v18 update stops writers before backup, migrates once to v25, verifies the API and portal, then commits only the image", async () => {
  const host = fixture();
  host.initial = host.schema = 18;
  host.target = 25;
  const original = readFileSync(host.config, "utf8");
  const result = await host.run("update", ...maintenance);
  expect(result).toMatchObject({
    status: "PASS",
    activeDigest: NEW,
    previousSchema: 18,
    targetSchema: 25,
    exitCode: 0,
  });
  expect(result.plan?.pending).toEqual([
    "000019_schema.up.sql",
    "000020_schema.up.sql",
    "000021_schema.up.sql",
    "000022_schema.up.sql",
    "000023_schema.up.sql",
    "000024_schema.up.sql",
    "000025_schema.up.sql",
  ]);
  expect(host.changes).toEqual(["pull", "tls-probe", "stop", "backup", "migrate", "candidate"]);
  expect(host.calls).toContain("https://portal.example.org/api/v1/auth/session");
  expect(host.calls).toContain("http://127.0.0.1:8081/healthz");
  expect(host.calls).toContain("http://127.0.0.1:8081/readyz");
  expect(host.calls.find((s) => s.includes(" up "))).toContain("--no-deps");
  expect(readFileSync(host.config, "utf8")).toBe(original.replace(OLD, NEW));
  expect(readFileSync(result.snapshot ?? "", "utf8")).toBe(original);
  expect(result.backup?.path).toContain(result.id);
  expect(
    result.stages.every((step) => step.status === "PASS" && Number.isFinite(step.durationMs)),
  ).toBe(true);
  host.initial = host.target;
  host.changes = [];
  expect((await host.run("update", ...cmd)).status).toBe("SKIPPED");
  expect(host.changes).toEqual([]);
});

test("OAuth preflight rejects leaked CLI credentials and partial legacy environments", async () => {
  const host = fixture();
  host.initial = host.schema = host.target = MAX_SCHEMA;
  host.failure = "leaked-qq";
  expect((await host.run("check")).error).toContain("Compose project");
  host.failure = "";
  host.activeSettings = { GITHUB_OAUTH_CLIENT_ID: "", GITHUB_OAUTH_CLIENT_SECRET: "" };
  expect((await host.run("check")).status).toBe("PASS");
  host.activeSettings.QQ_OAUTH_CLIENT_ID = "";
  expect((await host.run("check")).error).toContain("environment");
  expect(host.changes).toEqual([]);
});

test("only a pre-v23 API with TOTP disabled may omit the key", async () => {
  const host = fixture();
  host.initial = host.schema = 22;
  host.target = MAX_SCHEMA;
  const plan = () => host.run("plan", "--digest", NEW);
  expect((await plan()).status).toBe("PASS");

  host.schema = 23;
  expect((await plan()).error).toContain("environment");
  host.schema = 22;
  const key = Buffer.alloc(32, "totp").toString("base64");
  host.activeSettings.TOTP_ENCRYPTION_KEY = key;
  expect((await plan()).error).toContain("environment");
  delete host.activeSettings.TOTP_ENCRYPTION_KEY;
  writeSecretFile(host.config, `${readFileSync(host.config, "utf8")}TOTP_ENCRYPTION_KEY=${key}\n`);
  expect((await plan()).error).toContain("environment");
  expect(host.changes).toEqual([]);
});

for (const version of [22, 23, 24]) {
  test(`v${version} remains healthy while planning its remaining migrations and cannot replace a migrated v25 API`, async () => {
    const host = fixture();
    host.initial = host.schema = version;
    host.target = 25;
    expect(await host.run("check", "--json")).toMatchObject({
      exitCode: 0,
      previousSchema: version,
      upgradeTo: 25,
    });
    expect(await host.run("plan", "--digest", NEW)).toMatchObject({
      previousSchema: version,
      targetSchema: 25,
      plan: {
        maintenance: true,
        pending: ["000023_schema.up.sql", "000024_schema.up.sql", "000025_schema.up.sql"].slice(
          version - 22,
        ),
        risk: expect.stringContaining("私有卷"),
      },
    });
    expect(host.changes).toEqual([]);
    expect((await host.run("update", ...maintenance)).activeDigest).toBe(NEW);
    expect(host.changes).toEqual(["pull", "tls-probe", "stop", "backup", "migrate", "candidate"]);
    host.changes = [];
    expect((await host.run("check")).upgradeTo).toBeUndefined();
    expect((await host.run("rollback", "--digest", OLD, "--yes")).error).toContain("Incompatible");
    expect(host.changes).toEqual([]);
  });
}

test("v20 upgrade refuses a misdirected media grant before stopping the old API", async () => {
  const host = fixture();
  host.initial = host.schema = 20;
  host.target = 21;
  host.failure = "wrong-role";
  expect((await host.run("update", ...maintenance)).error).toContain("gallery.app_role");
  expect(host.changes).toEqual([]);
});

for (const version of [21, 22, 23, 24, 25]) {
  test(`v${version} rejects a missing, foreign or read-only media volume before touching the deployment`, async () => {
    for (const failure of ["missing-media", "foreign-media", "read-only-media"]) {
      const host = fixture();
      host.initial = host.schema = host.target = version;
      host.failure = failure;
      expect((await host.run("update", ...cmd)).error).toContain("mounts");
      expect(host.changes).toEqual([]);
    }
  });
}

test("plan and all dry runs perform only reads including when a maintenance approval is missing", async () => {
  const host = fixture();
  host.initial = host.schema = 16;
  const before = readdirSync(host.dir);
  for (const action of ["plan", "update"]) {
    const result = await host.run(action, "--dry-run", "--release", tag(NEW));
    expect(result.plan).toMatchObject({ maintenance: true, pending: ["000017_schema.up.sql"] });
    expect(result.exitCode).toBe(0);
  }
  expect((await host.run("backup", "--dry-run")).exitCode).toBe(0);
  host.target = MAX_SCHEMA + 1;
  expect((await host.run("plan", "--digest", NEW)).error).toContain("unreviewed");
  host.target = 16;
  expect((await host.run("rollback", ...cmd, "--dry-run")).exitCode).toBe(0);
  expect(readdirSync(host.dir)).toEqual(before);
  expect(host.changes).toEqual([]);
});

test("interactive selection and normal confirmation are distinct from migration approval", async () => {
  const host = fixture();
  host.tty = true;
  host.answers = ["1", "n"];
  expect((await host.run("update")).exitCode).toBe(1);
  expect(host.changes).toEqual(["pull"]);
  host.answers = ["1", "y"];
  expect((await host.run("update")).activeDigest).toBe(NEW);
  expect(host.output.join(" ")).toContain(tag(NEW));
  expect(host.output.join(" ")).not.toContain("\x1b");
  const other = fixture();
  other.schema = other.initial = 16;
  expect((await other.run("update", ...cmd)).error).toContain("--approve-migration");
  expect(other.changes).toEqual(["pull"]);
});

for (const failure of ["network", "pull", "signature", "rewrite", "backup"]) {
  test(`${failure} prevents migration and replacement`, async () => {
    const host = fixture();
    host.failure = failure;
    const result = await host.run("update", ...cmd);
    expect(result.status).toBe("FAILED");
    expect(result.exitCode).toBe(1);
    expect(host.changes).not.toContain("migrate");
    expect(host.changes).not.toContain("candidate");
    expect(parseEnvFile(host.config).XCA_BACKEND_IMAGE).toBe(REPO + OLD);
    expect(existsSync(join(host.root, "lock"))).toBe(false);
  });
}

test("migration failure persists diagnostics without secrets and blocks blind retries", async () => {
  const host = fixture();
  host.initial = host.schema = 16;
  host.failure = "migration";
  const result = await host.run("update", ...maintenance);
  expect(result).toMatchObject({ status: "FAILED", exitCode: 3, requiresRecovery: true });
  expect(result.error).toContain("guard rejected");
  expect(host.changes.at(-1)).toBe("migrate");
  expect((await host.run("update", ...maintenance)).error).toContain(result.id);
  host.failure = "database";
  const history = await host.run("history", "--json");
  expect(history.history?.[0].backup).toEqual(result.backup);
  expect((await host.run("status")).databaseError).toContain("DB offline");
  for (const secret of secrets)
    expect(JSON.stringify(history) + host.output.join(" ")).not.toContain(secret);
});

for (const failure of ["startup", "timeout", "runtime", "session"]) {
  test(`${failure} restores the original verified API only on unchanged clean schema`, async () => {
    const host = fixture();
    host.failure = failure;
    const result = await host.run("update", ...cmd);
    expect(result).toMatchObject({
      exitCode: 1,
      activeDigest: OLD,
      rollbackStatus: "PASS",
      requiresRecovery: false,
    });
    expect(host.changes.slice(-2)).toEqual(["candidate", "previous"]);
    expect(parseEnvFile(host.config).XCA_BACKEND_IMAGE).toBe(REPO + OLD);
    if (failure === "timeout")
      expect(host.calls.filter((item) => item === "retry")).toHaveLength(2);
  });
}

test("incompatible, dirty or unknown schema prevents fallback, including after a successful migration", async () => {
  for (const failure of ["unknown", "startup"]) {
    const host = fixture();
    if (failure === "startup") host.initial = host.schema = 16;
    host.failure = failure;
    expect(await host.run("update", ...maintenance)).toMatchObject({
      exitCode: 3,
      rollbackStatus: "BLOCKED",
    });
    expect(host.changes).not.toContain("previous");
  }
  const host = fixture();
  host.dirty = true;
  expect((await host.run("update", ...cmd)).error).toContain("dirty");
  expect(host.changes).toEqual([]);
});

test("rollback --image checks compatibility, leaves the file untouched on failure and never runs migration", async () => {
  const host = fixture();
  const original = readFileSync(host.config, "utf8");
  host.initial = host.schema = 20;
  host.target = 19;
  const rollback = () => host.run("rollback", "--image", REPO + NEW, "--yes");
  expect((await rollback()).error).toContain("Incompatible");
  expect(host.changes).toEqual([]);
  host.target = 20;
  host.failure = "startup";
  expect((await rollback()).exitCode).not.toBe(0);
  expect(readFileSync(host.config, "utf8")).toBe(original);
  host.failure = "";
  expect((await rollback()).activeDigest).toBe(NEW);
  expect(readFileSync(host.config, "utf8")).toBe(original.replace(OLD, NEW));
  expect(host.changes).not.toContain("migrate");
});

test("overlapping update is refused; an interrupted journal requires explicit reconciliation, not restart", async () => {
  const host = fixture();
  const [a, b] = await Promise.all([host.run("update", ...cmd), host.run("update", ...cmd)]);
  expect(a.exitCode).toBe(0);
  expect(b.error).toContain("locked");
  expect(host.changes.filter((s) => s === "candidate")).toHaveLength(1);
  const path = join(host.root, `${a.id}.json`);
  writeSecretFile(path, JSON.stringify({ ...a, status: "RUNNING", finishedAt: null }));
  const lock = join(host.root, "lock");
  writeSecretFile(lock, JSON.stringify({ pid: 123456789, id: a.id }));
  expect((await host.run("status")).unfinished).toEqual([a.id]);
  expect((await host.run("update", ...cmd)).error).toContain("locked");
  rmSync(lock);
  expect((await host.run("update", ...cmd)).error).toContain("Unfinished");
  expect((await host.run("recover", "--deployment-id", a.id, "--yes")).exitCode).toBe(0);
  expect((await host.run("status")).unfinished).toEqual([]);
  expect((await host.run("check")).exitCode).toBe(0);
});

test("backup after an approved shutdown keeps the configured digest policy without inventing a running image", async () => {
  const host = fixture();
  host.absent = true;
  const result = await host.run("backup", "--require-digest");
  expect(result).toMatchObject({ exitCode: 0, previousDigest: null });
  expect(readFileSync(result.backup?.path ?? "", "utf8")).toBe("test dump");
  expect((await host.run("update", ...cmd)).error).toContain("No API container");
  expect(host.changes).toEqual(["backup"]);
});

test("a CRLF runtime file preserves all lines and only updates a single unambiguous pin", async () => {
  const host = fixture();
  const crlf = readFileSync(host.config, "utf8").replaceAll("\n", "\r\n");
  writeSecretFile(host.config, `${crlf}XCA_BACKEND_IMAGE=${REPO}${OLD}\r\n`);
  expect((await host.run("update", ...cmd)).error).toContain("one XCA_BACKEND_IMAGE");
  expect(host.changes).toEqual([]);
  writeSecretFile(host.config, crlf);
  expect((await host.run("update", ...cmd)).exitCode).toBe(0);
  expect(readFileSync(host.config, "utf8")).toBe(crlf.replace(OLD, NEW));
});

test("configured retention rotates only successful managed dumps and keeps custom files", async () => {
  const host = fixture();
  const path = join(host.dir, "manual.dump");
  await host.run("backup", "--out", path);
  const previous = await host.run("backup");
  const latest = await host.run("backup");
  expect(existsSync(previous.backup?.path ?? "")).toBe(true);
  writeSecretFile(host.config, `${readFileSync(host.config, "utf8")}DEPLOY_BACKUP_KEEP=1\n`);
  const kept = await host.run("backup");
  expect(existsSync(kept.backup?.path ?? "")).toBe(true);
  expect(existsSync(latest.backup?.path ?? "")).toBe(false);
  expect(existsSync(path)).toBe(true);
  expect((await host.run("backup", "--out", path)).error).toContain("overwrite");
  const previousFile = kept.backup?.path ?? "";
  writeSecretFile(previousFile, "independent replacement");
  expect((await host.run("backup")).error).toContain("checksum conflict");
  expect(readFileSync(previousFile, "utf8")).toBe("independent replacement");
});

test("Windows and Linux paths remain single literal values and invalid targets cannot cause writes", async () => {
  for (const [file, platform] of [
    ["C:\\XCA App\\api.env", win32],
    ["/opt/xca config/api.env", posix],
  ] as const) {
    const parsed = parseFlags(
      [
        "--config-file",
        file,
        "--migrate-file",
        `${file}.mig`,
        ...cmd,
        "--json",
        "--dry-run",
        "--no-color",
      ],
      platform.resolve,
    );
    expect(parsed.envFiles).toEqual([file, `${file}.mig`]);
    expect(parsed.options).toMatchObject({
      digest: NEW,
      yes: true,
      json: true,
      dryRun: true,
      noColor: true,
    });
  }
  const host = fixture();
  for (const args of [
    [],
    ["--digest", "sha256:abc"],
    ["--release", "latest"],
    [...cmd, "--release", tag(NEW)],
    [...cmd, "--skip-cert-check"],
  ]) {
    expect((await host.run("update", ...args, "--json")).exitCode).not.toBe(0);
  }
  expect(host.changes).toEqual([]);
  expect(host.output).toEqual([]);
  expect(existsSync(host.root)).toBe(false);
  expect(() => parseFlags(["--digest", "--yes"])).toThrow("requires");
});

test("Node CLI emits one JSON document, refuses preview on legacy writes and reads history without external clients", () => {
  const host = fixture();
  const cli = (...args: string[]) =>
    spawnSync("node", ["deploy/scripts/deploy.mjs", ...args, "--json"], { encoding: "utf8" });
  const result = cli("history", "-c", host.config);
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ status: "PASS", history: [] });
  expect(result.stderr).toBe("");
  expect(JSON.parse(cli("update", "--digest", "--yes").stdout)).toMatchObject({ exitCode: 2 });
  const invalid = cli("init", "--dry-run", "-c", join(host.dir, "unsafe.env"));
  expect(invalid.status).not.toBe(0);
  expect(existsSync(join(host.dir, "unsafe.env"))).toBe(false);
});
