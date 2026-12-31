import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  chmodSync,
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
import {
  inspectPortal,
  portalExists,
  preparePortal,
  removePortal,
  startPortal,
} from "../../deploy/scripts/lib/portal-runtime.mjs";

const digest = `sha256:${"a".repeat(64)}`;
const imageId = `sha256:${"b".repeat(64)}`;
const revision = "c".repeat(40);
const image = `ghcr.io/xaufe-ca/xca-portal-frontend@${digest}`;
const artifact = { image, revision, digest, release: `sha-${revision.slice(0, 12)}` };
const id = "d".repeat(64);
const tempId = "e".repeat(64);
const settings = {
  COMPOSE_PROJECT_NAME: "test",
  NUXT_SITE_NOINDEX: "true",
  PORTAL_MEM_LIMIT: "512m",
  PORTAL_CPUS: "1",
  PORTAL_HOST_PORT: "3100",
  XCA_PORTAL_IMAGE: image,
  PUBLIC_ORIGIN: "https://example.org",
  API_DATABASE_URL: "private",
};
const network = "test_portal_net";
const logs = { "max-file": "10", "max-size": "10m" };
const environment = { NUXT_SITE_NOINDEX: "true", XCA_DISABLE_BACKEND_PROXY: "1" };
const project = { "com.docker.compose.project": "test" };
const roots: string[] = [];
afterEach(() => {
  for (const path of roots.splice(0)) rmSync(path, { force: true, recursive: true });
});

function container(temporary: boolean) {
  const binding = (HostPort: string) => ({ "3000/tcp": [{ HostIp: "127.0.0.1", HostPort }] });
  return {
    Id: temporary ? tempId : id,
    Image: imageId,
    State: { Running: true, Status: "running", Health: { Status: "healthy" } },
    Config: {
      Image: image,
      User: "65532:65532",
      Cmd: ["node", ".output/server/index.mjs"],
      Labels: {
        ...project,
        "com.docker.compose.service": "portal",
        "com.docker.compose.oneoff": temporary ? "True" : "False",
        "org.opencontainers.image.revision": revision,
        "org.opencontainers.image.version": artifact.release,
        "org.opencontainers.image.source": "https://github.com/XAUFE-CA/XCA-Portal",
      },
      Env: [
        `XCA_PORTAL_REVISION=${revision}`,
        "NUXT_SITE_NOINDEX=true",
        "XCA_DISABLE_BACKEND_PROXY=1",
      ],
      Healthcheck: { Test: ["CMD", "node", "health"] },
      StopSignal: "SIGTERM",
      StopTimeout: 15,
    },
    NetworkSettings: {
      Networks: { [network]: { NetworkID: "net" } },
      Ports: binding(temporary ? "45000" : "3100"),
    },
    HostConfig: {
      ReadonlyRootfs: true,
      Init: true,
      CapDrop: ["ALL"],
      SecurityOpt: ["no-new-privileges:true"],
      IpcMode: "private",
      Memory: 536870912,
      NanoCpus: 1e9,
      PidsLimit: 128,
      LogConfig: { Type: "json-file", Config: logs },
      RestartPolicy: { Name: "unless-stopped" },
      NetworkMode: network,
      PortBindings: binding(temporary ? "" : "3100"),
    },
    Mounts: [] as { Source: string }[],
  };
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "xca-assets-"));
  roots.push(root);
  chmodSync(root, 0o755);
  const live = container(false);
  const candidate = container(true);
  const local = { Id: imageId, RepoDigests: [image], Config: structuredClone(live.Config) };
  const portal = {
    image,
    user: "65532:65532",
    read_only: true,
    init: true,
    cap_drop: ["ALL"],
    security_opt: ["no-new-privileges:true"],
    logging: { driver: "json-file", options: logs },
    environment: { ...environment },
    restart: "unless-stopped",
    stop_signal: "SIGTERM",
    stop_grace_period: "15s",
    mem_limit: "536870912",
    cpus: 1,
    pids_limit: 128,
    networks: { portal_net: null },
    ports: [{ host_ip: "127.0.0.1", published: "3100", target: 3000, protocol: "tcp" }],
  };
  const clients: Record<string, object> = { [id]: {} };
  const calls: string[][] = [];
  const urls: URL[] = [];
  const state = {
    active: id,
    css: "body{color:red}",
    publicRevision: revision,
    denied: 404,
    name: "chunk.Ab_cd-12.js",
    data: "new",
    external: false,
  };
  return { root, live, candidate, local, portal, state, calls, urls, clients };
}

function host() {
  const data = fixture();
  const { root, live, candidate, local, portal, state, calls, urls, clients } = data;
  function run(program: string, args: string[], options?: { env: Record<string, string> }) {
    expect(program).toBe("docker");
    calls.push(args);
    switch (args[0]) {
      case "ps":
        return state.active;
      case "container":
        return JSON.stringify([args[2] === id ? live : candidate]);
      case "image":
        return JSON.stringify([local]);
      case "network":
        return JSON.stringify([
          {
            Driver: "bridge",
            Labels: { ...project, "com.docker.compose.network": "portal_net" },
            Id: "net",
            Containers: clients,
          },
        ]);
      case "compose": {
        expect(options?.env).not.toHaveProperty("API_DATABASE_URL");
        if (args.includes("config"))
          return JSON.stringify({
            name: "test",
            services: { portal },
            networks: { portal_net: { name: network, external: state.external } },
          });
        if (args.includes("run")) {
          clients[tempId] = {};
          return tempId;
        }
        if (args.includes("up")) return "";
        break;
      }
      case "exec": {
        const [name, body] =
          args[1] === id ? ["old.12345678.css", "old"] : [state.name, state.data];
        return JSON.stringify({
          bytes: 1000,
          count: 2,
          files: [[name, createHash("sha256").update(body).digest("hex")]],
        });
      }
      case "cp": {
        const old = args[1].startsWith(id);
        writeFileSync(
          join(args[2], old ? "old.12345678.css" : "chunk.Ab_cd-12.js"),
          old ? "old" : state.data,
        );
        writeFileSync(join(args[2], "index.html"), "private");
        return "";
      }
      case "rm":
        delete clients[args[2]];
        return "";
    }
    throw new Error("Unexpected command");
  }
  function request(url: URL) {
    urls.push(url);
    const commit = url.origin === settings.PUBLIC_ORIGIN ? state.publicRevision : revision;
    if (url.pathname === "/about")
      return new Response(
        `<h1>关于我们</h1><link href="/_nuxt/site.12345678.css">https://github.com/XAUFE-CA/XCA-Portal/commit/${commit}`,
        { headers: { "x-robots-tag": "noindex" } },
      );
    if (url.pathname === "/robots.txt") return new Response("User-Agent: *\nDisallow: /\n");
    if (url.pathname.endsWith(".css"))
      return new Response(state.css, { headers: { "content-type": "text/css" } });
    return Response.json(
      { error: { code: "not_found" } },
      { status: state.denied, headers: { "cache-control": "no-store" } },
    );
  }
  const ctx = {
    files: new Map(),
    portalAssetsRoot: root,
    env: settings,
    record: { portal: { id, imageId } },
    release: { verifyImageName: () => digest },
    run,
    fetch: request,
  };
  return { ...data, ctx, dir: join(root, "test", "_nuxt") };
}

test("status reports unverified runtime state without probing or changing containers", async () => {
  const { ctx, state, live, urls } = host();
  live.State.Health.Status = "unhealthy";
  expect(portalExists(ctx)).toBe(true);
  expect(await inspectPortal(ctx, null, settings)).toMatchObject({
    id,
    imageId,
    image,
    health: "unhealthy",
    digest,
  });
  state.active = "";
  expect(await inspectPortal(ctx, null, settings)).toEqual({ status: "absent", digest: null });
  expect(urls).toEqual([]);
  state.active = `${id}\n${tempId}`;
  expect(() => portalExists(ctx)).toThrow("exactly one");
});

test("Docker reports a null container entrypoint when the image omits it", async () => {
  const { ctx, live } = host();
  Object.assign(live.Config, { Entrypoint: null });
  expect(await inspectPortal(ctx, artifact, settings)).toMatchObject({
    imageId,
    health: "healthy",
  });
});

test("public SSR is opt-in and stale build, CSS and disabled proxy regressions block acceptance", async () => {
  const { ctx, state, urls } = host();
  state.publicRevision = "stale";
  expect((await inspectPortal(ctx, artifact, settings)).imageId).toBe(imageId);
  expect(urls.every((url) => url.host === "127.0.0.1:3100")).toBe(true);
  await expect(inspectPortal(ctx, artifact, settings, { publicOrigin: true })).rejects.toThrow(
    "public",
  );
  state.denied = 200;
  await expect(inspectPortal(ctx, artifact, settings)).rejects.toThrow("loopback");
  state.denied = 404;
  state.css = "";
  await expect(inspectPortal(ctx, artifact, settings)).rejects.toThrow("loopback");
});

function driftCases<T extends { ctx: unknown; urls: URL[] }>(
  create: () => T,
  mutations: Record<string, (h: T) => void>,
) {
  for (const [name, mutate] of Object.entries(mutations))
    test(`portal rejects ${name} drift before requests`, async () => {
      const h = create();
      mutate(h);
      await expect(inspectPortal(h.ctx, artifact, settings)).rejects.toThrow("Portal");
      expect(h.urls).toEqual([]);
    });
}

driftCases(host, {
  health: ({ live }) => {
    live.State.Health.Status = "unhealthy";
  },
  digest: ({ local }) => {
    local.RepoDigests = [];
  },
  revision: ({ local }) => {
    local.Config.Labels["org.opencontainers.image.revision"] = "old";
  },
  version: ({ local }) => {
    local.Config.Labels["org.opencontainers.image.version"] = "old";
  },
  entrypoint: ({ live }) => {
    Object.assign(live.Config, { Entrypoint: ["/bin/sh"] });
  },
  port: ({ live }) => {
    live.NetworkSettings.Ports["3000/tcp"][0].HostIp = "0.0.0.0";
  },
  volume: ({ live }) => {
    live.Mounts.push({ Source: "media" });
  },
  database: ({ live }) => {
    live.Config.Env.push("DATABASE_URL=private");
  },
  limit: ({ live }) => {
    live.HostConfig.Memory = 0;
  },
  capability: ({ live }) => {
    live.HostConfig.CapDrop = [];
  },
  network: ({ clients }) => {
    clients.api = {};
  },
  compose: ({ portal }) => {
    portal.environment.XCA_DISABLE_BACKEND_PROXY = "0";
  },
  external: ({ state }) => {
    state.external = true;
  },
});

test("temporary candidate protects both generations without HTML or overwriting colliding bytes", async () => {
  const { ctx, dir, urls, calls, state } = host();
  await preparePortal(ctx, artifact, settings, imageId);
  expect(urls.every((url) => url.host === "127.0.0.1:45000")).toBe(true);
  expect(readdirSync(dir).sort()).toEqual([state.name, "old.12345678.css"]);
  state.data = "collision";
  await expect(preparePortal(ctx, artifact, settings, imageId)).rejects.toThrow("collision");
  expect(readFileSync(join(dir, state.name), "utf8")).toBe("new");
  expect(calls.filter((args) => args[0] === "rm")).toEqual([
    ["rm", "--force", tempId],
    ["rm", "--force", tempId],
  ]);
});

test("failed candidate probes remove only the candidate without extracting assets", async () => {
  const { ctx, calls, candidate } = host();
  candidate.State.Health.Status = "unhealthy";
  await expect(preparePortal(ctx, artifact, settings, imageId)).rejects.toThrow("healthy");
  expect(calls.at(-1)).toEqual(["rm", "--force", tempId]);
  expect(calls.some((args) => args[0] === "cp")).toBe(false);
});

test("reject asset path traversal and linked directories", async () => {
  const { ctx, state, dir } = host();
  state.name = "../escape.12345678.js";
  await expect(preparePortal(ctx, artifact, settings, imageId)).rejects.toThrow("Unsafe");
  expect(existsSync(join(dir, state.name))).toBe(false);
  rmSync(dir, { recursive: true });
  const other = join(ctx.portalAssetsRoot, "elsewhere");
  mkdirSync(other);
  symlinkSync(other, dir, "junction");
  await expect(preparePortal(ctx, artifact, settings, imageId)).rejects.toThrow("Unsafe");
  expect(readdirSync(other)).toEqual([]);
});

test("replacement is portal-only; adoption cleanup refuses another image", async () => {
  const { ctx, calls, live } = host();
  await startPortal(ctx, artifact, settings);
  const up = calls[calls.length - 1];
  expect(up.slice(up.indexOf("up"))).toEqual([
    "up",
    "--no-deps",
    "--no-build",
    "--pull",
    "never",
    "--detach",
    "--wait",
    "--wait-timeout",
    "75",
    "portal",
  ]);
  live.Config.Image = "other";
  await expect(removePortal(ctx, artifact, settings)).rejects.toThrow("unexpected");
  expect(calls.some((args) => args[0] === "rm")).toBe(false);
  live.Config.Image = image;
  await removePortal(ctx, artifact, settings);
  expect(calls.at(-1)).toEqual(["rm", "--force", id]);
});
