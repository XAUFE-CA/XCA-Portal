import { spawnSync } from "node:child_process";

// Mirror backend/.dockerignore. CI build settings affect both supply chains.
// 后端输入与 backend/.dockerignore 一致，工作流中的构建设置影响两端。
const backendInputs = [
  ".github/workflows/quality.yml",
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
// Unknown portal inputs rebuild by default. Keep shared Go data and generated types in scope.
// 未知门户输入默认重建，保留共享的 Go 数据与生成类型。
const frontendInputs = [
  ".",
  ":(exclude)backend/",
  ":(exclude)deploy/",
  ":(exclude)docs/",
  ":(exclude).agents/",
  ":(exclude)tests/",
  ":(exclude)scripts/deploy/",
  ":(exclude).trivyignore.yaml",
];
const sharedInputs = [
  "backend/api/",
  "backend/internal/account/academics.json",
  "deploy/Dockerfile.portal",
  "deploy/scripts/portal-context.mjs",
];
const verificationInputs = [
  ".trivyignore.yaml",
  "deploy/compose.yaml",
  "deploy/.env.staging.example",
  "deploy/scripts/",
  "scripts/ci/oci-layout.mjs",
  "scripts/ci/verify-backend-container.mjs",
];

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
  if (!sha || !/^[0-9a-f]{40}$/.test(sha)) return false;
  const result = spawnSync("git", ["cat-file", "-e", `${sha}^{commit}`], { cwd, stdio: "ignore" });
  if (result.error) throw result.error;
  return result.status === 0;
}

type Baseline = { frontend: { revision: string }; backend: { revision: string } };

export function backendScope(
  env: Record<string, string | undefined>,
  cwd: string,
  previous?: Baseline,
) {
  const main = env.GITHUB_REF === "refs/heads/main";
  const event = env.GITHUB_EVENT_NAME;
  const head = env.GITHUB_SHA;
  const manual = event === "workflow_dispatch";
  const requested = manual && env.PUBLISH_IMAGE === "true";
  const publish = main && (event === "push" || requested);
  if (!publish) {
    const verify =
      event === "pull_request"
        ? changed(cwd, `${env.BASE_SHA}...${head}`, [...backendInputs, ...verificationInputs])
        : manual && (requested || env.VERIFY_IMAGE === "true");
    return { verify, roles: [] };
  }

  // Compare each actual signed source, never the previous push or a partial promotion.
  // 各自比较实际验签的源码提交，不以上次推送或单端发布为依据。
  const back = previous?.backend.revision;
  const front = previous?.frontend.revision;
  const backend =
    requested || !hasCommit(cwd, back) || changed(cwd, `${back}..${head}`, backendInputs);
  const frontend =
    requested ||
    !hasCommit(cwd, front) ||
    changed(cwd, `${front}..${head}`, frontendInputs) ||
    changed(cwd, `${front}..${head}`, sharedInputs);
  const before = env.BEFORE_SHA;
  const verify =
    backend || !hasCommit(cwd, before) || changed(cwd, `${before}..${head}`, verificationInputs);
  const roles: string[] = [];
  if (backend) roles.push("backend");
  if (frontend) roles.push("frontend");
  return { verify, roles };
}
