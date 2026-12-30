import { expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnvFile, writeSecretFile } from "../../deploy/scripts/lib/env.mjs";
import type { ReleaseManifest } from "../../deploy/scripts/lib/release.mjs";
import { isolatedHost, NEW, OLD, REPO, tag } from "./deployment-host";

const fixture = isolatedHost(() => mkdtempSync(join(tmpdir(), "xca combination ")));
const frontend = REPO.replace("backend", "frontend");
const first = `sha256:${"c".repeat(64)}`;
const second = `sha256:${"d".repeat(64)}`;
const platforms = { "linux/amd64": OLD, "linux/arm64": NEW };
function release(n: number, api: string, portal: string): ReleaseManifest {
  const revision = String(n).repeat(40);
  return {
    version: 1,
    minCli: 1,
    schema: 25,
    revision,
    release: `portal-${revision}`,
    manifestDigest: `sha256:${String(n).repeat(64)}`,
    compatibility: "https://github.com/XAUFE-CA/XCA-Portal/actions/runs/1",
    backend: { image: REPO + api, revision: api.slice(7, 47), platforms },
    frontend: { image: frontend + portal, revision: portal.slice(7, 47), platforms },
  };
}
const original = release(1, OLD, first);
const ui = release(2, OLD, second);
const api = release(3, NEW, first);
const both = release(4, NEW, second);
const args = (entry: ReleaseManifest) => [
  "--release",
  entry.release,
  "--manifest-digest",
  entry.manifestDigest,
  "--yes",
];
const adopt = ["--adopt-portal", ...args(original)];

function deployment() {
  const host = fixture();
  host.initial = host.schema = host.target = original.schema;
  let active = "";
  const events: string[] = [];
  const imageId = `sha256:${"2".repeat(64)}`;
  host.services.release = {
    resolveManifest: (_, selector) => {
      const result = [original, ui, api, both].find((item) => item.release === selector?.release);
      if (!result || result.manifestDigest !== selector?.manifestDigest)
        throw new Error("Wrong pin");
      return result;
    },
    verifyCombination: (_, manifest, label) => {
      if (host.failure === label) throw new Error("frontend timeout");
      const digest = manifest.frontend.image.slice(frontend.length);
      return {
        backend: host.artifact(manifest.backend.image.slice(REPO.length)),
        frontend: {
          ...manifest.frontend,
          digest,
          release: tag(digest),
          role: "frontend",
          migrations: [],
          blobs: [],
        },
      };
    },
  };
  host.services.portal = {
    portalExists: () => !!active,
    inspectPortal: async (_, artifact) => {
      if (artifact && (artifact.digest !== active || host.failure === "missing"))
        throw new Error("Missing portal");
      if (host.failure === "probe" && active === second) throw new Error("Wrong SSR");
      return {
        id: active,
        status: "running",
        health: "healthy",
        image: frontend + active,
        imageId,
        digest: active,
      };
    },
    preparePortal: async () => {
      events.push("prepare");
      if (host.failure === "candidate") throw new Error("Not ready");
    },
    startPortal: async (_, artifact) => {
      events.push(artifact.digest);
      active = artifact.digest;
      if (host.failure === "adoption") throw new Error("Unhealthy");
      if (host.failure === "concurrent") appendFileSync(host.config, "# operator\n");
    },
    removePortal: async () => {
      events.push("remove");
      active = "";
    },
  };
  return { host, events, active: () => active };
}

async function installed() {
  const state = deployment();
  expect(await state.host.run("update", ...adopt)).toMatchObject({
    status: "PASS",
    activeDigest: OLD,
    activePortalDigest: first,
  });
  state.events.length = state.host.changes.length = 0;
  return state;
}

test("adoption is read-only in plan, refuses API replacement, and preserves the old entry on failure", async () => {
  const { host, events, active } = deployment();
  const before = readFileSync(host.config, "utf8");
  expect((await host.run("plan", ...adopt)).plan).toMatchObject({
    maintenance: false,
    backupPath: null,
  });
  expect(existsSync(host.root)).toBe(false);
  expect((await host.run("update", "--adopt-portal", ...args(both))).error).toContain(
    "must not replace",
  );
  expect(host.changes).toEqual([]);
  host.failure = "adoption";
  expect(await host.run("update", ...adopt)).toMatchObject({
    status: "FAILED",
    rollbackStatus: "PASS",
  });
  expect(events).toEqual(["prepare", first, "remove"]);
  expect(active()).toBe("");
  expect(readFileSync(host.config, "utf8")).toBe(before);
  expect(host.changes).toEqual(["pull"]);
});

test("frontend-only update and rollback never stop, migrate, archive or replace the API", async () => {
  const { host, events } = await installed();
  expect(await host.run("update", ...args(ui))).toMatchObject({
    status: "PASS",
    activePortalDigest: second,
    backup: null,
  });
  expect(parseEnvFile(host.config)).toMatchObject({
    XCA_PORTAL_IMAGE: frontend + second,
    XCA_BACKEND_IMAGE: REPO + OLD,
    XCA_MANIFEST_DIGEST: ui.manifestDigest,
  });
  expect((await host.run("update", ...args(ui))).status).toBe("SKIPPED");
  expect((await host.run("rollback", ...args(original))).activePortalDigest).toBe(first);
  expect(events).toEqual(["prepare", second, "prepare", first]);
  expect(host.changes).toEqual(["pull", "pull"]);
  expect(
    (await host.run("history")).history?.some(
      (entry) => entry.manifestDigest === ui.manifestDigest,
    ),
  ).toBe(true);
});

test.each([api, both])(
  "backend changes preserve paired backups and replace only changed services",
  async (entry) => {
    const { host, events } = await installed();
    const result = await host.run("update", ...args(entry));
    expect(result).toMatchObject({
      status: "PASS",
      activeDigest: NEW,
      activePortalDigest: entry === api ? first : second,
    });
    expect(result.backup?.pair).toBeDefined();
    expect(events).toEqual(entry === api ? [] : ["prepare", second]);
    expect(parseEnvFile(host.config).XCA_BACKEND_IMAGE).toBe(REPO + NEW);
  },
);

test("failed joint verification restores both services without restoring data", async () => {
  const { host, active } = await installed();
  host.failure = "probe";
  expect(await host.run("update", ...args(both))).toMatchObject({
    status: "FAILED",
    rollbackStatus: "PASS",
    activeDigest: OLD,
    activePortalDigest: first,
  });
  expect(active()).toBe(first);
  expect(host.current).toBe(OLD);
  expect(parseEnvFile(host.config).XCA_MANIFEST_DIGEST).toBe(original.manifestDigest);
});

test("uploads changes only the API and a missing registered portal is never adopted again", async () => {
  const { host, events } = await installed();
  expect((await host.run("uploads", "--gallery", "true", "--yes")).status).toBe("PASS");
  expect(events).toEqual([]);
  expect((await host.run("check")).status).toBe("PASS");
  expect((await host.run("update", "--digest", OLD, "--yes")).status).toBe("FAILED");
  const text = readFileSync(host.config, "utf8");
  writeSecretFile(
    host.config,
    text.replace(/^(?:XCA_PORTAL_|PORTAL_|XCA_MANIFEST_|NUXT_SITE_).*\n/gm, ""),
  );
  expect((await host.run("update", ...adopt)).error).toContain("configuration is missing");
});

test.each(["current", "target", "missing", "candidate", "probe"])(
  "%s failure keeps the old combination",
  async (failure) => {
    const { host, active } = await installed();
    host.failure = failure;
    expect((await host.run("update", ...args(ui))).status).toBe("FAILED");
    expect(active()).toBe(first);
    expect(parseEnvFile(host.config).XCA_MANIFEST_DIGEST).toBe(original.manifestDigest);
    expect(host.changes).toEqual(["candidate", "probe"].includes(failure) ? ["pull"] : []);
  },
);

test("concurrent edits block writeback and require manual reconciliation", async () => {
  const { host } = await installed();
  host.failure = "concurrent";
  const result = await host.run("update", ...args(ui));
  expect(result.exitCode).toBe(3);
  expect(readFileSync(host.config, "utf8")).toContain("# operator");
  expect((await host.run("recover", "--deployment-id", result.id, "--yes")).status).toBe("FAILED");
  expect(host.changes).toEqual(["pull"]);
});
