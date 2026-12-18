import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";

// Mirror the build context exclusions in backend/.dockerignore.
// 构建输入与 backend/.dockerignore 的排除规则保持一致。
const imageInputs = [
  "backend/Dockerfile",
  "backend/.dockerignore",
  "backend/Dockerfile.dockerignore",
  "backend/go.mod",
  "backend/go.sum",
  "backend/cmd/",
  "backend/internal/",
  "backend/migrations/",
  ":(exclude,glob)backend/**/*_test.go",
  ":(exclude)backend/internal/testdb",
];
const verificationInputs = [
  ".trivyignore.yaml",
  "deploy/compose.yaml",
  "deploy/.env.staging.example",
  "deploy/scripts/",
  "scripts/ci/oci-layout.mjs",
  "scripts/ci/verify-backend-container.mjs",
];

export type Artifact = {
  name: string;
  expired: boolean;
  workflow_run: {
    id: number;
    head_sha: string;
    head_branch: string;
    repository_id: number;
    head_repository_id: number;
  } | null;
};

function readActions(path: string): unknown {
  const endpoint = `repos/${process.env.GITHUB_REPOSITORY}/actions/${path}`;
  return JSON.parse(execFileSync("gh", ["api", endpoint], { encoding: "utf8" }));
}

// Only the release artifact follows digest and signature verification, even if other jobs fail.
// 只有发布产物在摘要和签名验证后上传，其他作业失败不影响这份发布依据。
function lastRelease(read: typeof readActions): string | undefined {
  for (let page = 1; ; page++) {
    const { artifacts } = read(`artifacts?per_page=100&page=${page}`) as { artifacts: Artifact[] };
    for (const { name, expired, workflow_run: run } of artifacts) {
      if (
        expired ||
        run?.head_branch !== "main" ||
        run.head_repository_id !== run.repository_id ||
        !/^[0-9a-f]{40}$/.test(run.head_sha) ||
        name !== `backend-ghcr-release-${run.head_sha.slice(0, 12)}`
      ) {
        continue;
      }
      const source = read(`runs/${run.id}`) as { path: string; event: string };
      if (
        source.path === ".github/workflows/quality.yml" &&
        (source.event === "push" || source.event === "workflow_dispatch")
      ) {
        return run.head_sha;
      }
    }
    if (artifacts.length < 100) return undefined;
  }
}

function changed(cwd: string, range: string, paths: string[]): boolean {
  const result = spawnSync("git", ["diff", "--quiet", "--no-renames", range, "--", ...paths], {
    cwd,
    stdio: "inherit",
  });
  if (result.status === 0) return false;
  if (result.status === 1) return true;
  throw result.error ?? new Error(`Cannot compare ${range}`);
}

function hasCommit(cwd: string, sha: string | undefined): sha is string {
  if (!sha || /^0+$/.test(sha)) return false;
  const result = spawnSync("git", ["cat-file", "-e", `${sha}^{commit}`], { cwd, stdio: "ignore" });
  if (result.error) throw result.error;
  return result.status === 0;
}

export function backendScope(
  env: Record<string, string | undefined>,
  cwd = process.cwd(),
  read = readActions,
) {
  const main = env.GITHUB_REF === "refs/heads/main";
  const event = env.GITHUB_EVENT_NAME;
  if (event === "workflow_dispatch") {
    const requested = env.PUBLISH_IMAGE === "true";
    return { verify: requested || env.VERIFY_IMAGE === "true", publish: main && requested };
  }
  const head = env.GITHUB_SHA;
  if (event === "pull_request") {
    const range = `${env.BASE_SHA}...${head}`;
    const verify = changed(cwd, range, [...imageInputs, ...verificationInputs]);
    return { verify, publish: false };
  }
  if (event !== "push" || !main) return { verify: false, publish: false };

  // A skipped or cancelled publish must not advance the image comparison point.
  // 跳过或取消发布不能改变镜像的比较起点。
  const published = lastRelease(read);
  const publish = !hasCommit(cwd, published) || changed(cwd, `${published}..${head}`, imageInputs);
  const before = env.BEFORE_SHA;
  const verify =
    publish || !hasCommit(cwd, before) || changed(cwd, `${before}..${head}`, verificationInputs);
  return { verify, publish };
}

if (import.meta.main) {
  const { verify, publish } = backendScope(process.env);
  const output = process.env.GITHUB_OUTPUT;
  if (!output) throw new Error("Missing GITHUB_OUTPUT");
  appendFileSync(output, `verify=${verify}\npublish=${publish}\n`);
}
