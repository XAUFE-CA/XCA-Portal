import assert from "node:assert/strict";
import { appendFileSync, writeFileSync } from "node:fs";
import { MAX_SCHEMA } from "../../deploy/scripts/lib/database.mjs";
import { official, REPOSITORY as repo } from "../../deploy/scripts/lib/manifest.mjs";
import { resolveManifest, verifyCandidateImages } from "../../deploy/scripts/lib/release.mjs";
import { commandRunner } from "../../deploy/scripts/lib/terminal.mjs";
import { backendScope } from "./backend-scope.ts";

const ctx = { env: {}, run: commandRunner({}) };
const revision = process.env.GITHUB_SHA;
const tag = `portal-${revision}`;
const asset = "portal-release.json";
const roles = ["backend", "frontend"];

function api(path) {
  return JSON.parse(ctx.run("gh", ["api", `repos/${repo}/${path}`]));
}

function previousRelease() {
  // Absence on the first page alone is not proof this is the first release.
  // 不能仅凭第一页缺少清单就认定为首版。
  for (let page = 1; ; page++) {
    const releases = api(`releases?per_page=100&page=${page}`);
    assert(Array.isArray(releases));
    if (
      releases.some(
        (item) => !item.draft && !item.prerelease && item.tag_name.startsWith("portal-"),
      )
    ) {
      return resolveManifest(ctx, {});
    }
    if (releases.length < 100) return undefined;
  }
}

function scope() {
  const env = process.env;
  const trusted = env.GITHUB_REPOSITORY === repo && env.GITHUB_REF === "refs/heads/main";
  const publish =
    env.GITHUB_EVENT_NAME === "push" ||
    (env.GITHUB_EVENT_NAME === "workflow_dispatch" && env.PUBLISH_IMAGE === "true");
  const previous = trusted && publish ? previousRelease() : undefined;
  const plan = backendScope(env, process.cwd(), previous);
  const selected = trusted ? plan.roles : [];
  if (selected.length) {
    assert.notEqual(previous?.revision, revision, "This revision already has a release");
    assert.equal(api(`git/matching-refs/tags/${tag}`).length, 0, "Release tag already exists");
  }
  const reuse = selected.length && !selected.includes("frontend") ? previous.frontend : null;
  const outputs = {
    verify: plan.verify,
    publish: selected.length > 0,
    roles: JSON.stringify(selected),
    baseline: previous?.manifestDigest ?? "",
    frontend_image: reuse?.image ?? "",
    frontend_revision: reuse?.revision ?? revision,
  };
  for (const [key, value] of Object.entries(outputs)) {
    appendFileSync(env.GITHUB_OUTPUT, `${key}=${value}\n`);
  }
}

function candidate(role) {
  const output = JSON.parse(process.env[role.toUpperCase()]);
  const digests = [output.index_digest, output.amd64_digest, output.arm64_digest];
  assert(digests.every((digest) => /^sha256:[a-f0-9]{64}$/.test(digest)));
  assert.equal(new Set(digests).size, 3);
  return {
    image: `${official(role)}@${output.index_digest}`,
    revision,
    platforms: { "linux/amd64": output.amd64_digest, "linux/arm64": output.arm64_digest },
  };
}

function prepare() {
  const selected = JSON.parse(process.env.ROLES);
  assert(selected.length && selected.every((role) => roles.includes(role)));
  const previous = previousRelease();
  assert.equal(previous?.manifestDigest ?? "", process.env.BASELINE, "Release baseline changed");
  const manifest = {
    version: 1,
    revision,
    minCli: 1,
    schema: MAX_SCHEMA,
    compatibility: `https://github.com/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}`,
  };
  for (const role of roles) {
    manifest[role] = selected.includes(role) ? candidate(role) : previous[role];
  }
  verifyCandidateImages(ctx, manifest, "target");
  writeFileSync(asset, `${JSON.stringify(manifest, null, 2)}\n`, { flag: "wx" });
}

function publish() {
  ctx.run("gh", [
    "attestation",
    "verify",
    asset,
    "--repo",
    repo,
    "--cert-identity",
    `https://github.com/${repo}/.github/workflows/quality.yml@refs/heads/main`,
    "--cert-oidc-issuer",
    "https://token.actions.githubusercontent.com",
    "--source-ref",
    "refs/heads/main",
    "--source-digest",
    revision,
    "--predicate-type",
    "https://slsa.dev/provenance/v1",
    "--deny-self-hosted-runners",
  ]);
  assert.equal(api(`git/matching-refs/tags/${tag}`).length, 0, "Release tag already exists");
  assert.equal(api("git/ref/heads/main").object.sha, revision, "Stale main commit");
  ctx.run("gh", [
    "release",
    "create",
    tag,
    asset,
    "--repo",
    repo,
    "--target",
    revision,
    "--title",
    tag,
    "--notes",
    `https://github.com/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}`,
    "--latest",
  ]);
}

assert.match(revision, /^[a-f0-9]{40}$/);
if (process.argv[2] === "scope") {
  scope();
} else {
  assert.equal(process.env.GITHUB_REPOSITORY, repo);
  assert.equal(process.env.GITHUB_REF, "refs/heads/main");
  assert.match(process.env.GITHUB_RUN_ID, /^\d+$/);
  if (process.argv[2] === "prepare") prepare();
  else if (process.argv[2] === "publish") publish();
  else throw new Error("Expected scope, prepare or publish");
}
