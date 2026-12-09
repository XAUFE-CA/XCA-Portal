#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { initEnvironment, parseEnvFile, updateImageReference, validateEnv } from "./lib/env.mjs";
import { backupPKI, initPKI, renewPKI, restorePKI } from "./lib/pki.mjs";
import { backupDatabase, initPostgresDatabase, restoreDatabase } from "./lib/postgres.mjs";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const deployDir = resolve(scriptDir, "..");
const repoRoot = resolve(deployDir, "..");
const composeFile = resolve(deployDir, "compose.yaml");
const backendDir = resolve(repoRoot, "backend");

const VALUE_FLAGS = new Map([
  ["--env", "env"],
  ["--tag", "tag"],
  ["--platform", "platform"],
  ["--goproxy", "goproxy"],
  ["--image", "image"],
  ["--dir", "dir"],
  ["--docker-dir", "dockerDir"],
  ["--docker-out-dir", "dockerOutDir"],
  ["--docker-in-dir", "dockerInDir"],
  ["--profile", "profile"],
  ["--san", "san"],
  ["--days", "days"],
  ["--ca-days", "caDays"],
  ["--out", "out"],
  ["--in", "in"],
  ["--container", "container"],
  ["--admin-user", "adminUser"],
  ["--backup-compose-file", "backupComposeFile"],
  ["--proxy-secret-file", "proxySecretFile"],
  ["--trusted-proxy-cidrs", "trustedProxyCidrs"],
  ["--ca-cert-path", "caCertPath"],
  ["--postgres-network", "postgresNetwork"],
  ["--tail", "tail"],
]);

const BOOLEAN_FLAGS = new Map([
  ["--push", "push"],
  ["--skip-cert-check", "skipCertCheck"],
  ["--non-interactive", "nonInteractive"],
  ["--rotate-otp", "rotateOtp"],
  ["--rotate-rate-limit", "rotateRateLimit"],
  ["--rotate-proxy-secret", "rotateProxySecret"],
  ["--force", "force"],
  ["--confirm", "confirm"],
  ["--follow", "follow"],
  ["--require-tls13", "requireTls13"],
  ["--require-pqc-kex", "requirePqcKex"],
  ["--require-pqc-full", "requirePqcFull"],
]);

// Runs a docker CLI command with clean compose environment variables.
// 以干净的 Compose 环境变量执行 docker 命令。
function runDocker(args, cwd = deployDir) {
  const env = { ...process.env };
  for (const key of ["COMPOSE_FILE", "COMPOSE_PROFILES", "COMPOSE_ENV_FILES"]) {
    delete env[key];
  }
  const result = spawnSync("docker", args, {
    cwd,
    env,
    stdio: "inherit",
    windowsHide: true,
  });
  if (result.error) {
    throw new Error(`Failed to execute docker: ${result.error.message}`);
  }
  if (result.status !== 0) {
    process.exitCode = result.status ?? 1;
    throw new Error(`docker ${args[0]} exited with status ${result.status}`);
  }
}

function composeBaseArgs(envFiles) {
  if (envFiles.length === 0) throw new Error("At least one --env-file is required");
  const args = ["compose", "--file", composeFile];
  for (const file of envFiles) args.push("--env-file", file);
  return args;
}

function loadAndValidate(envFiles, checkCertFile) {
  if (envFiles.length === 0) throw new Error("At least one --env-file is required");
  const merged = {};
  for (const file of envFiles) Object.assign(merged, parseEnvFile(file));
  validateEnv(merged, checkCertFile);
}

function parseFlags(argv) {
  const separator = argv.indexOf("--");
  const flagArgs = separator === -1 ? argv : argv.slice(0, separator);
  const passthrough = separator === -1 ? [] : argv.slice(separator + 1);
  const envFiles = [];
  const options = { tag: "xca-portal-backend:local", goproxy: process.env.GOPROXY ?? "" };

  for (let i = 0; i < flagArgs.length; i += 1) {
    const arg = flagArgs[i];
    if (
      arg === "--config-file" ||
      arg === "-c" ||
      arg === "--env-file" ||
      arg === "--migrate-file" ||
      arg === "-m" ||
      arg === "--migrate-env-file"
    ) {
      const next = flagArgs[++i];
      if (!next) throw new Error(`${arg} requires a file path`);
      envFiles.push(resolve(next));
      if (arg === "--migrate-file" || arg === "-m" || arg === "--migrate-env-file") {
        options.migrateEnvFile = resolve(next);
      } else {
        options.envFile = resolve(next);
      }
      continue;
    }
    const valueKey = VALUE_FLAGS.get(arg);
    if (valueKey) {
      const next = flagArgs[++i];
      if (!next) throw new Error(`${arg} requires a value`);
      options[valueKey] = next;
      continue;
    }
    const boolKey = BOOLEAN_FLAGS.get(arg);
    if (boolKey) {
      options[boolKey] = true;
      continue;
    }
    throw new Error(`Unknown option: ${arg}`);
  }
  return { envFiles, options, passthrough };
}

function printUsage() {
  console.error(
    [
      "Usage: node deploy/scripts/deploy.mjs <command> [options]",
      "",
      "Commands:",
      "  init       --env <staging|production> --config-file <file> [--migrate-file <file>] [--proxy-secret-file <file>] [--non-interactive] [--rotate-otp] [--rotate-rate-limit] [--rotate-proxy-secret]",
      "  pki        <init|renew|backup|restore> --dir <dir> [--profile ecdsa-p384|mldsa65-leaf|mldsa65-full] [--san <host>] [--days <n>] [--out <tar.gz>] [--in <tar.gz>] [--force]",
      "  pg-init    --config-file <file> [--migrate-file <file>] [--container <name>] [--admin-user <user>] [--backup-compose-file <path>]",
      "  build      [--tag <image>] [--platform <linux/amd64,linux/arm64>] [--goproxy <url>] [--push]",
      "  pull       --config-file <file> [--migrate-file <file>]",
      "  config     --config-file <file> [--migrate-file <file>] [--skip-cert-check]",
      "  backup     --config-file <file> [--migrate-file <file>] --out <dump> [--container <name>]",
      "  restore    --config-file <file> [--migrate-file <file>] --in <dump> --confirm [--container <name>]",
      "  migrate    --config-file <file> [--migrate-file <file>]",
      "  up         --config-file <file> [--migrate-file <file>]",
      "  down       --config-file <file> [--migrate-file <file>]",
      "  status     --config-file <file> [--migrate-file <file>]",
      "  logs       --config-file <file> [--migrate-file <file>] [--tail <n>] [--follow]",
      "  verify-tls --config-file <file> [--migrate-file <file>] [--require-tls13] [--require-pqc-kex] [--require-pqc-full]",
      "  rollback   --config-file <file> [--migrate-file <file>] --image <prev-image>",
      "  xcactl     --config-file <file> [--migrate-file <file>] -- <xcactl args...>",
    ].join("\n"),
  );
}

function handleBuild(options) {
  const buildArgs = options.goproxy ? ["--build-arg", `GOPROXY=${options.goproxy}`] : [];
  if (options.platform) {
    const args = [
      "buildx",
      "build",
      "--platform",
      options.platform,
      ...buildArgs,
      "--tag",
      options.tag,
      options.push ? "--push" : "--load",
      ".",
    ];
    runDocker(args, backendDir);
    return;
  }
  runDocker(["build", ...buildArgs, "--tag", options.tag, "."], backendDir);
}

function handlePKI(subcommand, options) {
  switch (subcommand) {
    case "init":
      return initPKI(deployDir, options);
    case "renew":
      return renewPKI(options);
    case "backup":
      return backupPKI(options);
    case "restore":
      return restorePKI(options);
    default:
      throw new Error("Usage: deploy.mjs pki <init|renew|backup|restore> [options]");
  }
}

function handleComposeCommand(command, envFiles, options, passthrough) {
  switch (command) {
    case "pull":
      return runDocker([...composeBaseArgs(envFiles), "pull"]);
    case "config":
      loadAndValidate(envFiles, !options.skipCertCheck);
      return runDocker([...composeBaseArgs(envFiles), "config", "--quiet"]);
    case "migrate":
      loadAndValidate(envFiles, true);
      return runDocker([...composeBaseArgs(envFiles), "run", "--rm", "migrate"]);
    case "up":
      loadAndValidate(envFiles, true);
      return runDocker([...composeBaseArgs(envFiles), "up", "--detach", "--wait"]);
    case "down":
      return runDocker([...composeBaseArgs(envFiles), "down", "--remove-orphans"]);
    case "status":
      return runDocker([...composeBaseArgs(envFiles), "ps"]);
    case "logs": {
      const logArgs = [...composeBaseArgs(envFiles), "logs", "--tail", options.tail || "100"];
      if (options.follow) logArgs.push("--follow");
      logArgs.push("api");
      return runDocker(logArgs);
    }
    case "verify-tls": {
      loadAndValidate(envFiles, true);
      const probeArgs = [...composeBaseArgs(envFiles), "run", "--rm", "tls-probe"];
      if (options.requireTls13) probeArgs.push("--require-tls13");
      if (options.requirePqcKex) probeArgs.push("--require-pqc-kex");
      if (options.requirePqcFull) probeArgs.push("--require-pqc-full");
      return runDocker(probeArgs);
    }
    case "rollback": {
      if (!options.envFile || !options.image) {
        throw new Error("rollback requires --config-file <file> and --image <previous-image>");
      }
      updateImageReference(options.envFile, options.image);
      loadAndValidate(envFiles, true);
      return runDocker([...composeBaseArgs(envFiles), "up", "--detach", "--wait"]);
    }
    case "xcactl":
      if (passthrough.length === 0) throw new Error("Pass xcactl arguments after --");
      loadAndValidate(envFiles, true);
      return runDocker([...composeBaseArgs(envFiles), "run", "--rm", "xcactl", ...passthrough]);
    default:
      printUsage();
      throw new Error(`Unknown command: ${command}`);
  }
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === "-h" || command === "--help") {
    printUsage();
    return;
  }
  if (command === "pki") {
    const [subcommand, ...pkiRest] = rest;
    const { options } = parseFlags(pkiRest);
    handlePKI(subcommand, options);
    return;
  }
  const { envFiles, options, passthrough } = parseFlags(rest);
  switch (command) {
    case "init":
      if (!options.envFile) throw new Error("init requires --config-file <file>");
      return await initEnvironment(deployDir, options);
    case "pg-init":
      if (envFiles.length === 0) throw new Error("pg-init requires --config-file <file>");
      return initPostgresDatabase(deployDir, envFiles, options);
    case "backup":
      if (envFiles.length === 0 || !options.out) {
        throw new Error("backup requires --config-file <file> and --out <dump-path>");
      }
      return backupDatabase(envFiles, options);
    case "restore":
      if (envFiles.length === 0 || !options.in) {
        throw new Error("restore requires --config-file <file> and --in <dump-path> --confirm");
      }
      return restoreDatabase(envFiles, options);
    case "build":
      return handleBuild(options);
    default:
      return handleComposeCommand(command, envFiles, options, passthrough);
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode ||= 1;
}
