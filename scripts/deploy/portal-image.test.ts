import { afterEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function candidate() {
  const root = mkdtempSync(join(tmpdir(), "xca-portal-image-"));
  roots.push(root);
  const source = join(root, ".output");
  const target = join(root, "context");
  mkdirSync(join(source, "server"), { recursive: true });
  mkdirSync(join(source, "public/_nuxt"), { recursive: true });
  writeFileSync(join(source, "nitro.json"), JSON.stringify({ preset: "node-server" }));
  writeFileSync(join(source, "server/index.mjs"), "export default 1;");
  writeFileSync(join(source, "public/_nuxt/site.css"), "body{}");
  writeFileSync(join(root, ".env"), "NOT_FOR_DEPLOYMENT=1");
  const pack = () =>
    spawnSync("node", ["deploy/scripts/portal-context.mjs", source, target], { encoding: "utf8" });
  return { root, source, target, pack };
}

test("portal context isolates the candidate and never merges into a previous build", () => {
  const { target, pack } = candidate();
  expect(pack().status).toBe(0);
  expect(readdirSync(target).sort()).toEqual([".output", "Dockerfile"]);
  expect(readFileSync(join(target, ".output/public/_nuxt/site.css"), "utf8")).toBe("body{}");
  writeFileSync(join(target, "existing"), "keep");
  expect(pack().status).not.toBe(0);
  expect(readFileSync(join(target, "existing"), "utf8")).toBe("keep");
});

for (const entry of ["server/.env.production", "public/client.key", "checkout.ts"]) {
  test(`portal context rejects ${entry} and removes partial output`, () => {
    const { source, target, pack } = candidate();
    writeFileSync(join(source, entry), "not for deployment");
    expect(pack().status).not.toBe(0);
    expect(existsSync(target)).toBe(false);
  });
}

test("portal context rejects links outside the candidate", () => {
  const { root, source, target, pack } = candidate();
  const external = join(root, "private");
  mkdirSync(external);
  symlinkSync(external, join(source, "server/linked"), "junction");
  expect(pack().status).not.toBe(0);
  expect(existsSync(target)).toBe(false);
});

test("portal context rejects non-Node builds", () => {
  const { source, target, pack } = candidate();
  writeFileSync(join(source, "nitro.json"), JSON.stringify({ preset: "static" }));
  expect(pack().status).not.toBe(0);
  expect(existsSync(target)).toBe(false);
});
