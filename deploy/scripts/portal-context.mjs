import { copyFileSync, cpSync, lstatSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const [source, target] = process.argv.slice(2);
if (!source || !target || process.argv.length !== 4) {
  throw new Error("Usage: node deploy/scripts/portal-context.mjs <.output> <new-context>");
}

const output = resolve(source);
const context = resolve(target);
const entries = new Set(["nitro.json", "public", "server"]);
const sensitive =
  /^(?:\.env(?:\..*)?|\.git|\.npmrc|id_(?:rsa|ecdsa|ed25519)|.*\.(?:key|pem|p12|pfx))$/i;
if (!lstatSync(output).isDirectory()) throw new Error("Expected a Nitro output directory");

function validateEntry(path) {
  const name = basename(path);
  const stat = lstatSync(path);
  if (!stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1)) {
    throw new Error(`Unsupported Nitro output entry: ${name}`);
  }
  if (sensitive.test(name)) {
    throw new Error(`Sensitive Nitro output entry: ${name}`);
  }
  return true;
}

mkdirSync(context, { mode: 0o700 });
try {
  const candidate = join(context, ".output");
  cpSync(output, candidate, {
    recursive: true,
    filter(path) {
      if (path === output) return true;
      if (dirname(path) === output && !entries.has(basename(path))) {
        throw new Error(`Unexpected Nitro output entry: ${basename(path)}`);
      }
      return validateEntry(path);
    },
  });
  const meta = JSON.parse(readFileSync(join(candidate, "nitro.json"), "utf8"));
  if (
    meta.preset !== "node-server" ||
    !lstatSync(join(candidate, "server/index.mjs")).isFile() ||
    !lstatSync(join(candidate, "public/_nuxt")).isDirectory()
  ) {
    throw new Error("Expected a Nuxt node-server build");
  }
  copyFileSync(new URL("../Dockerfile.portal", import.meta.url), join(context, "Dockerfile"));
} catch (error) {
  rmSync(context, { recursive: true, force: true });
  throw error;
}
