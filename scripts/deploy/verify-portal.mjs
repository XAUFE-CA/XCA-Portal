import { probePortal } from "../../deploy/scripts/lib/portal-runtime.mjs";

const [port, revision, policy] = process.argv.slice(2);
if (
  !/^[1-9]\d{0,4}$/.test(port ?? "") ||
  Number(port) > 65535 ||
  !/^[a-f0-9]{40}$/.test(revision ?? "") ||
  !["index", "noindex"].includes(policy) ||
  process.argv.length !== 5
) {
  throw new Error("Usage: node verify-portal.mjs <loopback-port> <full-sha> <index|noindex>");
}

await probePortal(fetch, `http://127.0.0.1:${port}`, revision, policy === "noindex", true);
console.log(`Verified portal SSR, CSS, ${policy} and disabled proxy: ${revision}`);
