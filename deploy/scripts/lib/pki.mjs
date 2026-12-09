import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { restrictPermissions, writeSecretFile } from "./env.mjs";

const OPENSSL_IMAGE =
  "postgres:18.4@sha256:a02db8cac496f15b094798a38254f14d6e00741f709360e5e00bb6668ea31636";

const PROFILES = {
  "ecdsa-p384": {
    caAlg: "ecdsa-p384",
    leafAlg: "ecdsa-p384",
    tier: "level_2_hybrid_kex (TLS 1.3 + X25519MLKEM768 + ECDSA P-384 CA/leaf)",
  },
  "mldsa65-leaf": {
    caAlg: "ecdsa-p384",
    leafAlg: "ML-DSA-65",
    tier: "level_2_transitional_mldsa_leaf (TLS 1.3 + X25519MLKEM768 + ECDSA P-384 CA + ML-DSA-65 leaf)",
  },
  "mldsa65-full": {
    caAlg: "ML-DSA-65",
    leafAlg: "ML-DSA-65",
    tier: "level_3_full_pqc (ML-DSA-65 CA/leaf; blocked for Go 1.27 client handshake due to go.dev/issue/82536)",
  },
};

function assertSafeSan(san) {
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,251}[A-Za-z0-9])?$/.test(san)) {
    throw new Error(`Invalid certificate SAN hostname: ${san}`);
  }
}

function assertPositiveDays(raw, label) {
  if (!/^\d+$/.test(String(raw))) {
    throw new Error(`${label} must be a positive integer`);
  }
  const n = Number.parseInt(String(raw), 10);
  if (n < 1 || n > 3650) {
    throw new Error(`${label} must be between 1 and 3650 days`);
  }
  return String(n);
}

function assertSafeArchiveName(name) {
  if (!/^[A-Za-z0-9._-]+\.tar\.gz$/.test(name)) {
    throw new Error(`Unsafe PKI archive filename (must end with .tar.gz): ${name}`);
  }
}

// Converts Windows paths to WSL daemon paths when targeting a Linux Docker engine from Windows.
// 在 Windows 调用 Linux/WSL Docker 引擎时将宿主机路径转换为容器挂载路径。
export function toDockerMountPath(hostPath, dockerPathOverride) {
  if (dockerPathOverride) return dockerPathOverride;
  if (process.platform !== "win32") return resolve(hostPath);
  const normalized = resolve(hostPath).replaceAll("\\", "/");
  const match = normalized.match(/^([A-Za-z]):\/(.*)$/);
  return match ? `/mnt/${match[1].toLowerCase()}/${match[2]}` : normalized;
}

function keygenCommand(alg, outPath) {
  if (alg === "ecdsa-p384") {
    return `openssl ecparam -name secp384r1 -genkey -noout -out ${outPath}`;
  }
  return `openssl genpkey -algorithm ${alg} -out ${outPath}`;
}

function runOpenSSLContainer(mountSource, shellScript) {
  const res = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "--mount",
      `type=bind,source=${mountSource},target=/work`,
      "--entrypoint",
      "sh",
      OPENSSL_IMAGE,
      "-c",
      shellScript,
    ],
    { encoding: "utf8", windowsHide: true },
  );
  if (res.error || res.status !== 0) {
    throw new Error(`OpenSSL container failed:\n${res.stderr || res.error?.message}`);
  }
  return res.stdout;
}

function ensurePkiDirs(baseDir) {
  const dirs = {
    caPrivate: join(baseDir, "ca-private"),
    caPublic: join(baseDir, "ca"),
    pgTls: join(baseDir, "postgres-tls"),
    backups: join(baseDir, "backups"),
  };
  for (const dir of Object.values(dirs)) {
    mkdirSync(dir, { recursive: true });
  }
  restrictPermissions(dirs.caPrivate, 0o700);
  restrictPermissions(dirs.pgTls, 0o750);
  restrictPermissions(dirs.backups, 0o700);
  return dirs;
}

function buildLeafIssueScript(leafAlg, san, leafDays) {
  return [
    "set -e",
    keygenCommand(leafAlg, "/work/postgres-tls/server.key"),
    `openssl req -new -key /work/postgres-tls/server.key -out /work/postgres-tls/server.csr -subj '/CN=${san}' -addext 'subjectAltName=DNS:${san}'`,
    `openssl x509 -req -in /work/postgres-tls/server.csr -CA /work/ca/postgres-ca.crt -CAkey /work/ca-private/ca.key -CAcreateserial -CAserial /work/ca-private/ca.srl -out /work/postgres-tls/server.crt -days ${leafDays} -extfile /dev/stdin <<'EOF'`,
    "basicConstraints=critical,CA:FALSE",
    "keyUsage=critical,digitalSignature",
    "extendedKeyUsage=serverAuth",
    `subjectAltName=DNS:${san}`,
    "EOF",
    "rm -f /work/postgres-tls/server.csr",
    "openssl verify -CAfile /work/ca/postgres-ca.crt /work/postgres-tls/server.crt",
    "chmod 644 /work/ca/postgres-ca.crt /work/postgres-tls/server.crt",
    "chmod 600 /work/ca-private/ca.key /work/postgres-tls/server.key",
  ].join("\n");
}

// Initializes private CA and PostgreSQL server certificate with strict offline separation for ca.key.
// 初始化私有 CA 与 PostgreSQL 服务端证书，严格将 ca.key 隔离在离线目录中。
export function initPKI(deployDir, options) {
  const profileName = options.profile || "ecdsa-p384";
  const profile = PROFILES[profileName];
  if (!profile) {
    throw new Error(
      `Unknown PKI profile ${profileName}. Valid: ${Object.keys(PROFILES).join(", ")}`,
    );
  }
  if (!options.dir) throw new Error("pki init requires --dir <path>");
  const baseDir = resolve(options.dir);
  const dirs = ensurePkiDirs(baseDir);
  const caKeyPath = join(dirs.caPrivate, "ca.key");
  const caCertPath = join(dirs.caPublic, "postgres-ca.crt");
  const serverCertPath = join(dirs.pgTls, "server.crt");

  if (
    (existsSync(caKeyPath) || existsSync(caCertPath) || existsSync(serverCertPath)) &&
    !options.force
  ) {
    console.log(
      `PKI artifacts already exist under ${baseDir}; skipping overwrite (use renew or --force)`,
    );
    return;
  }

  const san = options.san || "postgresql_18_xca";
  assertSafeSan(san);
  const caDays = assertPositiveDays(options.caDays || "1825", "--ca-days");
  const leafDays = assertPositiveDays(options.days || "90", "--days");
  const mountPath = toDockerMountPath(baseDir, options.dockerDir);

  const script = [
    "set -e",
    keygenCommand(profile.caAlg, "/work/ca-private/ca.key"),
    `openssl req -x509 -new -key /work/ca-private/ca.key -out /work/ca/postgres-ca.crt -days ${caDays} -subj '/CN=XCA Portal Internal PostgreSQL CA' -addext 'basicConstraints=critical,CA:TRUE' -addext 'keyUsage=critical,keyCertSign,cRLSign'`,
    buildLeafIssueScript(profile.leafAlg, san, leafDays),
  ].join("\n");

  const output = runOpenSSLContainer(mountPath, script);

  const hbaDest = join(dirs.pgTls, "pg_hba.conf");
  if (!existsSync(hbaDest)) {
    copyFileSync(resolve(deployDir, "postgres/pg_hba.tls.conf.example"), hbaDest);
  }
  restrictPermissions(caKeyPath, 0o600);
  restrictPermissions(join(dirs.pgTls, "server.key"), 0o600);
  writeSecretFile(
    join(baseDir, "pki-profile.json"),
    `${JSON.stringify({ profile: profileName, tier: profile.tier, san, issuedAt: new Date().toISOString() }, null, 2)}\n`,
  );
  console.log(output.trim());
  console.log(`PKI initialized (${profileName}: ${profile.tier})`);
  console.log(`Offline CA key (DO NOT mount to containers): ${caKeyPath}`);
  console.log(`Public CA cert (mount :ro to API):           ${caCertPath}`);
  console.log(`PostgreSQL TLS dir (mount :ro to PG):        ${dirs.pgTls}`);
}

// Renews the PostgreSQL server leaf certificate from the existing CA while backing up the prior leaf.
// 使用既有 CA 续期 PostgreSQL 服务端证书，并在覆盖前自动备份旧证书。
export function renewPKI(options) {
  if (!options.dir) throw new Error("pki renew requires --dir <path>");
  const baseDir = resolve(options.dir);
  const dirs = ensurePkiDirs(baseDir);
  const caKeyPath = join(dirs.caPrivate, "ca.key");
  const caCertPath = join(dirs.caPublic, "postgres-ca.crt");
  if (!existsSync(caKeyPath) || !existsSync(caCertPath)) {
    throw new Error(`Existing CA not found under ${baseDir}; run pki init first`);
  }
  const metaPath = join(baseDir, "pki-profile.json");
  const meta = existsSync(metaPath) ? JSON.parse(readFileSync(metaPath, "utf8")) : {};
  const profileName = options.profile || meta.profile || "ecdsa-p384";
  const profile = PROFILES[profileName];
  if (!profile) throw new Error(`Unknown PKI profile: ${profileName}`);
  const san = options.san || meta.san || "postgresql_18_xca";
  assertSafeSan(san);
  const leafDays = assertPositiveDays(options.days || "90", "--days");

  const stamp = new Date().toISOString().replaceAll(/[:.]/g, "-");
  const backupDir = join(dirs.backups, `leaf-${stamp}`);
  mkdirSync(backupDir, { recursive: true });
  restrictPermissions(backupDir, 0o700);
  for (const name of ["server.crt", "server.key"]) {
    const src = join(dirs.pgTls, name);
    if (existsSync(src)) copyFileSync(src, join(backupDir, name));
  }

  const mountPath = toDockerMountPath(baseDir, options.dockerDir);
  const output = runOpenSSLContainer(
    mountPath,
    buildLeafIssueScript(profile.leafAlg, san, leafDays),
  );
  restrictPermissions(join(dirs.pgTls, "server.key"), 0o600);
  console.log(output.trim());
  console.log(`Renewed server leaf certificate (prior leaf backed up to ${backupDir})`);
}

// Creates a compressed backup archive of the PKI directory with 0600 permissions and SHA-256 sidecar.
// 将 PKI 目录打包为 0600 权限备份归档并生成 SHA-256 校验文件。
export function backupPKI(options) {
  if (!options.dir || !options.out) throw new Error("pki backup requires --dir and --out");
  const baseDir = resolve(options.dir);
  const outPath = resolve(options.out);
  const archiveName = basename(outPath);
  assertSafeArchiveName(archiveName);
  mkdirSync(dirname(outPath), { recursive: true });
  const srcMount = toDockerMountPath(baseDir, options.dockerDir);
  const dstMount = toDockerMountPath(dirname(outPath), options.dockerOutDir);
  const res = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "--mount",
      `type=bind,source=${srcMount},target=/src,readonly`,
      "--mount",
      `type=bind,source=${dstMount},target=/out`,
      "--entrypoint",
      "sh",
      OPENSSL_IMAGE,
      "-c",
      `tar -czf "/out/${archiveName}" -C /src ca ca-private postgres-tls pki-profile.json`,
    ],
    { encoding: "utf8", windowsHide: true },
  );
  if (res.error || res.status !== 0) {
    throw new Error(`PKI backup failed: ${res.stderr || res.error?.message}`);
  }
  restrictPermissions(outPath, 0o600);
  const sha256 = createHash("sha256").update(readFileSync(outPath)).digest("hex");
  writeFileSync(`${outPath}.sha256`, `${sha256}  ${archiveName}\n`, { mode: 0o600 });
  restrictPermissions(`${outPath}.sha256`, 0o600);
  console.log(`PKI backup written to ${outPath} (sha256=${sha256})`);
}

// Restores a PKI backup archive into a target directory without silently overwriting unless --force is set.
// 从备份归档恢复 PKI 目录，除非显式传入 --force，否则不静默覆盖既有材料。
export function restorePKI(options) {
  if (!options.dir || !options.in) throw new Error("pki restore requires --dir and --in");
  const inPath = resolve(options.in);
  const baseDir = resolve(options.dir);
  const archiveName = basename(inPath);
  assertSafeArchiveName(archiveName);
  if (!existsSync(inPath)) throw new Error(`Backup archive not found: ${inPath}`);
  if (existsSync(join(baseDir, "ca-private/ca.key")) && !options.force) {
    throw new Error(`Target PKI directory ${baseDir} already has ca.key; pass --force to restore`);
  }
  const sidecarPath = `${inPath}.sha256`;
  if (existsSync(sidecarPath)) {
    const expected = readFileSync(sidecarPath, "utf8").trim().split(/\s+/)[0];
    const actual = createHash("sha256").update(readFileSync(inPath)).digest("hex");
    if (expected && actual !== expected) {
      throw new Error(`PKI backup checksum mismatch for ${inPath}`);
    }
  }
  mkdirSync(baseDir, { recursive: true });
  const srcMount = toDockerMountPath(dirname(inPath), options.dockerInDir);
  const dstMount = toDockerMountPath(baseDir, options.dockerDir);
  const res = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "--mount",
      `type=bind,source=${srcMount},target=/in,readonly`,
      "--mount",
      `type=bind,source=${dstMount},target=/dst`,
      "--entrypoint",
      "sh",
      OPENSSL_IMAGE,
      "-c",
      `tar -xzf "/in/${archiveName}" -C /dst && chmod 700 /dst/ca-private && chmod 600 /dst/ca-private/ca.key /dst/postgres-tls/server.key`,
    ],
    { encoding: "utf8", windowsHide: true },
  );
  if (res.error || res.status !== 0) {
    throw new Error(`PKI restore failed: ${res.stderr || res.error?.message}`);
  }
  console.log(`PKI restored into ${baseDir}`);
}
