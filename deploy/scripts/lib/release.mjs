import { createHash } from "node:crypto";
import { assertReleaseIndex } from "../../../scripts/ci/package-retention.mjs";
import { MAX_SCHEMA } from "./database.mjs";
import { downloadManifest, matches, official, REPOSITORY, validateManifest } from "./manifest.mjs";
import { parseImageReference } from "./validate.mjs";

const SOURCE = `https://github.com/${REPOSITORY}`;
const MAIN = "refs/heads/main";
const WORKFLOW = ".github/workflows/quality.yml";
const IDENTITY = `${SOURCE}/${WORKFLOW}@${MAIN}`;
const ISSUER = "https://token.actions.githubusercontent.com";
const SLSA = "https://slsa.dev/provenance/v1";
const OFFICIAL = official("backend");
const VERSIONS = "orgs/XAUFE-CA/packages/container/xca-portal-backend/versions";
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const RELEASE = /^sha-[0-9a-f]{12}$/;
const GIT_SHA = /^[0-9a-f]{40}$/;

const resolved = new WeakSet();

function parseResponse(output, label) {
  try {
    return JSON.parse(output);
  } catch {
    throw new Error(`Invalid ${label} JSON`);
  }
}

function imageRepository(ctx, role = "backend") {
  const prefix = ctx.env.DEPLOY_GHCR_MIRROR;
  const origin = official(role);
  if (prefix === undefined || prefix === "") return origin;
  const pathName = origin.slice("ghcr.io/".length);
  const [host, ...path] = typeof prefix === "string" ? prefix.split("/") : [];
  if (
    !host?.includes(".") ||
    host.split(".").some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
    path.some((part) => !/^[a-z0-9]+(?:[._-][a-z0-9]+)*$/.test(part)) ||
    prefix.length + 1 + pathName.length > 255
  ) {
    throw new Error(
      "DEPLOY_GHCR_MIRROR must be a lowercase registry host with optional path prefix",
    );
  }
  return `${prefix}/${pathName}`;
}

export function verifyImageName(ctx, image, role = "backend") {
  const repository = imageRepository(ctx, role);
  if (typeof image !== "string") throw new Error(`Expected a pinned ${role} image`);
  const { digest } = parseImageReference(image);
  if (!digest || (image !== `${official(role)}@${digest}` && image !== `${repository}@${digest}`)) {
    throw new Error(
      `Expected the official ${role} image or its configured mirror pinned by digest`,
    );
  }
  return digest;
}

function github(ctx, path) {
  return parseResponse(ctx.run("gh", ["api", "--hostname", "github.com", path]), "GitHub API");
}

// A discovery mirror supplies hints only and never receives GitHub authentication.
// 发现镜像仅提供候选版本，不接收 GitHub 认证信息。
function packagePage(ctx, page) {
  const path = `${VERSIONS}?state=active&per_page=100&page=${page}`;
  const mirror = ctx.env.DEPLOY_GITHUB_MIRROR;
  if (mirror === undefined || mirror === "") return github(ctx, path);
  if (
    !matches(/^https:\/\/[a-z0-9.-]+(?::[0-9]+)?(?:\/[a-zA-Z0-9._-]+)*$/, mirror) ||
    !URL.canParse(mirror) ||
    new URL(mirror).href.replace(/\/$/, "") !== mirror
  ) {
    throw new Error("DEPLOY_GITHUB_MIRROR must be an HTTPS API base without a trailing slash");
  }
  const output = ctx.run(
    "curl",
    [
      "--disable",
      "--proto",
      "=https",
      "--fail",
      "--silent",
      "--show-error",
      "--url",
      `${mirror}/${path}`,
    ],
    {
      env: { GH_TOKEN: "", GITHUB_TOKEN: "", GH_ENTERPRISE_TOKEN: "", GITHUB_ENTERPRISE_TOKEN: "" },
    },
  );
  return parseResponse(output, "GitHub mirror");
}

function platform(ctx) {
  const value = ctx.run("docker", ["version", "--format", "{{.Server.Os}}/{{.Server.Arch}}"]);
  if (value !== "linux/amd64" && value !== "linux/arm64") {
    throw new Error("The backend requires Docker on linux/amd64 or linux/arm64");
  }
  return value;
}

// Hash the exact OCI document rather than a platform manifest or reformatted JSON.
// 对 OCI 索引原文计算摘要，不用平台清单或重新格式化的 JSON。
function remoteDigest(ctx, ref, expected, platforms) {
  const raw = ctx.run("docker", ["buildx", "imagetools", "inspect", "--raw", ref], { raw: true });
  const bytes = Buffer.from(raw);
  const digest = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
  if (expected !== undefined && digest !== expected) {
    throw new Error("Registry manifest differs from the requested digest");
  }
  try {
    const children = assertReleaseIndex(bytes, digest);
    if (platforms) {
      for (const [name, child] of Object.entries(platforms)) {
        if (children.get(name.slice(6)) !== child)
          throw new Error(`${name} platform digest mismatch`);
      }
    }
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error("Invalid registry manifest JSON");
    throw error;
  }
  return digest;
}

export function checkRegistry(ctx) {
  const digest = verifyImageName(ctx, ctx.env.XCA_BACKEND_IMAGE);
  platform(ctx);
  ctx.run("cosign", ["version"]);
  ctx.run("gh", ["attestation", "verify", "--help"]);
  github(ctx, `repos/${REPOSITORY}`);
  if (ctx.env.DEPLOY_GITHUB_MIRROR && !Array.isArray(packagePage(ctx, 1))) {
    throw new Error("Invalid GitHub mirror package list");
  }
  for (const repository of new Set([OFFICIAL, imageRepository(ctx)])) {
    remoteDigest(ctx, `${repository}@${digest}`, digest);
  }
}

export function listReleases(ctx) {
  const releases = new Map();
  for (let page = 1; page <= 100; page++) {
    const rows = packagePage(ctx, page);
    if (!Array.isArray(rows) || rows.length > 100) throw new Error("Invalid package list");
    for (const row of rows) {
      const tags = row?.metadata?.container?.tags;
      if (!Array.isArray(tags)) throw new Error("Missing package tags");
      if (tags.length !== 1 || !matches(RELEASE, tags[0])) continue;
      const release = tags[0];
      const created = Date.parse(row.created_at);
      if (!matches(DIGEST, row.name) || !Number.isFinite(created) || releases.has(release)) {
        throw new Error("Invalid or ambiguous backend package version");
      }
      releases.set(release, { release, digest: row.name, created });
    }
    if (rows.length < 100) {
      return [...releases.values()]
        .sort((a, b) => b.created - a.created)
        .map(({ release, digest }) => ({ release, digest }));
    }
  }
  throw new Error("Backend package pagination limit exceeded");
}

// Cosign may also return verified provenance bundles, which are not image signatures.
// Cosign 还可能返回已经验证的来源证明，不能用它代替镜像签名。
function verifySignature(ctx, digest, origin) {
  const output = ctx.run(
    "cosign",
    [
      "verify",
      "--certificate-identity",
      IDENTITY,
      "--certificate-oidc-issuer",
      ISSUER,
      "--output",
      "json",
      `${origin}@${digest}`,
    ],
    { timeout: 120_000 },
  );
  const signatures = parseResponse(output, "Cosign");
  if (
    !Array.isArray(signatures) ||
    !signatures.some(
      ({ critical }) =>
        (critical?.type === "https://sigstore.dev/cosign/sign/v1" ||
          critical?.type === "cosign container image signature") &&
        critical.image?.["docker-manifest-digest"] === digest,
    )
  ) {
    throw new Error("Missing Cosign image signature for the requested digest");
  }
}

// Only the verified certificate identifies the commit; compare the signed statement to it.
// 只从验证通过的证书确定提交，再与签名声明逐项比对。
function attestedRevision(result, digest, subject) {
  const certificate = result?.signature?.certificate;
  const revision = certificate?.sourceRepositoryDigest;
  const statement = result?.statement;
  const subjects = statement?.subject;
  const build = statement?.predicate?.buildDefinition;
  const workflow = build?.externalParameters?.workflow;
  const dependencies = build?.resolvedDependencies;
  if (
    !matches(GIT_SHA, revision) ||
    certificate.issuer !== ISSUER ||
    certificate.subjectAlternativeName !== IDENTITY ||
    certificate.sourceRepositoryURI !== SOURCE ||
    certificate.sourceRepositoryRef !== MAIN ||
    certificate.buildSignerDigest !== revision ||
    statement?.predicateType !== SLSA ||
    !Array.isArray(subjects) ||
    subjects.length !== 1 ||
    subjects[0]?.name !== subject ||
    subjects[0].digest?.sha256 !== digest.slice(7) ||
    build?.buildType !== "https://actions.github.io/buildtypes/workflow/v1" ||
    workflow?.repository !== SOURCE ||
    workflow.ref !== MAIN ||
    workflow.path !== WORKFLOW ||
    !Array.isArray(dependencies) ||
    dependencies.length !== 1 ||
    dependencies[0]?.uri !== `git+${SOURCE}@${MAIN}` ||
    dependencies[0].digest?.gitCommit !== revision
  ) {
    throw new Error("GitHub SLSA subject, workflow or source commit mismatch");
  }
  return revision;
}

function verifyProvenance(ctx, digest, subject, file) {
  const output = ctx.run("gh", [
    "attestation",
    "verify",
    file ?? `oci://${subject}@${digest}`,
    "--hostname",
    "github.com",
    "--repo",
    REPOSITORY,
    "--cert-identity",
    IDENTITY,
    "--cert-oidc-issuer",
    ISSUER,
    "--source-ref",
    MAIN,
    "--deny-self-hosted-runners",
    "--predicate-type",
    SLSA,
    "--format",
    "json",
  ]);
  const proofs = parseResponse(output, "GitHub SLSA");
  if (!Array.isArray(proofs) || !proofs.length) throw new Error("Missing GitHub SLSA attestation");
  const revisions = new Set(
    proofs.map((proof) => attestedRevision(proof?.verificationResult, digest, subject)),
  );
  if (revisions.size !== 1) throw new Error("Ambiguous GitHub SLSA source revision");
  return revisions.values().next().value;
}

// Follow immutable tree IDs on GitHub rather than interpreting the local checkout.
// 在 GitHub 上逐级读取不可变树对象，不从本地检出目录推断迁移版本。
function gitTree(ctx, sha) {
  if (!matches(GIT_SHA, sha)) throw new Error("Invalid Git tree ID");
  const result = github(ctx, `repos/${REPOSITORY}/git/trees/${sha}`);
  if (result?.sha !== sha || result.truncated !== false || !Array.isArray(result.tree)) {
    throw new Error("Missing, truncated or mismatched Git tree");
  }
  return result.tree;
}

function migrationTree(ctx, revision) {
  const commit = github(ctx, `repos/${REPOSITORY}/git/commits/${revision}`);
  if (commit?.sha !== revision) throw new Error("Git commit differs from the verified source");
  let tree = gitTree(ctx, commit.tree?.sha);
  for (const dir of ["backend", "migrations"]) {
    const entries = tree.filter((entry) => entry?.path === dir);
    if (entries.length !== 1 || entries[0].type !== "tree" || entries[0].mode !== "040000") {
      throw new Error("Missing backend migrations directory in verified source");
    }
    tree = gitTree(ctx, entries[0].sha);
  }
  return tree;
}

function migrationChain(ctx, revision) {
  const files = [];
  let oauthRollback = false;
  for (const entry of migrationTree(ctx, revision)) {
    if (typeof entry?.path !== "string") throw new Error("Invalid migration tree entry");
    if (!entry.path.endsWith(".sql")) continue;
    if (
      !/^[0-9]{6}_[a-z0-9_]+\.(?:up|down)\.sql$/.test(entry.path) ||
      entry.type !== "blob" ||
      entry.mode !== "100644" ||
      !matches(GIT_SHA, entry.sha)
    ) {
      throw new Error("Invalid migration filename or blob identity");
    }
    const version = Number(entry.path.slice(0, 6));
    if (version > MAX_SCHEMA) throw new Error("Unrecognized migration chain in verified source");
    if (entry.path.endsWith(".up.sql")) files.push(entry);
    else if (version === 25) {
      if (oauthRollback || entry.path !== "000025_github_oauth.down.sql")
        throw new Error("Unrecognized migration chain in verified source");
      oauthRollback = true;
    }
  }
  return verifiedMigrationFiles(files, oauthRollback);
}

function verifiedMigrationFiles(files, oauthRollback) {
  files.sort((a, b) => Number(a.path.slice(0, 6)) - Number(b.path.slice(0, 6)));
  if (!files.length || files.some((entry, i) => Number(entry.path.slice(0, 6)) !== i + 1)) {
    throw new Error("Missing or duplicate migration version in verified source");
  }
  if (
    (files.length >= 23 && files[22].path !== "000023_totp.up.sql") ||
    (files.length >= 24 && files[23].path !== "000024_gallery_lifecycle.up.sql") ||
    (files.length >= 25 && files[24].path !== "000025_github_oauth.up.sql") ||
    oauthRollback !== files.length >= 25
  ) {
    throw new Error("Unrecognized migration chain in verified source");
  }
  return { migrations: files.map((file) => file.path), blobs: files.map((file) => file.sha) };
}

export function verifyRelease(ctx, target) {
  return verifyArtifact(ctx, target, "backend");
}

function verifyArtifact(ctx, { digest, release, platforms, revision: expected }, role) {
  if (
    (digest === undefined && release === undefined) ||
    (digest !== undefined && !matches(DIGEST, digest)) ||
    (release !== undefined && !matches(RELEASE, release))
  ) {
    throw new Error("Expected sha256:<64 lowercase hex> or sha-<12 lowercase hex>");
  }
  const origin = official(role);
  const repository = imageRepository(ctx, role);
  const pinned = digest ?? remoteDigest(ctx, `${origin}:${release}`);
  verifySignature(ctx, pinned, origin);
  const revision = verifyProvenance(ctx, pinned, origin);
  if (expected !== undefined && expected !== revision) throw new Error("Source revision mismatch");
  const tag = `sha-${revision.slice(0, 12)}`;
  if (release !== undefined && release !== tag) {
    throw new Error("Official release tag and source revision disagree");
  }
  if (digest !== undefined)
    remoteDigest(ctx, release ? `${origin}:${tag}` : `${origin}@${digest}`, digest, platforms);
  return {
    image: `${repository}@${pinned}`,
    digest: pinned,
    release: tag,
    revision,
    ...(role === "backend" ? migrationChain(ctx, revision) : { role, migrations: [], blobs: [] }),
  };
}

export function resolveManifest(ctx, selector = {}) {
  const manifest = downloadManifest(ctx, selector, verifyProvenance);
  resolved.add(manifest);
  return manifest;
}

export function verifyCombination(ctx, manifest, label) {
  if (!resolved.has(manifest)) throw new Error(`${label}: unverified portal manifest`);
  return verifyImages(ctx, manifest, label);
}

// CI verifies both images before the release attachment can itself be attested.
// CI 在为发布附件生成来源证明之前先验证两份镜像。
export function verifyCandidateImages(ctx, manifest, label) {
  validateManifest(manifest, manifest.revision);
  return verifyImages(ctx, manifest, label);
}

function verifyImages(ctx, manifest, label) {
  function verify(role) {
    try {
      const { image, revision, platforms } = manifest[role];
      const digest = verifyImageName(ctx, image, role);
      const release = `sha-${revision.slice(0, 12)}`;
      const artifact = verifyArtifact(ctx, { digest, revision, release, platforms }, role);
      if (role === "backend" && artifact.migrations.length !== manifest.schema) {
        throw new Error("Manifest schema differs from verified migrations");
      }
      return artifact;
    } catch (error) {
      throw new Error(`${label} ${role}: ${error.message}`, { cause: error });
    }
  }
  return { frontend: verify("frontend"), backend: verify("backend") };
}

function inspectPulled(ctx, artifact, target) {
  const output = ctx.run("docker", ["image", "inspect", artifact.image]);
  const images = parseResponse(output, "Docker inspect");
  const local = Array.isArray(images) && images.length === 1 ? images[0] : null;
  const labels = local?.Config?.Labels;
  if (
    !matches(DIGEST, local?.Id) ||
    !Array.isArray(local.RepoDigests) ||
    !local.RepoDigests.includes(artifact.image) ||
    `${local.Os}/${local.Architecture}` !== target ||
    local.Config?.User !== "65532:65532" ||
    labels?.["org.opencontainers.image.source"] !== SOURCE ||
    labels["org.opencontainers.image.revision"] !== artifact.revision ||
    labels["org.opencontainers.image.version"] !== artifact.release
  ) {
    throw new Error(
      `Pulled ${artifact.role ?? "backend"} digest, platform, user or OCI labels do not match the verified release`,
    );
  }
  return local.Id;
}

export async function pullRelease(ctx, artifact) {
  if (
    verifyImageName(ctx, artifact.image, artifact.role) !== artifact.digest ||
    !matches(GIT_SHA, artifact.revision) ||
    artifact.release !== `sha-${artifact.revision.slice(0, 12)}`
  ) {
    throw new Error(`Inconsistent ${artifact.role ?? "backend"} release identity`);
  }
  const target = platform(ctx);
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      ctx.run("docker", ["pull", "--platform", target, artifact.image], { timeout: 300_000 });
      break;
    } catch (error) {
      if (attempt === 3 || error.name === "AbortError") throw error;
      await ctx.pause(attempt * 1000);
    }
  }
  return inspectPulled(ctx, artifact, target);
}
