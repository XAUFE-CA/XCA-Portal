import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline/promises";

export const REQUIRED_KEYS = [
  "COMPOSE_PROJECT_NAME",
  "XCA_BACKEND_IMAGE",
  "API_HOST_PORT",
  "POSTGRES_CA_CERT_PATH",
  "MIGRATE_DATABASE_URL",
  "API_DATABASE_URL",
  "SMTP_HOST",
  "SMTP_PORT",
  "SMTP_TLS_MODE",
  "SMTP_USERNAME",
  "SMTP_PASSWORD",
  "MAIL_FROM",
  "OTP_HMAC_KEY",
  "RATE_LIMIT_HMAC_KEY",
  "PUBLIC_ORIGIN",
  "TRUSTED_PROXY_CIDRS",
];

// Generates a 32-byte random Base64 key suitable for OTP_HMAC_KEY or RATE_LIMIT_HMAC_KEY.
// 生成适用于 OTP_HMAC_KEY 或 RATE_LIMIT_HMAC_KEY 的 32 字节随机 Base64 密钥。
export function generateBase64Secret() {
  return randomBytes(32).toString("base64");
}

// Generates a URL-safe random token for database passwords or proxy secrets.
// 生成适用于数据库密码或代理共享密钥的 URL 安全随机凭据。
export function generateUrlSafeSecret(bytes = 24) {
  return randomBytes(bytes).toString("hex");
}

// Sets restrictive POSIX permissions when supported; no-op on Windows.
// 在支持的 POSIX 平台上设置严格文件权限，Windows 下自动跳过。
export function restrictPermissions(targetPath, mode) {
  if (process.platform === "win32") return;
  chmodSync(targetPath, mode);
}

// Parses KEY=VALUE lines without invoking a shell or printing secret values.
// 解析 KEY=VALUE 配置行，不经过 shell 也不输出敏感值。
export function parseEnvFile(filePath) {
  if (!existsSync(filePath)) {
    throw new Error(`Environment file does not exist: ${filePath}`);
  }
  const values = {};
  const content = readFileSync(filePath, "utf8");
  for (const [index, raw] of content.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const separator = line.indexOf("=");
    if (separator <= 0) {
      throw new Error(`Invalid line ${index + 1} in ${filePath}`);
    }
    values[line.slice(0, separator).trim()] = line.slice(separator + 1);
  }
  return values;
}

function checkCertPath(values, checkCertFile, errors) {
  if (!checkCertFile || !values.POSTGRES_CA_CERT_PATH) return;
  const certPath = values.POSTGRES_CA_CERT_PATH;
  if (process.platform === "win32" && certPath.startsWith("/")) return;
  if (!existsSync(certPath)) {
    errors.push(`POSTGRES_CA_CERT_PATH does not exist: ${certPath}`);
  } else if (!statSync(certPath).isFile()) {
    errors.push(`POSTGRES_CA_CERT_PATH must be a regular file: ${certPath}`);
  }
}

// Validates required deployment fields and catches unreplaced template placeholders.
// 校验必填部署字段，并拦截未替换的模板占位值。
export function validateEnv(values, checkCertFile) {
  const errors = [];
  for (const key of REQUIRED_KEYS) {
    const value = values[key] ?? "";
    if (!value) errors.push(`${key} is empty or missing`);
    else if (value.includes("CHANGE_ME"))
      errors.push(`${key} still contains a CHANGE_ME placeholder`);
  }
  for (const key of ["MIGRATE_DATABASE_URL", "API_DATABASE_URL"]) {
    if (values[key] && !values[key].includes("sslmode=verify-full")) {
      errors.push(`${key} must enforce sslmode=verify-full`);
    }
  }
  if (values.PUBLIC_ORIGIN && !values.PUBLIC_ORIGIN.startsWith("https://")) {
    errors.push("PUBLIC_ORIGIN must use https://");
  }
  if (values.API_HOST_PORT && !/^\d+$/.test(values.API_HOST_PORT)) {
    errors.push("API_HOST_PORT must be a numeric TCP port");
  }
  if (
    values.TRUSTED_PROXY_CIDRS &&
    /(^|,)\s*(0\.0\.0\.0\/0|::\/0)\s*(,|$)/.test(values.TRUSTED_PROXY_CIDRS)
  ) {
    errors.push("TRUSTED_PROXY_CIDRS must not include 0.0.0.0/0 or ::/0");
  }
  checkCertPath(values, checkCertFile, errors);
  if (errors.length > 0) {
    throw new Error(`Environment validation failed:\n- ${errors.join("\n- ")}`);
  }
}

function writeSecretFile(filePath, content) {
  const parent = dirname(filePath);
  mkdirSync(parent, { recursive: true });
  restrictPermissions(parent, 0o700);
  writeFileSync(filePath, content, { encoding: "utf8", mode: 0o600 });
  restrictPermissions(filePath, 0o600);
}

function replacePlaceholderUrl(templateUrl, password) {
  return templateUrl.replace(":CHANGE_ME@", `:${password}@`);
}

function renderEnvLines(templateContent, values) {
  const written = new Set();
  const lines = templateContent.split(/\r?\n/).map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return line;
    const sep = line.indexOf("=");
    if (sep <= 0) return line;
    const key = line.slice(0, sep).trim();
    if (!(key in values)) return line;
    written.add(key);
    return `${key}=${values[key]}`;
  });
  for (const [key, value] of Object.entries(values)) {
    if (!written.has(key)) lines.push(`${key}=${value}`);
  }
  return `${lines.join("\n").replace(/\n+$/, "")}\n`;
}

function applySecretRotation(merged, options) {
  const needsNewOtp = !merged.OTP_HMAC_KEY || merged.OTP_HMAC_KEY.includes("CHANGE_ME");
  if (needsNewOtp) {
    merged.OTP_HMAC_KEY = generateBase64Secret();
    merged.OTP_HMAC_KEY_VERSION = merged.OTP_HMAC_KEY_VERSION || "1";
  } else if (options.rotateOtp) {
    const currentVersion = Number.parseInt(merged.OTP_HMAC_KEY_VERSION || "1", 10);
    const prevEntry = `${currentVersion}:${merged.OTP_HMAC_KEY}`;
    const existingPrev = (merged.OTP_PREVIOUS_HMAC_KEYS || "").trim();
    merged.OTP_PREVIOUS_HMAC_KEYS = existingPrev ? `${existingPrev},${prevEntry}` : prevEntry;
    merged.OTP_HMAC_KEY_VERSION = String(currentVersion + 1);
    merged.OTP_HMAC_KEY = generateBase64Secret();
  }
  const needsRateKey =
    !merged.RATE_LIMIT_HMAC_KEY || merged.RATE_LIMIT_HMAC_KEY.includes("CHANGE_ME");
  if (needsRateKey || options.rotateRateLimit) {
    let next = generateBase64Secret();
    while (next === merged.OTP_HMAC_KEY) next = generateBase64Secret();
    merged.RATE_LIMIT_HMAC_KEY = next;
  }
}

async function promptInteractiveValues(merged) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const ask = async (label, key) => {
      const current = merged[key] ?? "";
      const shown = current.includes("CHANGE_ME") ? "" : current;
      const answer = (await rl.question(`${label}${shown ? ` [${shown}]` : ""}: `)).trim();
      if (answer) merged[key] = answer;
    };
    await ask("Backend image reference (XCA_BACKEND_IMAGE)", "XCA_BACKEND_IMAGE");
    await ask(
      "Trusted proxy CIDRs (TRUSTED_PROXY_CIDRS, e.g. 172.28.0.1/32)",
      "TRUSTED_PROXY_CIDRS",
    );
    await ask("SMTP host (leave blank to keep placeholder)", "SMTP_HOST");
    await ask("SMTP port (465 implicit or 587 starttls)", "SMTP_PORT");
    await ask("SMTP TLS mode (implicit|starttls)", "SMTP_TLS_MODE");
    await ask("SMTP username (leave blank to keep placeholder)", "SMTP_USERNAME");
    await ask("SMTP password (leave blank to keep placeholder)", "SMTP_PASSWORD");
    await ask("Sender address (MAIL_FROM)", "MAIL_FROM");
  } finally {
    rl.close();
  }
}

// Idempotently initializes or rotates deployment env files without silently overwriting existing secrets.
// 幂等初始化或轮换部署环境文件，绝不静默覆盖已有密钥与配置。
export async function initEnvironment(deployDir, options) {
  const envName = options.env || "staging";
  if (envName !== "staging" && envName !== "production") {
    throw new Error("--env must be staging or production");
  }
  const templatePath = resolve(deployDir, `.env.${envName}.example`);
  const templateText = readFileSync(templatePath, "utf8");
  const templateValues = parseEnvFile(templatePath);

  const envFile = resolve(options.envFile);
  const existing = existsSync(envFile) ? parseEnvFile(envFile) : {};
  const merged = { ...templateValues, ...existing };

  if (options.migrateEnvFile && existsSync(resolve(options.migrateEnvFile))) {
    Object.assign(merged, parseEnvFile(resolve(options.migrateEnvFile)));
  }

  if (merged.MIGRATE_DATABASE_URL.includes(":CHANGE_ME@")) {
    merged.MIGRATE_DATABASE_URL = replacePlaceholderUrl(
      merged.MIGRATE_DATABASE_URL,
      generateUrlSafeSecret(24),
    );
  }
  if (merged.API_DATABASE_URL.includes(":CHANGE_ME@")) {
    merged.API_DATABASE_URL = replacePlaceholderUrl(
      merged.API_DATABASE_URL,
      generateUrlSafeSecret(24),
    );
  }

  applySecretRotation(merged, options);

  if (options.image) merged.XCA_BACKEND_IMAGE = options.image;
  if (options.trustedProxyCidrs) merged.TRUSTED_PROXY_CIDRS = options.trustedProxyCidrs;
  if (options.caCertPath) merged.POSTGRES_CA_CERT_PATH = options.caCertPath;
  if (options.postgresNetwork) merged.POSTGRES_NETWORK = options.postgresNetwork;

  if (!options.nonInteractive && process.stdin.isTTY) {
    await promptInteractiveValues(merged);
  }

  if (options.migrateEnvFile) {
    const migratePath = resolve(options.migrateEnvFile);
    const migrateLine = `MIGRATE_DATABASE_URL=${merged.MIGRATE_DATABASE_URL}\n`;
    writeSecretFile(migratePath, migrateLine);
    const runtimeValues = { ...merged };
    delete runtimeValues.MIGRATE_DATABASE_URL;
    const filteredTemplate = templateText
      .split(/\r?\n/)
      .filter((line) => !line.trim().startsWith("MIGRATE_DATABASE_URL="))
      .join("\n");
    writeSecretFile(envFile, renderEnvLines(filteredTemplate, runtimeValues));
  } else {
    writeSecretFile(envFile, renderEnvLines(templateText, merged));
  }

  if (options.proxySecretFile) {
    const proxyPath = resolve(options.proxySecretFile);
    const current = existsSync(proxyPath) ? parseEnvFile(proxyPath) : {};
    if (!current.NUXT_BACKEND_PROXY_SECRET || options.rotateProxySecret) {
      const secret = generateUrlSafeSecret(32);
      writeSecretFile(
        proxyPath,
        `# Shared secret between EdgeOne Makers Nitro and BaoTa Nginx (do not pass to Go API)\nNUXT_BACKEND_PROXY_SECRET=${secret}\n`,
      );
    }
  }

  console.log(`Initialized ${envName} environment at ${envFile} (existing secrets preserved)`);
  if (options.migrateEnvFile) {
    console.log(`Separated migration credentials at ${resolve(options.migrateEnvFile)}`);
  }
  if (options.proxySecretFile) {
    console.log(`Proxy shared secret ready at ${resolve(options.proxySecretFile)}`);
  }
}

// Updates XCA_BACKEND_IMAGE in an env file for controlled rollbacks without touching other secrets.
// 在不改动其余密钥的前提下更新环境文件中的 XCA_BACKEND_IMAGE，用于受控回滚。
export function updateImageReference(envFile, newImage) {
  const absPath = resolve(envFile);
  const content = readFileSync(absPath, "utf8");
  let replaced = false;
  const updated = content
    .split(/\r?\n/)
    .map((line) => {
      if (line.trim().startsWith("XCA_BACKEND_IMAGE=")) {
        replaced = true;
        return `XCA_BACKEND_IMAGE=${newImage}`;
      }
      return line;
    })
    .join("\n");
  if (!replaced) {
    throw new Error(`XCA_BACKEND_IMAGE entry not found in ${absPath}`);
  }
  writeSecretFile(absPath, updated);
}
