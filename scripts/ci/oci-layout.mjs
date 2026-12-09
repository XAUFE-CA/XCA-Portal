#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const OCI_INDEX_MEDIA_TYPE = "application/vnd.oci.image.index.v1+json";
const DOCKER_MANIFEST_LIST_MEDIA_TYPE = "application/vnd.docker.distribution.manifest.list.v2+json";

function sha256Digest(buffer) {
  return `sha256:${createHash("sha256").update(buffer).digest("hex")}`;
}

function assert(condition, message) {
  if (!condition) throw new Error(`OCI layout verification failed: ${message}`);
}

function readVerifiedBlob(layoutDir, descriptor, label) {
  const digest = String(descriptor?.digest ?? "");
  assert(/^sha256:[0-9a-f]{64}$/.test(digest), `${label} has invalid digest: ${digest}`);
  const blobPath = join(layoutDir, "blobs", "sha256", digest.slice("sha256:".length));
  assert(existsSync(blobPath), `${label} blob missing: ${blobPath}`);
  const bytes = readFileSync(blobPath);
  if (typeof descriptor.size === "number") {
    assert(
      bytes.length === descriptor.size,
      `${label} size mismatch: ${bytes.length} != ${descriptor.size}`,
    );
  }
  const actual = sha256Digest(bytes);
  assert(actual === digest, `${label} digest mismatch: ${actual} != ${digest}`);
  return bytes;
}

function verifyManifestAndBlobs(layoutDir, descriptor, label) {
  const bytes = readVerifiedBlob(layoutDir, descriptor, `${label} manifest`);
  const manifest = JSON.parse(bytes.toString("utf8"));
  const configBytes = readVerifiedBlob(layoutDir, manifest.config, `${label} config`);
  const config = JSON.parse(configBytes.toString("utf8"));
  const layers = Array.isArray(manifest.layers) ? manifest.layers : [];
  assert(layers.length > 0, `${label} manifest has no layers`);
  for (let i = 0; i < layers.length; i += 1) {
    readVerifiedBlob(layoutDir, layers[i], `${label} layer[${i}]`);
  }
  return {
    digest: descriptor.digest,
    configDigest: manifest.config.digest,
    diffIds: Array.isArray(config?.rootfs?.diff_ids) ? config.rootfs.diff_ids : [],
  };
}

// Verifies an OCI Image Layout exported by Buildx (multi-arch index + platform manifests + attestations).
// 校验 Buildx 导出的 OCI 镜像布局（多架构索引、各平台清单、配置与层摘要及证明清单）。
export function verifyOciLayout(layoutDir, options = {}) {
  const absDir = resolve(layoutDir);
  const markerPath = join(absDir, "oci-layout");
  const indexPath = join(absDir, "index.json");
  assert(existsSync(markerPath), `missing oci-layout marker in ${absDir}`);
  assert(existsSync(indexPath), `missing index.json in ${absDir}`);

  const marker = JSON.parse(readFileSync(markerPath, "utf8"));
  assert(
    marker.imageLayoutVersion === "1.0.0",
    `unsupported imageLayoutVersion: ${marker.imageLayoutVersion}`,
  );

  const rootIndex = JSON.parse(readFileSync(indexPath, "utf8"));
  assert(
    Array.isArray(rootIndex.manifests) && rootIndex.manifests.length === 1,
    "index.json must contain exactly one top-level index descriptor",
  );
  const topDescriptor = rootIndex.manifests[0];
  assert(
    topDescriptor.mediaType === OCI_INDEX_MEDIA_TYPE ||
      topDescriptor.mediaType === DOCKER_MANIFEST_LIST_MEDIA_TYPE,
    `top-level descriptor must be an OCI index, got ${topDescriptor.mediaType}`,
  );
  if (options.expectedIndexDigest) {
    assert(
      topDescriptor.digest === options.expectedIndexDigest,
      `OCI index digest mismatch: ${topDescriptor.digest} != ${options.expectedIndexDigest}`,
    );
  }

  const indexBytes = readVerifiedBlob(absDir, topDescriptor, "top-level OCI index");
  const imageIndex = JSON.parse(indexBytes.toString("utf8"));
  assert(
    Array.isArray(imageIndex.manifests) && imageIndex.manifests.length > 0,
    "OCI image index has no manifests",
  );

  const platforms = {};
  const attestations = [];
  for (const desc of imageIndex.manifests) {
    const refType = desc.annotations?.["vnd.docker.reference.type"];
    if (refType === "attestation-manifest") {
      verifyManifestAndBlobs(
        absDir,
        desc,
        `attestation(${desc.annotations?.["vnd.docker.reference.digest"] ?? "unknown"})`,
      );
      attestations.push({
        digest: desc.digest,
        subjectDigest: desc.annotations?.["vnd.docker.reference.digest"] ?? "",
      });
      continue;
    }
    const os = desc.platform?.os;
    const arch = desc.platform?.architecture;
    if (!os || !arch || (os === "unknown" && arch === "unknown")) continue;
    const key = `${os}/${arch}`;
    platforms[key] = verifyManifestAndBlobs(absDir, desc, key);
  }

  const requiredPlatforms = options.requiredPlatforms ?? ["linux/amd64", "linux/arm64"];
  for (const plat of requiredPlatforms) {
    assert(Boolean(platforms[plat]), `missing required platform manifest: ${plat}`);
  }
  if (options.requireAttestations !== false) {
    for (const plat of requiredPlatforms) {
      const targetDigest = platforms[plat].digest;
      assert(
        attestations.some((att) => att.subjectDigest === targetDigest),
        `missing OCI attestation manifest referencing ${plat} (${targetDigest})`,
      );
    }
  }

  return {
    indexDigest: topDescriptor.digest,
    indexMediaType: topDescriptor.mediaType,
    platforms,
    attestationCount: attestations.length,
    attestations,
  };
}

// Verifies that a Docker daemon image loaded from the OCI layout matches the exact platform rootfs DiffIDs.
// 校验加载至 Docker 守护进程的平台镜像与 OCI 布局中的 rootfs DiffIDs 完全一致。
export function verifyLoadedImage(layoutDir, platform, imageRef, inspectFn) {
  const summary = verifyOciLayout(layoutDir, {
    requiredPlatforms: [platform],
    requireAttestations: false,
  });
  const expectedDiffIds = summary.platforms[platform].diffIds;
  assert(expectedDiffIds.length > 0, `OCI config for ${platform} has empty rootfs.diff_ids`);

  const inspected = inspectFn
    ? inspectFn(imageRef)
    : (() => {
        const res = spawnSync("docker", ["image", "inspect", imageRef], {
          encoding: "utf8",
          windowsHide: true,
        });
        assert(
          !res.error && res.status === 0,
          `docker image inspect ${imageRef} failed: ${res.stderr || res.error?.message}`,
        );
        return JSON.parse(res.stdout)[0];
      })();

  const actualDiffIds = Array.isArray(inspected?.RootFS?.Layers) ? inspected.RootFS.Layers : [];
  assert(
    actualDiffIds.length === expectedDiffIds.length &&
      actualDiffIds.every((id, i) => id === expectedDiffIds[i]),
    `loaded image ${imageRef} RootFS.Layers do not match OCI layout ${platform} DiffIDs`,
  );
  return {
    platform,
    imageRef,
    manifestDigest: summary.platforms[platform].digest,
    layerCount: actualDiffIds.length,
  };
}

// Verifies that the published GHCR digest file and optional raw remote manifest match the verified OCI index digest.
// 校验推送后记录的摘要及远端原始清单哈希与已验收的 OCI 索引摘要完全一致。
export function verifyPublishedDigest({ expectedDigest, digestFile, remoteManifestFile }) {
  assert(
    /^sha256:[0-9a-f]{64}$/.test(String(expectedDigest ?? "")),
    `invalid expectedDigest: ${expectedDigest}`,
  );
  const published = readFileSync(resolve(digestFile), "utf8").trim();
  assert(
    published === expectedDigest,
    `published digest mismatch: ${published} != verified ${expectedDigest}`,
  );
  if (remoteManifestFile) {
    const rawBytes = readFileSync(resolve(remoteManifestFile));
    const remoteDigest = sha256Digest(rawBytes);
    assert(
      remoteDigest === expectedDigest,
      `remote GHCR manifest hash mismatch: ${remoteDigest} != verified ${expectedDigest}`,
    );
  }
  return { verifiedDigest: expectedDigest };
}

function parseCliArgs(argv) {
  const [command, ...rest] = argv;
  const opts = {};
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === "--dir") opts.dir = rest[++i];
    else if (arg === "--expected-index-digest") opts.expectedIndexDigest = rest[++i];
    else if (arg === "--expected-digest") opts.expectedDigest = rest[++i];
    else if (arg === "--digest-file") opts.digestFile = rest[++i];
    else if (arg === "--remote-manifest-file") opts.remoteManifestFile = rest[++i];
    else if (arg === "--platform") opts.platform = rest[++i];
    else if (arg === "--image") opts.image = rest[++i];
    else if (arg === "--out") opts.out = rest[++i];
    else if (arg === "--github-output") opts.githubOutput = rest[++i];
    else throw new Error(`Unknown option: ${arg}`);
  }
  return { command, opts };
}

function runCli() {
  const { command, opts } = parseCliArgs(process.argv.slice(2));
  if (command === "verify") {
    const result = verifyOciLayout(opts.dir, {
      expectedIndexDigest: opts.expectedIndexDigest,
    });
    if (opts.out) {
      writeFileSync(resolve(opts.out), `${JSON.stringify(result, null, 2)}\n`, "utf8");
    }
    if (opts.githubOutput) {
      const lines = [
        `index_digest=${result.indexDigest}`,
        `amd64_digest=${result.platforms["linux/amd64"].digest}`,
        `arm64_digest=${result.platforms["linux/arm64"].digest}`,
        `attestation_count=${result.attestationCount}`,
      ];
      appendFileSync(opts.githubOutput, `${lines.join("\n")}\n`, "utf8");
    }
    console.log(
      `Verified OCI layout: index=${result.indexDigest} amd64=${result.platforms["linux/amd64"].digest} arm64=${result.platforms["linux/arm64"].digest} attestations=${result.attestationCount}`,
    );
    return;
  }
  if (command === "verify-loaded") {
    const result = verifyLoadedImage(opts.dir, opts.platform, opts.image);
    console.log(
      `Verified loaded image ${result.imageRef} matches OCI layout ${result.platform} (${result.manifestDigest}, ${result.layerCount} layers)`,
    );
    return;
  }
  if (command === "verify-published") {
    const result = verifyPublishedDigest({
      expectedDigest: opts.expectedDigest,
      digestFile: opts.digestFile,
      remoteManifestFile: opts.remoteManifestFile,
    });
    console.log(
      `Verified published GHCR digest matches accepted candidate: ${result.verifiedDigest}`,
    );
    return;
  }
  throw new Error(
    "Usage: node scripts/ci/oci-layout.mjs <verify|verify-loaded|verify-published> [options]",
  );
}

const isMain =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  try {
    runCli();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
