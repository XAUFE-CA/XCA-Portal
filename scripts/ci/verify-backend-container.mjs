#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "../..");

function parseArgs(argv) {
  const opts = { image: "", platform: "", expectedRevision: "", verifyCompose: false, out: "" };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--image") opts.image = argv[++i] ?? "";
    else if (arg === "--platform") opts.platform = argv[++i] ?? "";
    else if (arg === "--expected-revision") opts.expectedRevision = argv[++i] ?? "";
    else if (arg === "--out") opts.out = argv[++i] ?? "";
    else if (arg === "--verify-compose") opts.verifyCompose = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (!opts.image) {
    throw new Error(
      "Usage: node scripts/ci/verify-backend-container.mjs --image <ref> [--platform <os/arch>] [--expected-revision <sha>] [--verify-compose] [--out <json>]",
    );
  }
  return opts;
}

function execDocker(args, { allowFailure = false, env = process.env } = {}) {
  const res = spawnSync("docker", args, {
    cwd: repoRoot,
    env,
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (res.error) throw new Error(`docker ${args[0]} failed: ${res.error.message}`);
  if (!allowFailure && res.status !== 0) {
    throw new Error(`docker ${args.join(" ")} exited ${res.status}:\n${res.stderr || res.stdout}`);
  }
  return res;
}

function assert(condition, message) {
  if (!condition) throw new Error(`Container verification failed: ${message}`);
}

function verifyImageInspect(image, expectedRevision) {
  const res = execDocker(["image", "inspect", image]);
  const [info] = JSON.parse(res.stdout);
  assert(info?.Config, "missing image Config");
  assert(
    info.Config.User === "65532:65532",
    `expected non-root user 65532:65532, got ${info.Config.User}`,
  );
  assert(
    info.Config.StopSignal === "SIGTERM",
    `expected STOPSIGNAL SIGTERM, got ${info.Config.StopSignal}`,
  );
  const hc = info.Config.Healthcheck?.Test ?? [];
  assert(
    hc.includes("/usr/local/bin/api") && hc.includes("--healthcheck=readyz"),
    `unexpected HEALTHCHECK: ${JSON.stringify(hc)}`,
  );
  const labels = info.Config.Labels ?? {};
  assert(
    labels["org.opencontainers.image.source"] === "https://github.com/XAUFE-CA/XCA-Portal",
    `unexpected OCI source label: ${labels["org.opencontainers.image.source"]}`,
  );
  assert(
    labels["org.opencontainers.image.licenses"] === "MIT",
    `expected MIT OCI license label, got ${labels["org.opencontainers.image.licenses"]}`,
  );
  assert(Boolean(labels["org.opencontainers.image.version"]), "missing OCI version label");
  assert(Boolean(labels["org.opencontainers.image.created"]), "missing OCI created label");
  if (expectedRevision) {
    assert(
      labels["org.opencontainers.image.revision"] === expectedRevision,
      `OCI revision ${labels["org.opencontainers.image.revision"]} != ${expectedRevision}`,
    );
  }
  return {
    id: info.Id,
    os: info.Os,
    architecture: info.Architecture,
    sizeBytes: info.Size,
    user: info.Config.User,
    labels,
  };
}

function verifyEntrypoints(image, platform) {
  const base = [
    "run",
    "--rm",
    "--read-only",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges:true",
  ];
  if (platform) base.push("--platform", platform);

  // Confirm no interactive shell exists inside distroless image.
  const shellAttempt = execDocker([...base, "--entrypoint", "/bin/sh", image, "-c", "id"], {
    allowFailure: true,
  });
  assert(shellAttempt.status !== 0, "distroless image unexpectedly executed /bin/sh");

  const checks = [
    {
      name: "api --healthcheck",
      entrypoint: "/usr/local/bin/api",
      args: ["--healthcheck=invalid"],
      expectedStatus: 2,
      expectedText: "usage: api",
    },
    {
      name: "api --tls-probe",
      entrypoint: "/usr/local/bin/api",
      args: ["--tls-probe", "--unknown"],
      expectedStatus: 2,
      expectedText: "usage: api --tls-probe",
    },
    {
      name: "migrate",
      entrypoint: "/usr/local/bin/migrate",
      args: [],
      expectedStatus: 2,
      expectedText: "usage: migrate",
    },
    {
      name: "xcactl",
      entrypoint: "/usr/local/bin/xcactl",
      args: [],
      expectedStatus: 1,
      expectedText: "usage: xcactl",
    },
  ];
  for (const item of checks) {
    const res = execDocker([...base, "--entrypoint", item.entrypoint, image, ...item.args], {
      allowFailure: true,
    });
    const combined = `${res.stdout ?? ""}\n${res.stderr ?? ""}`;
    assert(
      res.status === item.expectedStatus && combined.includes(item.expectedText),
      `${item.name} check failed (status=${res.status}, output=${combined.trim()})`,
    );
  }
}

function verifyImageFilesystem(image, platform) {
  const createArgs = ["create"];
  if (platform) createArgs.push("--platform", platform);
  createArgs.push(image);
  const containerId = execDocker(createArgs).stdout.trim();
  try {
    const exported = spawnSync("docker", ["export", containerId], {
      maxBuffer: 128 * 1024 * 1024,
      windowsHide: true,
    });
    assert(!exported.error && exported.status === 0, "docker export failed");
    const list = spawnSync("tar", ["-tvf", "-"], {
      input: exported.stdout,
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
      windowsHide: true,
    });
    assert(!list.error && list.status === 0, `tar inspection failed: ${list.stderr}`);
    const lines = list.stdout.split(/\r?\n/).filter(Boolean);
    for (const bin of ["usr/local/bin/api", "usr/local/bin/migrate", "usr/local/bin/xcactl"]) {
      const entry = lines.find((line) => line.endsWith(` ${bin}`) || line.endsWith(` ./${bin}`));
      assert(Boolean(entry), `missing binary ${bin}`);
      assert(entry.startsWith("-r-xr-xr-x"), `binary ${bin} must be mode 0555: ${entry}`);
    }
    assert(
      lines.some((l) => l.includes("etc/ssl/certs/ca-certificates.crt")),
      "missing system CA bundle",
    );
    assert(
      lines.some((l) => l.includes("usr/share/zoneinfo/Asia/Shanghai")),
      "missing tzdata",
    );
    assert(
      lines.some((l) => l.includes("etc/xca/certs")),
      "missing /etc/xca/certs mount point",
    );
    for (const forbidden of [".env", "_test.go", "ca.key", "server.key"]) {
      const leaked = lines.find((l) => l.endsWith(`/${forbidden}`) || l.endsWith(` ${forbidden}`));
      assert(!leaked, `forbidden artifact leaked into image: ${leaked}`);
    }
  } finally {
    execDocker(["rm", "-f", containerId], { allowFailure: true });
  }
}

function verifyComposeParsing(image) {
  const tempDir = mkdtempSync(join(tmpdir(), "xca-compose-verify-"));
  try {
    const certFile = join(tempDir, "postgres-ca.crt");
    writeFileSync(certFile, "-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----\n");
    const envFile = join(tempDir, "staging.env");
    const template = readFileSync(resolve(repoRoot, "deploy/.env.staging.example"), "utf8");
    const rendered = template
      .replace(/^XCA_BACKEND_IMAGE=.*$/m, `XCA_BACKEND_IMAGE=${image}`)
      .replace(/^POSTGRES_CA_CERT_PATH=.*$/m, `POSTGRES_CA_CERT_PATH=${certFile}`)
      .replace(/:CHANGE_ME@/g, ":ciVerifyPass1234567890abcdef@")
      .replace(/^SMTP_USERNAME=.*$/m, "SMTP_USERNAME=ci-user")
      .replace(/^SMTP_PASSWORD=.*$/m, "SMTP_PASSWORD=ci-pass")
      .replace(/^OTP_HMAC_KEY=.*$/m, "OTP_HMAC_KEY=MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=")
      .replace(
        /^RATE_LIMIT_HMAC_KEY=.*$/m,
        "RATE_LIMIT_HMAC_KEY=ZmVkY2JhOTg3NjU0MzIxMGZlZGNiYTk4NzY1NDMyMTA=",
      )
      .replace(/^TRUSTED_PROXY_CIDRS=.*$/m, "TRUSTED_PROXY_CIDRS=172.28.0.1/32");
    writeFileSync(envFile, rendered, { mode: 0o600 });

    const res = spawnSync(
      process.execPath,
      [resolve(repoRoot, "deploy/scripts/deploy.mjs"), "config", "--config-file", envFile],
      {
        cwd: repoRoot,
        encoding: "utf8",
        windowsHide: true,
        env: { ...process.env, PUBLIC_ORIGIN: "http://host-override-must-be-ignored.invalid" },
      },
    );
    assert(
      !res.error && res.status === 0,
      `deploy.mjs config verification failed:\n${res.stderr || res.stdout}`,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

const opts = parseArgs(process.argv.slice(2));
const inspected = verifyImageInspect(opts.image, opts.expectedRevision);
verifyEntrypoints(opts.image, opts.platform);
verifyImageFilesystem(opts.image, opts.platform);
if (opts.verifyCompose) verifyComposeParsing(opts.image);

const report = {
  verifiedAt: new Date().toISOString(),
  image: opts.image,
  platform: opts.platform || `${inspected.os}/${inspected.architecture}`,
  ...inspected,
  entrypointsVerified: ["api --healthcheck", "api --tls-probe", "migrate", "xcactl"],
  shellAbsent: true,
  composeVerified: opts.verifyCompose,
};
if (opts.out) {
  writeFileSync(resolve(opts.out), `${JSON.stringify(report, null, 2)}\n`, "utf8");
}
console.log(
  `Verified ${opts.image} (${report.platform}, ${(inspected.sizeBytes / 1024 / 1024).toFixed(1)} MB, user=${inspected.user})`,
);
