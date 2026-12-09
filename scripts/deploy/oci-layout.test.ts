import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  verifyLoadedImage,
  verifyOciLayout,
  verifyPublishedDigest,
} from "../../scripts/ci/oci-layout.mjs";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function writeBlob(layoutDir: string, content: string | Buffer) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
  const hex = createHash("sha256").update(buf).digest("hex");
  const blobDir = join(layoutDir, "blobs", "sha256");
  mkdirSync(blobDir, { recursive: true });
  writeFileSync(join(blobDir, hex), buf);
  return { digest: `sha256:${hex}`, size: buf.length, bytes: buf };
}

function makePlatformEntry(dir: string, arch: string) {
  const layer = writeBlob(dir, `layer-bytes-${arch}`);
  const diffId = layer.digest;
  const config = writeBlob(
    dir,
    JSON.stringify({
      architecture: arch,
      os: "linux",
      rootfs: { type: "layers", diff_ids: [diffId] },
    }),
  );
  const manifest = writeBlob(
    dir,
    JSON.stringify({
      schemaVersion: 2,
      mediaType: "application/vnd.oci.image.manifest.v1+json",
      config: {
        mediaType: "application/vnd.oci.image.config.v1+json",
        digest: config.digest,
        size: config.size,
      },
      layers: [
        {
          mediaType: "application/vnd.oci.image.layer.v1.tar+gzip",
          digest: layer.digest,
          size: layer.size,
        },
      ],
    }),
  );
  return {
    manifest,
    diffId,
    descriptor: {
      mediaType: "application/vnd.oci.image.manifest.v1+json",
      digest: manifest.digest,
      size: manifest.size,
      platform: { os: "linux", architecture: arch },
    },
  };
}

function makeAttestationDescriptor(dir: string, subjectDigest: string) {
  const attLayer = writeBlob(dir, `spdx-and-slsa-for-${subjectDigest}`);
  const attConfig = writeBlob(
    dir,
    JSON.stringify({ rootfs: { type: "layers", diff_ids: [attLayer.digest] } }),
  );
  const attManifest = writeBlob(
    dir,
    JSON.stringify({
      schemaVersion: 2,
      mediaType: "application/vnd.oci.image.manifest.v1+json",
      config: {
        mediaType: "application/vnd.oci.image.config.v1+json",
        digest: attConfig.digest,
        size: attConfig.size,
      },
      layers: [
        {
          mediaType: "application/vnd.in-toto+json",
          digest: attLayer.digest,
          size: attLayer.size,
        },
      ],
    }),
  );
  return {
    mediaType: "application/vnd.oci.image.manifest.v1+json",
    digest: attManifest.digest,
    size: attManifest.size,
    platform: { os: "unknown", architecture: "unknown" },
    annotations: {
      "vnd.docker.reference.type": "attestation-manifest",
      "vnd.docker.reference.digest": subjectDigest,
    },
  };
}

function buildSyntheticOciLayout(includeAttestations = true) {
  const dir = mkdtempSync(join(tmpdir(), "xca-oci-layout-test-"));
  tempDirs.push(dir);
  writeFileSync(join(dir, "oci-layout"), JSON.stringify({ imageLayoutVersion: "1.0.0" }));

  const amd64 = makePlatformEntry(dir, "amd64");
  const arm64 = makePlatformEntry(dir, "arm64");
  const indexManifests: Array<Record<string, unknown>> = [amd64.descriptor, arm64.descriptor];
  if (includeAttestations) {
    indexManifests.push(
      makeAttestationDescriptor(dir, amd64.manifest.digest),
      makeAttestationDescriptor(dir, arm64.manifest.digest),
    );
  }

  const imageIndex = writeBlob(
    dir,
    JSON.stringify({
      schemaVersion: 2,
      mediaType: "application/vnd.oci.image.index.v1+json",
      manifests: indexManifests,
    }),
  );
  writeFileSync(
    join(dir, "index.json"),
    JSON.stringify({
      schemaVersion: 2,
      mediaType: "application/vnd.oci.image.index.v1+json",
      manifests: [
        {
          mediaType: "application/vnd.oci.image.index.v1+json",
          digest: imageIndex.digest,
          size: imageIndex.size,
        },
      ],
    }),
  );
  return { dir, imageIndex, amd64, arm64 };
}

test("verifyOciLayout validates multi-arch index, blobs, attestations and rejects tampering", () => {
  const { dir, imageIndex, amd64, arm64 } = buildSyntheticOciLayout(true);
  const summary = verifyOciLayout(dir, { expectedIndexDigest: imageIndex.digest });
  expect(summary.indexDigest).toBe(imageIndex.digest);
  expect(summary.platforms["linux/amd64"]?.digest).toBe(amd64.manifest.digest);
  expect(summary.platforms["linux/arm64"]?.digest).toBe(arm64.manifest.digest);
  expect(summary.attestationCount).toBe(2);

  expect(() =>
    verifyOciLayout(dir, {
      expectedIndexDigest:
        "sha256:0000000000000000000000000000000000000000000000000000000000000000",
    }),
  ).toThrow(/index digest mismatch/);

  // Corrupt one manifest blob and confirm cryptographic verification rejects it.
  const corruptedPath = join(dir, "blobs", "sha256", amd64.manifest.digest.slice("sha256:".length));
  writeFileSync(corruptedPath, "corrupted-bytes");
  expect(() => verifyOciLayout(dir)).toThrow(/size mismatch|digest mismatch/);
});

test("verifyOciLayout rejects layouts missing OCI attestations", () => {
  const { dir } = buildSyntheticOciLayout(false);
  expect(() => verifyOciLayout(dir)).toThrow(/missing OCI attestation manifest/);
});

test("verifyLoadedImage enforces DiffID identity between OCI layout and Docker daemon image", () => {
  const { dir, amd64 } = buildSyntheticOciLayout(true);
  const ok = verifyLoadedImage(dir, "linux/amd64", "xca-portal-backend:verify-amd64", () => ({
    RootFS: { Layers: [amd64.diffId] },
  }));
  expect(ok.manifestDigest).toBe(amd64.manifest.digest);

  expect(() =>
    verifyLoadedImage(dir, "linux/amd64", "xca-portal-backend:verify-amd64", () => ({
      RootFS: {
        Layers: ["sha256:ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"],
      },
    })),
  ).toThrow(/RootFS\.Layers do not match/);
});

test("verifyPublishedDigest enforces exact match on digest file and raw remote manifest", () => {
  const { dir, imageIndex } = buildSyntheticOciLayout(true);
  const digestFile = join(dir, "published-digest.txt");
  const remoteFile = join(dir, "remote-index.json");
  writeFileSync(digestFile, `${imageIndex.digest}\n`);
  writeFileSync(remoteFile, imageIndex.bytes);

  expect(
    verifyPublishedDigest({
      expectedDigest: imageIndex.digest,
      digestFile,
      remoteManifestFile: remoteFile,
    }).verifiedDigest,
  ).toBe(imageIndex.digest);

  writeFileSync(remoteFile, Buffer.from("modified-remote-manifest"));
  expect(() =>
    verifyPublishedDigest({
      expectedDigest: imageIndex.digest,
      digestFile,
      remoteManifestFile: remoteFile,
    }),
  ).toThrow(/remote GHCR manifest hash mismatch/);

  writeFileSync(
    digestFile,
    "sha256:1111111111111111111111111111111111111111111111111111111111111111\n",
  );
  expect(() => verifyPublishedDigest({ expectedDigest: imageIndex.digest, digestFile })).toThrow(
    /published digest mismatch/,
  );
});
