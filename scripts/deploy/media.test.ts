import { expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_SCHEMA } from "../../deploy/scripts/lib/database.mjs";
import { parseEnvFile } from "../../deploy/scripts/lib/env.mjs";
import { cmd, isolatedHost, maintenance, NEW, OLD } from "./deployment-host";

const fixture = isolatedHost(() => mkdtempSync(join(tmpdir(), "xca cli ")));
test("v20 checks volume conflicts and both signatures before upgrading to v22", async () => {
  const host = fixture();
  host.schema = host.initial = 20;
  host.target = 22;
  for (const [failure, reason] of [
    ["wrong-role", "gallery.app_role"],
    ["collision", "existing media"],
    ["signature", "target image"],
    ["currentSignature", "current image"],
  ]) {
    host.failure = failure;
    expect((await host.run("update", ...maintenance)).error).toContain(reason);
    expect(host.changes).toEqual([]);
  }
  host.failure = "";
  expect(await host.run("update", ...maintenance)).toMatchObject({
    activeDigest: NEW,
    previousSchema: 20,
    targetSchema: 22,
  });
  expect(host.calls.some((s) => s.startsWith("volume create"))).toBe(true);
});

test("later releases stop writers for a verified pair even with no schema change", async () => {
  const host = fixture();
  host.initial = host.schema = host.target = 22;
  const result = await host.run("update", ...cmd);
  expect(result.status).toBe("PASS");
  expect(host.changes).toEqual(["pull", "tls-probe", "stop", "backup", "migrate", "candidate"]);
  expect(result.backup?.media?.files).toBe(0);
  expect(existsSync(result.backup?.pair?.path ?? "")).toBe(true);
  expect(host.calls).toContain("https://portal.example.org/api/v1/media/capabilities");
  host.volumeId = "changed";
  expect((await host.run("check")).error).toContain("replaced");
});

test("failed media verification blocks migration and retains the database archive", async () => {
  const host = fixture();
  host.initial = host.schema = 21;
  host.target = 22;
  host.failure = "tar";
  const result = await host.run("update", ...maintenance);
  expect(result).toMatchObject({ exitCode: 3, requiresRecovery: true });
  expect(result.error).toContain("media archive");
  expect(host.changes).toEqual(["pull", "tls-probe", "stop", "backup"]);
  expect(existsSync(result.backup?.path ?? "")).toBe(true);
});

test("lost, shared, mislabelled or exhausted storage prevents rollout", async () => {
  for (const failure of ["lost", "shared", "owner", "space", "inodes"]) {
    const host = fixture();
    host.initial = host.schema = host.target = 22;
    host.failure = failure;
    expect((await host.run("update", ...cmd)).exitCode).toBe(1);
    expect(host.changes).toEqual([]);
  }
});

test("same-digest uploads recreate only the API and restore the original settings on mismatched capabilities", async () => {
  const host = fixture();
  host.initial = host.schema = host.target = 22;
  const original = readFileSync(host.config, "utf8");
  const configure = () => host.run("uploads", "--gallery", "true", "--budget-mib", "2048", "--yes");
  host.failure = "capabilities";
  expect(await configure()).toMatchObject({
    exitCode: 1,
    rollbackStatus: "PASS",
    activeDigest: OLD,
  });
  expect(readFileSync(host.config, "utf8")).toBe(original);
  host.failure = "";
  expect(await configure()).toMatchObject({ status: "PASS", activeDigest: OLD });
  expect(parseEnvFile(host.config)).toMatchObject({
    GALLERY_UPLOADS_ENABLED: "true",
    MEDIA_BUDGET_MIB: "2048",
  });
  expect((await configure()).status).toBe("SKIPPED");
  expect(
    (await host.run("uploads", "--gallery", "false", "--activity", "true", "--yes")).status,
  ).toBe("PASS");
  expect(parseEnvFile(host.config)).toMatchObject({
    GALLERY_UPLOADS_ENABLED: "false",
    ACTIVITY_UPLOADS_ENABLED: "true",
  });
  expect(host.changes).not.toContain("migrate");
  expect(host.changes).not.toContain("pull");
  expect(host.calls.some((line) => line.includes("--force-recreate"))).toBe(true);
});

test("initial up provisions the volume before migration and rejects any previous volume", async () => {
  const host = fixture();
  host.schema = 0;
  host.initial = host.target = MAX_SCHEMA;
  host.absent = true;
  host.failure = "collision";
  expect((await host.run("up")).error).toContain("existing media");
  expect(host.changes).toEqual([]);
  host.failure = "";
  expect(await host.run("up", "--require-digest")).toMatchObject({
    status: "PASS",
    previousSchema: 0,
    targetSchema: MAX_SCHEMA,
  });
  expect(host.changes).toEqual(["migrate", "previous"]);
});

test("v25 checks the portal QQ capability independently of GitHub", async () => {
  const host = fixture();
  host.schema = 0;
  host.initial = host.target = MAX_SCHEMA;
  host.absent = true;
  appendFileSync(host.config, "QQ_OAUTH_CLIENT_ID=123456\nQQ_OAUTH_CLIENT_SECRET=private-qq\n");
  expect((await host.run("up", "--require-digest")).status).toBe("PASS");
  host.failure = "qq";
  expect((await host.run("check")).error).toContain("/api/v1/auth/passkeys/capabilities");
});

test("standalone backup verifies the stopped API and rotates only intact pairs", async () => {
  const host = fixture();
  host.initial = host.schema = host.target = 22;
  appendFileSync(host.config, "DEPLOY_BACKUP_KEEP=1\n");
  const first = await host.run("backup");
  expect(first.status).toBe("PASS");
  expect(host.changes).toEqual(["stop", "backup", "start"]);
  const second = await host.run("backup");
  expect(second.status).toBe("PASS");
  for (const suffix of ["", ".sha256", ".media.tar", ".pair"])
    expect(existsSync(first.backup?.path + suffix)).toBe(false);
  if (!second.backup?.media) throw new Error("Missing paired archive");
  appendFileSync(second.backup.media.path, "changed");
  expect((await host.run("backup")).error).toContain("checksum conflict");
  for (const suffix of ["", ".sha256", ".media.tar", ".pair"])
    expect(existsSync(second.backup.path + suffix)).toBe(true);
});

test("a restarted writer prevents both archives", async () => {
  const host = fixture();
  host.initial = host.schema = host.target = 22;
  host.failure = "writer";
  expect((await host.run("backup")).error).toContain("still running");
  expect(host.changes).toEqual(["stop"]);
});

test("uploads dry-run evaluates the proposed reserve before touching the API or configuration", async () => {
  const host = fixture();
  host.initial = host.schema = host.target = 22;
  const original = readFileSync(host.config, "utf8");
  const plan = await host.run("uploads", "--min-free-mib", "4096", "--dry-run");
  expect(plan.error).toContain("disk space");
  expect((await host.run("uploads", "--activity", "true", "--dry-run")).status).toBe("PASS");
  expect(host.changes).toEqual([]);
  expect(readFileSync(host.config, "utf8")).toBe(original);
});

test("a failed v20 dump never provisions an empty replacement volume", async () => {
  const host = fixture();
  host.initial = host.schema = 20;
  host.target = 22;
  host.failure = "backup";
  expect((await host.run("update", ...maintenance)).requiresRecovery).toBe(true);
  expect(host.calls.some((s) => s.startsWith("volume create"))).toBe(false);
  expect(host.changes).not.toContain("migrate");
});
