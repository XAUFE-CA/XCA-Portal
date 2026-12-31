import { afterEach } from "bun:test";
import { createHash } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { composeBaseArgs, parseFlags } from "../../deploy/scripts/deploy.mjs";
import { MAX_SCHEMA } from "../../deploy/scripts/lib/database.mjs";
import { runDeployment } from "../../deploy/scripts/lib/deployment.mjs";
import { parseEnvFile, writeSecretFile } from "../../deploy/scripts/lib/env.mjs";

const OLD = `sha256:${"a".repeat(64)}`;
const NEW = `sha256:${"b".repeat(64)}`;
const REPO = "ghcr.io/xaufe-ca/xca-portal-backend@";
const tag = (digest: string) => `sha-${digest.slice(7, 19)}`;
const identity = (digest: string) => `sha256:${digest === OLD ? "1".repeat(64) : "2".repeat(64)}`;
const secrets = [
  "private-SMTP",
  "private-mig",
  "private-proxy",
  "private-token",
  "private-app",
  "private-github",
  "private-qq",
];
const cmd = ["--digest", NEW, "--yes"];
const maintenance = [...cmd, "--approve-migration", NEW];
const user = "65532:65532";
const id = "3".repeat(64);
const network = "isolated_net";
const dbUrl = (role: string) =>
  `postgresql://${role}:private-${role}@db:5432/portal?sslmode=verify-full&sslrootcert=/etc/xca/certs/postgres-ca.crt`;

export function isolatedHost(directory: () => string) {
  const roots: string[] = [];
  afterEach(() => {
    for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
  });
  return () => {
    const dir = directory();
    roots.push(dir);
    return new Host(dir);
  };
}

class Host {
  config: string;
  migration: string;
  root: string;
  cert: string;
  output: string[] = [];
  changes: string[] = [];
  calls: string[] = [];
  services: Partial<NonNullable<Parameters<typeof runDeployment>[3]>> = {};
  current = OLD;
  absent = false;
  initial = 17;
  target = 17;
  schema = 17;
  dirty = false;
  failure = "";
  tty = false;
  answers: string[] = [];
  api = { APP_ENV: "production", DATABASE_URL: dbUrl("app"), SMTP_PASSWORD: secrets[0] };
  volumeId = "original";
  activeSettings: Record<string, string> = {};
  media = {
    MEDIA_BUDGET_MIB: "10240",
    MEDIA_MIN_FREE_MIB: "1024",
    MEDIA_MIN_FREE_INODES: "4096",
    MEDIA_ROOT: "/var/lib/xca/images",
    GALLERY_UPLOADS_ENABLED: "false",
    ACTIVITY_UPLOADS_ENABLED: "false",
  };

  constructor(readonly dir: string) {
    this.config = join(dir, "app.env");
    this.migration = join(dir, "migrate.env");
    this.root = join(dir, ".xca-deploy-isolated");
    this.cert = join(dir, "ca.pem");
    writeSecretFile(this.cert, "-----BEGIN CERTIFICATE-----\nisolated\n-----END CERTIFICATE-----");
    const values = {
      COMPOSE_PROJECT_NAME: "isolated",
      POSTGRES_NETWORK: network,
      POSTGRES_CA_CERT_PATH: this.cert,
      XCA_BACKEND_IMAGE: REPO + OLD,
      API_DATABASE_URL: dbUrl("app"),
      API_HOST_PORT: "8081",
      SMTP_HOST: "smtp.example.org",
      SMTP_PORT: "465",
      SMTP_TLS_MODE: "implicit",
      SMTP_USERNAME: "isolated",
      SMTP_PASSWORD: secrets[0],
      MAIL_FROM: "user@example.org",
      PUBLIC_ORIGIN: "https://portal.example.org",
      TRUSTED_PROXY_CIDRS: "172.18.0.1/32",
      OTP_HMAC_KEY: Buffer.alloc(32, "abc").toString("base64"),
      RATE_LIMIT_HMAC_KEY: Buffer.alloc(32, "xyz").toString("base64"),
      DEPLOY_MIN_FREE_MIB: "1",
      DEPLOY_PG_CONTAINER: "db",
    };
    writeSecretFile(
      this.config,
      `${Object.entries(values)
        .map(([key, value]) => `${key}=${value}`)
        .join("\n")}\n`,
    );
    writeSecretFile(this.migration, `MIGRATE_DATABASE_URL=${dbUrl("mig")}\n`);
  }

  inspect() {
    const changed = this.failure === "runtime" && this.current === NEW;
    const hasMedia = this.current === NEW || this.initial >= 21;
    const totp = this.current === OLD && this.initial >= 23 ? { TOTP_ENCRYPTION_KEY: "" } : {};
    return JSON.stringify([
      {
        Id: id,
        Image: identity(this.current),
        State: { Status: "running", Running: true, Health: { Status: "healthy" } },
        Config: {
          User: user,
          Image: REPO + this.current,
          Cmd: ["/usr/local/bin/api"],
          Env: Object.entries(
            hasMedia ? { ...this.api, ...this.media, ...totp, ...this.activeSettings } : this.api,
          ).map(([key, value]) => `${key}=${changed ? "wrong" : value}`),
        },
        Mounts: [
          { Source: this.cert, Destination: "/etc/xca/certs/postgres-ca.crt", RW: false },
          ...(hasMedia && this.failure !== "missing-media"
            ? [
                {
                  Type: "volume",
                  Name: this.failure === "foreign-media" ? "other_media" : "isolated_media",
                  Destination: "/var/lib/xca",
                  RW: this.failure !== "read-only-media",
                },
              ]
            : []),
        ],
        NetworkSettings: {
          Networks: { [network]: {} },
          Ports: { "8080/tcp": [{ HostIp: "127.0.0.1", HostPort: "8081" }] },
        },
        HostConfig: { ReadonlyRootfs: true },
      },
    ]);
  }

  model(image: string, settings: Record<string, string>) {
    const ca = {
      type: "bind",
      source: this.cert,
      target: "/etc/xca/certs/postgres-ca.crt",
      read_only: true,
    };
    return JSON.stringify({
      name: "isolated",
      networks: { postgres_net: { name: network } },
      volumes: { media: { name: "isolated_media", external: true } },
      services: {
        xcactl: {
          environment: this.failure === "leaked-qq" ? { QQ_OAUTH_CLIENT_SECRET: "private-qq" } : {},
        },
        api: {
          image,
          volumes: [
            { type: "volume", source: "media", target: "/var/lib/xca", volume: { nocopy: true } },
            ca,
          ],
          environment: { ...this.api, ...this.media, ...settings },
          command: ["/usr/local/bin/api"],
          user,
          ports: [{ host_ip: "127.0.0.1", published: "8081" }],
        },
        migrate: {
          image,
          volumes: [ca],
          environment: { APP_ENV: "production", DATABASE_URL: dbUrl("mig") },
          command: ["/usr/local/bin/migrate", "up"],
        },
      },
    });
  }

  inspectVolume(args: string[]) {
    if (args[1] === "ls") return this.failure === "collision" ? "isolated_media" : "";
    if (args[1] === "create") {
      this.volumeId =
        args.find((item) => item.startsWith("net.xcac.media.id="))?.split("=")[1] ?? "";
      return "isolated_media";
    }
    if (this.failure === "lost") throw new Error("Missing volume");
    return JSON.stringify([
      {
        Name: "isolated_media",
        Driver: "local",
        Scope: "local",
        CreatedAt: "today",
        Mountpoint: "/volumes/isolated_media/_data",
        Labels: {
          "com.docker.compose.project": this.failure === "owner" ? "another" : "isolated",
          "com.docker.compose.volume": "media",
          "net.xcac.media.id": this.volumeId,
        },
      },
    ]);
  }

  mediaCommand(args: string[]) {
    if (args[0] === "volume") return this.inspectVolume(args);
    if (args[0] === "inspect" && args.includes("{{.State.Running}}"))
      return this.failure === "writer" ? "true" : "false";
    if (args[0] === "inspect") return identity(OLD);
    if (args[0] === "run")
      return this.failure === "space"
        ? "2 4096 8000"
        : this.failure === "inodes"
          ? "500000 4096 1"
          : "500000 4096 8000";
    if (args[0] === "exec") return "";
    if (args[0] === "ps" && args.includes("volume=isolated_media"))
      return this.failure === "shared" ? "another" : this.schema >= 21 && !this.absent ? id : "";
    return undefined;
  }

  docker(args: string[], env: Record<string, string> = {}) {
    const { XCA_BACKEND_IMAGE: image, ...settings } = env;
    const values = parseEnvFile(this.config);
    for (const key of [
      "TOTP_ENCRYPTION_KEY",
      "GITHUB_OAUTH_CLIENT_ID",
      "GITHUB_OAUTH_CLIENT_SECRET",
      "QQ_OAUTH_CLIENT_ID",
      "QQ_OAUTH_CLIENT_SECRET",
    ])
      settings[key] = values[key] ?? "";
    for (const key of Object.keys(this.media))
      if (!settings[key] && values[key]) settings[key] = values[key];
    this.calls.push(args.join(" "));
    const mediaResult = this.mediaCommand(args);
    if (mediaResult !== undefined) return mediaResult;
    if (args.includes("label=com.docker.compose.service=portal")) return "";
    if (args[0] === "ps") return this.absent ? "" : id;
    if (args.includes("version")) return "v2";
    if (args[0] === "container") return this.inspect();
    if (args[0] === "image") {
      const ref = args[2] === identity(this.current) ? REPO + this.current : args[2];
      return JSON.stringify([{ Id: identity(ref.slice(REPO.length)), RepoDigests: [ref] }]);
    }
    return this.compose(args, image, settings);
  }

  compose(args: string[], image: string, settings: Record<string, string>) {
    if (args.includes("config")) return this.model(image, settings);
    if (args.includes("stop")) this.changes.push("stop");
    else if (args[0] === "start") this.changes.push("start");
    else if (args.includes("tls-probe")) this.changes.push("tls-probe");
    else if (args.includes("up")) {
      this.absent = false;
      this.activeSettings = settings;
      this.current = image.slice(REPO.length);
      this.changes.push(this.current === NEW ? "candidate" : "previous");
      if (this.failure === "startup" && this.current === NEW)
        throw new Error("API failed to start");
      if (this.failure === "unknown") {
        this.dirty = true;
        throw new Error("unexpected exit");
      }
    } else if (args.at(-1) === "migrate") {
      this.changes.push("migrate");
      if (this.failure === "migration")
        throw new Error(
          `guard rejected ${dbUrl("mig")} private-app private-SMTP\nX-XCA-Proxy-Secret: private-proxy\nAuthorization: Bearer private-token\nGITHUB_OAUTH_CLIENT_SECRET=private-github\nQQ_OAUTH_CLIENT_SECRET=private-qq`,
        );
      this.schema = this.target;
    } else throw new Error("Unexpected Docker operation");
    return "";
  }

  artifact(digest: string) {
    const size = digest === OLD ? this.initial : this.target;
    const migrations = Array.from(
      { length: size },
      (_, i) => `${String(i + 1).padStart(6, "0")}_schema.up.sql`,
    );
    return {
      digest,
      image: REPO + digest,
      release: tag(digest),
      revision: digest.slice(7, 47),
      migrations,
      blobs: migrations.map(
        (_, i) => `${this.failure === "rewrite" && digest === NEW ? "changed" : "sql"}-${i}`,
      ),
    };
  }

  async probe(url: URL, options: RequestInit) {
    this.calls.push(url.href);
    if (
      options.credentials !== "omit" ||
      options.redirect !== "error" ||
      !options.signal ||
      options.headers
    )
      throw new Error("Unsafe probe");
    if (url.pathname === "/readyz" && this.current === NEW && this.failure === "timeout")
      throw new DOMException("private-token", "TimeoutError");
    if (url.pathname === "/api/v1/auth/passkeys/capabilities")
      return Response.json(
        {
          management: false,
          authentication: false,
          github: this.activeSettings.GITHUB_OAUTH_CLIENT_ID ? true : undefined,
          qq: this.activeSettings.QQ_OAUTH_CLIENT_ID && this.failure !== "qq" ? true : undefined,
        },
        { headers: { "cache-control": "no-store" } },
      );
    if (url.pathname === "/api/v1/media/capabilities")
      return Response.json(
        {
          gallery_thumbnail:
            this.activeSettings.GALLERY_UPLOADS_ENABLED === "true" &&
            this.failure !== "capabilities",
          activity_cover: this.activeSettings.ACTIVITY_UPLOADS_ENABLED === "true",
        },
        { headers: { "cache-control": "no-store" } },
      );
    if (url.pathname === "/api/v1/auth/session") {
      return Response.json(
        { identity: this.failure === "session" && this.current === NEW ? {} : null },
        { headers: { "cache-control": "no-store" } },
      );
    }
    return Response.json({ status: url.pathname === "/healthz" ? "ok" : "ready" });
  }

  run(command: string, ...args: string[]) {
    const flags = parseFlags(["-c", this.config, "-m", this.migration, "--no-color", ...args]);
    return runDeployment(command, flags, composeBaseArgs, {
      tty: this.tty,
      ask: async () => this.answers.shift() ?? "",
      log: (line) => this.output.push(line),
      run: (_, argv, opts) => this.docker(argv, opts?.env),
      runArchive: (_, input, output) => {
        if (output !== null) writeFileSync(output, "test tar");
        if (input !== null && this.failure === "tar") throw new Error("media archive failed");
        return "";
      },
      fetch: (url, opts) => this.probe(url, opts),
      pause: async () => {
        this.calls.push("retry");
      },
      db: {
        MAX_SCHEMA,
        checkDatabase: () => {
          if (this.failure === "database") throw new Error("DB offline");
        },
        checkMigration: (_, version, stopped, target = version) => {
          if (target >= 21 && this.failure === "wrong-role")
            throw new Error("gallery.app_role mismatch");
          if (stopped && !this.absent && !this.changes.includes("stop"))
            throw new Error("API still writing");
          if (this.schema !== version) throw new Error("schema changed");
        },
        readSchema: () => ({ version: this.schema, dirty: this.dirty }),
        backup: (_, path) => {
          this.changes.push("backup");
          if (this.failure === "backup") throw new Error("Archive verification failed");
          const sha256 = createHash("sha256").update("test dump").digest("hex");
          writeSecretFile(path, "test dump");
          writeSecretFile(`${path}.sha256`, `${sha256}  archive`);
          return { path, sha256, bytes: 9 };
        },
      },
      ...this.services,
      release: {
        checkRegistry: () => {
          if (this.failure === "network") throw new Error("Registry unreachable");
        },
        listReleases: () => [{ digest: NEW, release: tag(NEW) }],
        verifyImageName: (_, image) => image.slice(REPO.length),
        verifyRelease: (_, req) => {
          if (
            this.failure === "signature" ||
            (this.failure === "currentSignature" && req.digest === OLD)
          )
            throw new Error("Signature rejected");
          return this.artifact(req.digest ?? NEW);
        },
        pullRelease: async (_, artifact) => {
          this.changes.push("pull");
          if (this.failure === "pull") throw new Error("Pull failed");
          return identity(artifact.digest);
        },
        ...this.services.release,
      },
    });
  }
}

export { cmd, maintenance, NEW, OLD, REPO, secrets, tag };
