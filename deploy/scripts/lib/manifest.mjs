import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_SCHEMA } from "./database.mjs";

export const REPOSITORY = "XAUFE-CA/XCA-Portal";
const FILE = "portal-release.json";
const TAG = /^portal-[0-9a-f]{40}$/;
const SHA = /^[0-9a-f]{40}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const RUN = /^https:\/\/github\.com\/XAUFE-CA\/XCA-Portal\/actions\/runs\/[1-9][0-9]*$/;

export function official(role) {
  if (role !== "frontend" && role !== "backend") throw new Error("Invalid image role");
  return `ghcr.io/xaufe-ca/xca-portal-${role}`;
}

export function matches(pattern, value) {
  return typeof value === "string" && pattern.test(value);
}

function exact(value, keys) {
  return (
    value !== null &&
    typeof value === "object" &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function validateImage(role, entry) {
  const platforms = entry?.platforms;
  if (
    !exact(entry, ["image", "revision", "platforms"]) ||
    !matches(SHA, entry.revision) ||
    typeof entry.image !== "string" ||
    !entry.image.startsWith(`${official(role)}@`) ||
    !matches(DIGEST, entry.image.slice(official(role).length + 1)) ||
    !exact(platforms, ["linux/amd64", "linux/arm64"]) ||
    !Object.values(platforms).every((digest) => matches(DIGEST, digest)) ||
    platforms["linux/amd64"] === platforms["linux/arm64"]
  ) {
    throw new Error(`Invalid ${role} manifest entry`);
  }
  Object.freeze(platforms);
  Object.freeze(entry);
}

export function validateManifest(data, revision) {
  if (
    !exact(data, [
      "version",
      "revision",
      "minCli",
      "schema",
      "compatibility",
      "frontend",
      "backend",
    ]) ||
    data.version !== 1 ||
    data.minCli !== 1 ||
    !Number.isInteger(data.schema) ||
    data.schema < 22 ||
    data.schema > MAX_SCHEMA ||
    !matches(SHA, data.revision) ||
    data.revision !== revision ||
    !matches(RUN, data.compatibility)
  ) {
    throw new Error("Invalid or incompatible portal release manifest");
  }
  validateImage("frontend", data.frontend);
  validateImage("backend", data.backend);
}

function selectAsset(ctx, release, manifestDigest) {
  if (
    (release !== undefined && !matches(TAG, release)) ||
    (manifestDigest !== undefined && !matches(DIGEST, manifestDigest))
  ) {
    throw new Error("Invalid portal release tag or manifest digest");
  }
  const selector = release === undefined ? "latest" : `tags/${release}`;
  const path = `repos/${REPOSITORY}/releases/${selector}`;
  const result = JSON.parse(ctx.run("gh", ["api", "--hostname", "github.com", path]));
  const assets = Array.isArray(result?.assets) ? result.assets.filter((a) => a?.name === FILE) : [];
  const asset = assets[0];
  if (
    result?.draft !== false ||
    result.prerelease !== false ||
    !matches(TAG, result.tag_name) ||
    (release !== undefined && result.tag_name !== release) ||
    assets.length !== 1 ||
    asset.state !== "uploaded" ||
    !Number.isSafeInteger(asset.id) ||
    asset.id < 1 ||
    !matches(DIGEST, asset.digest) ||
    (manifestDigest !== undefined && asset.digest !== manifestDigest)
  ) {
    throw new Error("Missing, ambiguous or mismatched portal release asset");
  }
  return { release: result.tag_name, id: asset.id, manifestDigest: asset.digest };
}

// Verify exactly the downloaded bytes before interpreting any deployment fields.
// 在解析部署字段前，先验证下载原文的摘要和来源。
export function downloadManifest(ctx, selector, verifyProvenance) {
  const { release, id, manifestDigest } = selectAsset(
    ctx,
    selector.release,
    selector.manifestDigest,
  );
  const path = `repos/${REPOSITORY}/releases/assets/${id}`;
  const raw = ctx.run(
    "gh",
    ["api", "--hostname", "github.com", "-H", "Accept: application/octet-stream", path],
    { raw: true },
  );
  if (`sha256:${createHash("sha256").update(raw).digest("hex")}` !== manifestDigest) {
    throw new Error("Portal manifest digest mismatch");
  }
  const dir = mkdtempSync(join(tmpdir(), "xca-release-"));
  try {
    const file = join(dir, FILE);
    writeFileSync(file, raw, { flag: "wx", mode: 0o600 });
    const revision = verifyProvenance(ctx, manifestDigest, FILE, file);
    if (`portal-${revision}` !== release) throw new Error("Portal manifest source mismatch");
    const data = JSON.parse(raw);
    validateManifest(data, revision);
    return Object.freeze({ ...data, release, manifestDigest });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
