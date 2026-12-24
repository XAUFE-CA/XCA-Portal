import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  applyReviewed,
  assertReleaseIndex,
  parseProtectedDigests,
  parseReviewedVersions,
  planRetention,
  protectedPackages,
} from "../ci/package-retention.mjs";

const day = 86_400_000;
const now = Date.parse("2026-12-10T00:00:00Z");
const digest = (n: number) => `sha256:${n.toString(16).padStart(64, "0")}`;
const iso = (daysAgo: number) => new Date(now - daysAgo * day).toISOString();
const tag = (n: number) => `sha-${n.toString(16).padStart(12, "0")}`;
const version = (id: number, age = 40 + id, tags = [tag(id)]) => ({
  id,
  name: digest(id),
  created_at: iso(age),
  updated_at: iso(age),
  metadata: { container: { tags } },
});
const newer = () => Array.from({ length: 10 }, (_, i) => version(i + 1));

function indexShape() {
  const manifest = (n: number, platform: { os: string; architecture: string }) => ({
    digest: digest(n),
    mediaType: "application/vnd.oci.image.manifest.v1+json",
    platform,
  });
  const attestation = (n: number, subject: number) => ({
    ...manifest(n, { os: "unknown", architecture: "unknown" }),
    annotations: {
      "vnd.docker.reference.type": "attestation-manifest",
      "vnd.docker.reference.digest": digest(subject),
    },
  });
  return {
    schemaVersion: 2,
    mediaType: "application/vnd.oci.image.index.v1+json",
    manifests: [
      manifest(51, { os: "linux", architecture: "amd64" }),
      manifest(52, { os: "linux", architecture: "arm64" }),
      attestation(53, 51),
      attestation(54, 52),
    ],
  };
}

function indexPayload(shape = indexShape()) {
  const bytes = Buffer.from(JSON.stringify(shape));
  return { bytes, digest: `sha256:${createHash("sha256").update(bytes).digest("hex")}` };
}

test("retention keeps recent, deployed, rollback, untagged, and non-release versions", () => {
  const versions = [
    ...newer(),
    version(11),
    version(12),
    version(13, 65, []),
    version(14, 65, [tag(14), "v1.0.0"]),
    version(15, 65, [`sha-${"a".repeat(64)}.sig`]),
    { ...version(16), updated_at: iso(2) },
    version(17, 29),
  ];
  const { candidates } = planRetention(versions, parseProtectedDigests(digest(12)), now);
  expect(candidates.map(({ id }) => id)).toEqual([10, 11]);
  expect(() => planRetention([...versions, versions[0]], new Set(), now)).toThrow("Duplicate");
});

test("only complete explicit IDs and digests are accepted for review and protection", () => {
  const { role, reviewed } = parseReviewedVersions(
    `frontend:11@${digest(11)}, frontend:12@${digest(12)}`,
  );
  expect(role).toBe("frontend");
  expect([...reviewed]).toEqual([
    [11, digest(11)],
    [12, digest(12)],
  ]);
  expect(() => parseReviewedVersions("11 12")).toThrow();
  expect(() => parseReviewedVersions(`11@${digest(11)}`)).toThrow();
  expect(() =>
    parseReviewedVersions(`frontend:11@${digest(11)} backend:12@${digest(12)}`),
  ).toThrow();
  expect(() =>
    parseReviewedVersions(`backend:11@${digest(11)} backend:11@${digest(12)}`),
  ).toThrow();
  expect(() => parseProtectedDigests("latest")).toThrow();
});

test("pinned combinations retain reused roots, platform children and legacy backend only", () => {
  const image = (role: string, id: number) => ({
    image: `ghcr.io/xaufe-ca/xca-portal-${role}@${digest(id)}`,
    platforms: { "linux/amd64": digest(id + 1), "linux/arm64": digest(id + 2) },
  });
  const a = "a".repeat(40);
  const b = "b".repeat(40);
  const resolve = ({ release }: { release: string }) => ({
    frontend: image("frontend", release === `portal-${a}` ? 11 : 14),
    backend: image("backend", 17),
  });
  const pins = `${a}@${digest(1)} ${b}@${digest(2)}`;
  const packages = protectedPackages(pins, resolve, digest(20));
  const versions = [...newer(), ...Array.from({ length: 10 }, (_, i) => version(i + 11))];
  const candidates = (set: Set<string>) =>
    planRetention(versions, set, now).candidates.map(({ id }) => id);
  expect(candidates(packages.frontend)).toEqual([17, 18, 19, 20]);
  expect(candidates(packages.backend)).toEqual([11, 12, 13, 14, 15, 16]);
  expect(() => protectedPackages("", resolve)).toThrow();
  expect(() => protectedPackages(`${pins} ${a}@${digest(2)}`, resolve)).toThrow("Conflicting");
  expect(() =>
    protectedPackages(pins, () => {
      throw new Error("Untrusted release");
    }),
  ).toThrow("Untrusted release");
});

test("require verified OCI index bytes, both platforms, and reference-matched attestations", () => {
  const { bytes, digest: root } = indexPayload();
  expect([...assertReleaseIndex(bytes, root)]).toEqual([
    ["amd64", digest(51)],
    ["arm64", digest(52)],
  ]);
  expect(() => assertReleaseIndex(bytes, digest(11))).toThrow("reviewed digest");
  const shape = indexShape();
  shape.manifests.pop();
  const incomplete = indexPayload(shape);
  expect(() => assertReleaseIndex(incomplete.bytes, incomplete.digest)).toThrow("attestations");
});

function applyFixture() {
  const index = indexPayload();
  const old = { ...version(11), name: index.digest };
  const protectedDigests = parseProtectedDigests(digest(1));
  const deleted: number[] = [];
  return {
    old,
    deleted,
    options: {
      plans: {
        frontend: planRetention([...newer(), old], protectedDigests, now),
        backend: planRetention(newer(), protectedDigests, now),
      },
      packages: { frontend: protectedDigests, backend: protectedDigests },
      ...parseReviewedVersions(`frontend:11@${old.name}`),
      confirmation: "delete reviewed frontend versions",
      currentVersion: async () => old,
      inspectIndex: async () => index.bytes,
      deleteVersion: async (id: number) => {
        deleted.push(id);
      },
    },
  };
}

test("apply requires confirmation, protected digests and a matching reviewed version", async () => {
  const { options, deleted } = applyFixture();
  await expect(applyReviewed({ ...options, confirmation: "" })).rejects.toThrow();
  await expect(
    applyReviewed({ ...options, confirmation: "delete reviewed backend versions" }),
  ).rejects.toThrow();
  await expect(
    applyReviewed({ ...options, packages: { ...options.packages, backend: new Set() } }),
  ).rejects.toThrow();
  await expect(
    applyReviewed({
      ...options,
      packages: { ...options.packages, backend: new Set([digest(99)]) },
    }),
  ).rejects.toThrow("missing");
  await expect(
    applyReviewed({ ...options, reviewed: new Map([[10, digest(10)]]) }),
  ).rejects.toThrow("eligible");
  expect(deleted).toEqual([]);
  await applyReviewed(options);
  expect(deleted).toEqual([11]);
});

test("apply rechecks live metadata and stops on tag changes", async () => {
  const { options, old, deleted } = applyFixture();
  await expect(
    applyReviewed({
      ...options,
      currentVersion: async () => ({
        ...old,
        metadata: { container: { tags: [tag(11), "keep"] } },
      }),
    }),
  ).rejects.toThrow("changed");
  expect(deleted).toEqual([]);
});

test("scheduled workflow is read-only and manual writes need explicit opt-in", () => {
  const workflow = readFileSync(".github/workflows/package-retention.yml", "utf8");
  const [audit, apply] = workflow.split(/\n {2}apply:\n/);
  expect(audit).toContain("packages: read");
  expect(audit).not.toContain("packages: write");
  expect(apply).toContain("github.event_name == 'workflow_dispatch'");
  expect(apply).toContain("vars.GHCR_RETENTION_APPLY_ENABLED == 'true'");
  expect(apply).toContain("environment: ghcr-retention");
});
