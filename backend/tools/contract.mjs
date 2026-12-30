import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import openapiTS, { astToString, COMMENT_HEADER } from "openapi-typescript";
import ts from "typescript";
import { isolateOAuthCredentials } from "./oauth-env.mjs";

const mode = process.argv[2];
if (mode !== "generate" && mode !== "check") {
  throw new Error("Usage: bun tools/contract.mjs generate|check");
}

isolateOAuthCredentials();
const outputPath = "api/openapi.generated.ts";
const schema = await openapiTS(new URL("../api/openapi.yaml", import.meta.url), {
  transform(node) {
    if (node.type === "string" && node.format === "binary") {
      return ts.factory.createTypeReferenceNode("Blob");
    }
  },
});
const generated = COMMENT_HEADER + astToString(schema);
const formatted = execFileSync(
  process.execPath,
  ["x", "--no-install", "biome", "format", `--stdin-file-path=${outputPath}`],
  {
    encoding: "utf8",
    input: generated,
  },
);

if (mode === "generate") {
  writeFileSync(outputPath, formatted);
} else if (readFileSync(outputPath, "utf8") !== formatted) {
  throw new Error("Generated API types are stale; run bun run api:generate.");
}
