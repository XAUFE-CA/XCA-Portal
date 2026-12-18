import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Artifact, backendScope } from "../ci/backend-scope";

const skip = { verify: false, publish: false };
const verify = { verify: true, publish: false };
const publish = { verify: true, publish: true };
const main = "refs/heads/main";

function withHistory(run: (cwd: string, commits: string[]) => void) {
  const cwd = mkdtempSync(join(tmpdir(), "xca-backend-scope-"));
  try {
    execFileSync("git", ["init", "--quiet", "--bare"], { cwd });
    const changes = [
      ["backend/internal/api.go", "v1"],
      ["backend/internal/api.go", "v2"],
      ["app/page.vue", "fix gates"],
      ["deploy/compose.yaml", "verify"],
      ["backend/internal/api_test.go", "test"],
      ["backend/internal/testdb/db.go", "helper"],
      ["backend/internal/api.go", "v1"],
    ];
    const input = changes
      .map(([path, body], index) =>
        [
          "commit refs/heads/main",
          `committer CI <ci@example.org> ${1700000000 + index} +0000`,
          "data 1",
          "x",
          `M 100644 inline ${path}`,
          `data ${body.length}`,
          body,
          "",
        ].join("\n"),
      )
      .join("\n");
    execFileSync("git", ["fast-import", "--quiet"], { cwd, input });
    const history = execFileSync("git", ["rev-list", "--reverse", "main"], {
      cwd,
      encoding: "utf8",
    });
    run(cwd, history.trim().split("\n"));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

function push(before: string, head: string) {
  return { GITHUB_EVENT_NAME: "push", GITHUB_REF: main, BEFORE_SHA: before, GITHUB_SHA: head };
}

function release(head: string) {
  return {
    name: `backend-ghcr-release-${head.slice(0, 12)}`,
    expired: false,
    workflow_run: {
      id: 1,
      head_sha: head,
      head_branch: "main",
      repository_id: 1,
      head_repository_id: 1,
    },
  };
}

function actions(artifacts: Artifact[], event = "push") {
  return (path: string) => {
    if (path.startsWith("runs/")) return { event, path: ".github/workflows/quality.yml" };
    const page = Number(new URLSearchParams(path.split("?")[1]).get("page"));
    return { artifacts: artifacts.slice((page - 1) * 100, page * 100) };
  };
}

test("a portal-only fix retries an unpublished backend until signed release evidence exists", () => {
  withHistory((cwd, [initial, backend, fix, compose, tests, helpers, revert]) => {
    const candidate = { ...release(backend), name: `backend-oci-layout-${backend.slice(0, 12)}` };
    const pending = actions([candidate, release(initial)]);
    expect(backendScope(push(initial, backend), cwd, pending)).toEqual(publish);
    expect(backendScope(push(backend, fix), cwd, pending)).toEqual(publish);
    expect(backendScope(push(fix, compose), cwd, pending)).toEqual(publish);
    expect(backendScope(push(helpers, revert), cwd, pending)).toEqual(skip);

    const released = actions([release(fix), release(initial)]);
    expect(backendScope(push(fix, compose), cwd, released)).toEqual(verify);
    expect(backendScope(push(compose, tests), cwd, released)).toEqual(skip);
    expect(backendScope(push(tests, helpers), cwd, released)).toEqual(skip);
    expect(backendScope(push(helpers, revert), cwd, released)).toEqual(publish);
    const manual = actions([release(backend)], "workflow_dispatch");
    expect(backendScope(push(backend, fix), cwd, manual)).toEqual(skip);
  });
});

test("only trusted main releases count, including those beyond the first artifact page", () => {
  withHistory((cwd, [initial, backend, fix]) => {
    const event = push(backend, fix);
    const fork = release(initial);
    fork.workflow_run.head_repository_id = 2;
    const pages = actions([...Array<Artifact>(100).fill(fork), release(backend)]);
    expect(backendScope(event, cwd, pages)).toEqual(skip);
    expect(backendScope(event, cwd, actions([release(backend)], "pull_request"))).toEqual(publish);
    expect(backendScope(event, cwd, actions([{ ...release(backend), expired: true }]))).toEqual(
      publish,
    );
    expect(backendScope(event, cwd, actions([release("f".repeat(40))]))).toEqual(publish);
    expect(() =>
      backendScope(event, cwd, () => {
        throw new Error("HTTP 403");
      }),
    ).toThrow("HTTP 403");
  });
});

test("PR and manual scopes do not inherit pending main releases", () => {
  const offline = () => {
    throw new Error("Unexpected release lookup");
  };
  withHistory((cwd, [initial, backend, fix]) => {
    const pr = { GITHUB_EVENT_NAME: "pull_request", BASE_SHA: backend, GITHUB_SHA: fix };
    expect(backendScope(pr, cwd, offline)).toEqual(skip);
    expect(backendScope({ ...pr, BASE_SHA: initial }, cwd, offline)).toEqual(verify);
    const manual = { GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_REF: main };
    expect(backendScope(manual, cwd, offline)).toEqual(skip);
    expect(backendScope({ ...manual, VERIFY_IMAGE: "true" }, cwd, offline)).toEqual(verify);
    const request = { ...manual, PUBLISH_IMAGE: "true" };
    expect(backendScope(request, cwd, offline)).toEqual(publish);
    const branch = { ...request, GITHUB_REF: "refs/heads/dev" };
    expect(backendScope(branch, cwd, offline)).toEqual(verify);
  });
});
