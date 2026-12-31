import { afterAll, beforeAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { backendScope } from "../ci/backend-scope";

const skip = { verify: false, roles: [] };
const verify = { verify: true, roles: [] };
const backendOnly = { verify: true, roles: ["backend"] };
const frontendOnly = { verify: false, roles: ["frontend"] };
const both = { verify: true, roles: ["backend", "frontend"] };
const main = "refs/heads/main";

const changes = [
  ["backend/internal/api.go", "v1"],
  ["backend/internal/api.go", "v2"],
  ["app/page.vue", "fix gates"],
  ["deploy/compose.yaml", "verify"],
  ["backend/internal/api_test.go", "test"],
  ["backend/internal/testdb/db.go", "helper"],
  ["backend/internal/api.go", "v1"],
  ["backend/internal/account/academics.json", "[]", both],
  ["backend/api/openapi.generated.ts", "types", frontendOnly],
  ["public/fonts/font.woff2", "font", frontendOnly],
  ["content/about.md", "about", frontendOnly],
  ["scripts/build/build-info.ts", "stamp", frontendOnly],
  ["bun.lock", "lock", frontendOnly],
  ["deploy/Dockerfile.portal", "node", frontendOnly],
  ["backend/Dockerfile", "go", backendOnly],
  [".github/workflows/quality.yml", "new build args", both],
] as const;

let cwd: string;
let history: string[];

beforeAll(() => {
  cwd = mkdtempSync(join(tmpdir(), "xca-backend-scope-"));
  execFileSync("git", ["init", "--quiet", "--bare"], { cwd });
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
  history = execFileSync("git", ["rev-list", "--reverse", "main"], { cwd, encoding: "utf8" })
    .trim()
    .split("\n");
});

afterAll(() => {
  rmSync(cwd, { recursive: true, force: true });
});

function push(before: string, head: string) {
  return { GITHUB_EVENT_NAME: "push", GITHUB_REF: main, BEFORE_SHA: before, GITHUB_SHA: head };
}

function release(backend: string, frontend = backend) {
  return { backend: { revision: backend }, frontend: { revision: frontend } };
}

test("scope retries unpublished inputs until they are released or reverted", () => {
  const [initial, backend, fix, compose, , helpers, revert] = history;
  expect(backendScope(push(initial, backend), cwd)).toEqual(both);
  const pending = release(initial);
  expect(backendScope(push(initial, backend), cwd, pending)).toEqual(backendOnly);
  expect(backendScope(push(backend, fix), cwd, pending)).toEqual(both);
  expect(backendScope(push(fix, compose), cwd, pending)).toEqual(both);
  expect(backendScope(push(helpers, revert), cwd, pending)).toEqual(frontendOnly);
});

test("scope compares each role to its actual signed source", () => {
  const [initial, backend, fix, compose, tests, helpers, revert] = history;
  expect(backendScope(push(backend, fix), cwd, release(backend, initial))).toEqual(frontendOnly);
  const released = release(backend, fix);
  expect(backendScope(push(fix, compose), cwd, released)).toEqual(verify);
  expect(backendScope(push(compose, tests), cwd, released)).toEqual(skip);
  expect(backendScope(push(tests, helpers), cwd, released)).toEqual(skip);
  expect(backendScope(push(helpers, revert), cwd, released)).toEqual(backendOnly);
});

test("a missing signed source rebuilds only the affected role", () => {
  const [, backend, fix, , tests, helpers] = history;
  const missing = "a".repeat(40);
  expect(backendScope(push(tests, helpers), cwd, release(missing, fix))).toEqual(backendOnly);
  expect(backendScope(push(tests, helpers), cwd, release(backend, missing))).toEqual(frontendOnly);
});

for (const [revision, [path, , scope]] of changes.entries()) {
  if (!scope) continue;
  test(`scope selects the affected roles for ${path}`, () => {
    const before = history[revision - 1];
    expect(backendScope(push(before, history[revision]), cwd, release(before))).toEqual(scope);
  });
}

test("PR and manual scopes do not publish outside main", () => {
  const [initial, backend, fix] = history;
  const pr = { GITHUB_EVENT_NAME: "pull_request", BASE_SHA: backend, GITHUB_SHA: fix };
  expect(backendScope(pr, cwd)).toEqual(skip);
  expect(backendScope({ ...pr, BASE_SHA: initial }, cwd)).toEqual(verify);
  const manual = { GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_REF: main };
  expect(backendScope(manual, cwd)).toEqual(skip);
  expect(backendScope({ ...manual, VERIFY_IMAGE: "true" }, cwd)).toEqual(verify);
  const request = { ...manual, PUBLISH_IMAGE: "true" };
  expect(backendScope(request, cwd)).toEqual(both);
  expect(backendScope({ ...request, GITHUB_REF: "refs/heads/dev" }, cwd)).toEqual(verify);
});
