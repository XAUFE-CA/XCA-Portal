import { createHash } from "node:crypto";
import {
  chmodSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statfsSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual as equal } from "node:util";
import { unchanged } from "./runtime.mjs";

const file = fileURLToPath(new URL("../../compose.portal.yaml", import.meta.url));
const loopback = "127.0.0.1";
const user = "65532:65532";
const portKey = "3000/tcp";
const sha = /^sha256:[a-f0-9]{64}$/;
const asset = /^(?:[\w.-]+\.)?[\w-]{8}\.(js|css)$/;

function decode(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("Invalid portal inspection JSON");
  }
}

function portalId(ctx) {
  const id = ctx.run("docker", [
    "ps",
    "--all",
    "--quiet",
    "--no-trunc",
    "--filter",
    `label=com.docker.compose.project=${ctx.env.COMPOSE_PROJECT_NAME}`,
    "--filter",
    "label=com.docker.compose.service=portal",
  ]);
  if (id && !/^[a-f0-9]{64}$/.test(id)) throw new Error("Expected exactly one portal container");
  return id;
}

export function portalExists(ctx) {
  return Boolean(portalId(ctx));
}

function inspect(ctx, id) {
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error("Missing portal container ID");
  const [item] = decode(ctx.run("docker", ["container", "inspect", id]));
  const labels = item.Config.Labels;
  if (
    item.Id !== id ||
    labels?.["com.docker.compose.project"] !== ctx.env.COMPOSE_PROJECT_NAME ||
    labels["com.docker.compose.service"] !== "portal"
  )
    throw new Error("Portal container identity mismatch");
  return item;
}

// Use only the portal model, in the same project; Compose never sees API or migration settings.
// 只加载同一项目的门户模型，不把 API 或迁移配置交给 Compose。
function compose(ctx, settings, args) {
  unchanged(ctx);
  const project = settings.COMPOSE_PROJECT_NAME;
  if (project !== ctx.env.COMPOSE_PROJECT_NAME || !/^[a-z0-9][a-z0-9_-]*$/.test(project))
    throw new Error("Portal project mismatch");
  const env = { COMPOSE_DISABLE_ENV_FILE: "1" };
  for (const key of [
    "XCA_PORTAL_IMAGE",
    "PORTAL_HOST_PORT",
    "PORTAL_MEM_LIMIT",
    "PORTAL_CPUS",
    "NUXT_SITE_NOINDEX",
    "LOG_MAX_SIZE",
    "LOG_MAX_FILE",
  ])
    env[key] = settings[key] ?? "";
  return ctx.run("docker", ["compose", "--project-name", project, "--file", file, ...args], {
    env,
    timeout: 100000,
  });
}

function model(ctx, artifact, settings) {
  const config = decode(compose(ctx, settings, ["config", "--format", "json"]));
  const p = config.services.portal;
  const network = `${settings.COMPOSE_PROJECT_NAME}_portal_net`;
  const port = settings.PORTAL_HOST_PORT;
  const memory = /^(\d+)([mg])$/.exec(settings.PORTAL_MEM_LIMIT);
  const bytes = memory && Number(memory[1]) * 1024 ** (memory[2] === "g" ? 3 : 2);
  const environment = {
    NUXT_SITE_NOINDEX: settings.NUXT_SITE_NOINDEX,
    XCA_DISABLE_BACKEND_PROXY: "1",
  };
  const logs = {
    "max-size": settings.LOG_MAX_SIZE || "10m",
    "max-file": settings.LOG_MAX_FILE || "10",
  };
  if (
    !sha.test(artifact.digest) ||
    ctx.release.verifyImageName(ctx, artifact.image, "frontend") !== artifact.digest ||
    !/^[a-f0-9]{40}$/.test(artifact.revision) ||
    settings.XCA_PORTAL_IMAGE !== artifact.image ||
    config.name !== settings.COMPOSE_PROJECT_NAME ||
    p.image !== artifact.image ||
    !["false", "true"].includes(settings.NUXT_SITE_NOINDEX) ||
    !equal(p.environment, environment) ||
    !/^[1-9]\d{0,4}$/.test(port) ||
    Number(port) > 65535 ||
    port === settings.API_HOST_PORT ||
    p.ports?.length !== 1 ||
    p.ports[0].host_ip !== loopback ||
    p.ports[0].published !== port ||
    p.ports[0].target !== 3000 ||
    p.ports[0].protocol !== "tcp" ||
    !equal(Object.keys(p.networks), ["portal_net"]) ||
    config.networks.portal_net.name !== network ||
    config.networks.portal_net.external ||
    config.networks.portal_net.internal ||
    network === settings.POSTGRES_NETWORK ||
    p.user !== user ||
    !p.read_only ||
    !p.init ||
    p.privileged ||
    p.volumes ||
    p.cap_add ||
    !equal(p.cap_drop, ["ALL"]) ||
    !equal(p.security_opt, ["no-new-privileges:true"]) ||
    p.restart !== "unless-stopped" ||
    p.stop_signal !== "SIGTERM" ||
    p.stop_grace_period !== "15s" ||
    p.command ||
    p.entrypoint ||
    p.healthcheck ||
    p.devices ||
    p.pid ||
    p.ipc ||
    p.tmpfs ||
    p.build ||
    p.secrets ||
    p.configs ||
    p.depends_on ||
    p.volumes_from ||
    !(bytes > 0) ||
    Number(p.mem_limit) !== bytes ||
    Number(p.cpus) !== Number(settings.PORTAL_CPUS || 1) ||
    !(p.cpus > 0) ||
    p.pids_limit !== 128 ||
    !equal(p.logging, { driver: "json-file", options: logs })
  )
    throw new Error("Portal Compose image, environment, isolation or resource mismatch");
  return { network, port, bytes, logs, environment, nanoCpus: Math.round(p.cpus * 1e9) };
}

function image(ctx, artifact, expected) {
  const [local] = decode(ctx.run("docker", ["image", "inspect", artifact.image]));
  const config = local.Config;
  if (
    !sha.test(expected) ||
    local.Id !== expected ||
    !local.RepoDigests?.includes(artifact.image) ||
    config.Labels?.["org.opencontainers.image.revision"] !== artifact.revision ||
    config.Labels["org.opencontainers.image.source"] !== "https://github.com/XAUFE-CA/XCA-Portal" ||
    config.Labels["org.opencontainers.image.version"] !== artifact.release ||
    !config.Env.includes(`XCA_PORTAL_REVISION=${artifact.revision}`) ||
    !config.Healthcheck?.Test?.length ||
    config.Healthcheck.Test[0] === "NONE" ||
    !equal(config.Cmd, ["node", ".output/server/index.mjs"])
  )
    throw new Error("Portal local image or revision mismatch");
  return config;
}

function checkContainer(item, artifact, expected, base, temporary) {
  const { Config: c, HostConfig: h, NetworkSettings: n, State: state } = item;
  const port = n.Ports?.[portKey]?.[0]?.HostPort;
  const env = base.Env.filter(
    (pair) => !Object.hasOwn(expected.environment, pair.split("=", 1)[0]),
  );
  for (const [key, value] of Object.entries(expected.environment)) env.push(`${key}=${value}`);
  if (
    !state.Running ||
    state.Paused ||
    state.Restarting ||
    state.OOMKilled ||
    c.Image !== artifact.image ||
    c.Labels["org.opencontainers.image.revision"] !== artifact.revision ||
    c.Labels["org.opencontainers.image.version"] !== artifact.release ||
    c.Labels["com.docker.compose.oneoff"] !== (temporary ? "True" : "False") ||
    c.User !== user ||
    !equal(c.Cmd, base.Cmd) ||
    !equal(c.Entrypoint ?? null, base.Entrypoint ?? null) ||
    c.WorkingDir !== base.WorkingDir ||
    !equal(c.Healthcheck, base.Healthcheck) ||
    !equal(c.Env.toSorted(), env.sort()) ||
    c.StopSignal !== "SIGTERM" ||
    c.StopTimeout !== 15 ||
    !h.ReadonlyRootfs ||
    !h.Init ||
    h.Privileged ||
    h.CapAdd?.length ||
    !equal(h.CapDrop, ["ALL"]) ||
    !equal(h.SecurityOpt, ["no-new-privileges:true"]) ||
    h.Devices?.length ||
    h.DeviceRequests?.length ||
    h.PidMode ||
    h.IpcMode !== "private" ||
    h.UTSMode ||
    h.Binds?.length ||
    item.Mounts.length ||
    Object.keys(h.Tmpfs ?? {}).length ||
    h.Memory !== expected.bytes ||
    h.NanoCpus !== expected.nanoCpus ||
    h.PidsLimit !== 128 ||
    h.LogConfig.Type !== "json-file" ||
    !equal(h.LogConfig.Config, expected.logs) ||
    (!temporary && h.RestartPolicy.Name !== "unless-stopped") ||
    h.NetworkMode !== expected.network ||
    !equal(Object.keys(n.Networks), [expected.network]) ||
    !/^[1-9]\d{0,4}$/.test(port) ||
    Number(port) > 65535 ||
    (!temporary && port !== expected.port) ||
    !equal(n.Ports, { [portKey]: [{ HostIp: loopback, HostPort: port }] }) ||
    h.PublishAllPorts ||
    !equal(h.PortBindings, { [portKey]: [{ HostIp: loopback, HostPort: temporary ? "" : port }] })
  )
    throw new Error("Portal runtime image, isolation, environment, port or resource mismatch");
  return port;
}

export async function probePortal(request, origin, revision, noindex, local) {
  async function get(path, status = 200) {
    const url = new URL(path, origin);
    if (url.origin !== origin || url.pathname !== path) throw new Error("Unexpected portal path");
    const response = await request(url, {
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (response.status !== status) throw new Error("Unexpected portal status");
    return response;
  }
  try {
    const about = await get("/about");
    const html = await about.text();
    const css = /href="(\/_nuxt\/[\w.-]+\.css)"/.exec(html)?.[1];
    if (
      /\bnoindex\b/i.test(about.headers.get("x-robots-tag") ?? "") !== noindex ||
      !/<h1\b[^>]*>\s*关于我们/.test(html) ||
      !css ||
      !html.includes(`https://github.com/XAUFE-CA/XCA-Portal/commit/${revision}`)
    )
      throw new Error();
    const style = await get(css);
    if (
      !/^text\/css\b/.test(style.headers.get("content-type") ?? "") ||
      !/\{[^{}]+\}/.test(await style.text())
    )
      throw new Error();
    if (
      (await (await get("/robots.txt")).text()) !==
      `User-Agent: *\nDisallow:${noindex ? " /" : ""}\n`
    )
      throw new Error();
    if (local) {
      for (const path of [
        "/api/v1/auth/session",
        "/.well-known/openid-configuration",
        "/.well-known/oauth-authorization-server",
      ]) {
        const denied = await get(path, 404);
        if (
          denied.headers.get("cache-control") !== "no-store" ||
          !equal(await denied.json(), { error: { code: "not_found" } })
        )
          throw new Error();
      }
    }
  } catch {
    throw new Error(
      `Portal ${local ? "loopback" : "public"} SSR, revision, CSS or policy probe failed`,
    );
  }
}

async function verify(ctx, item, artifact, settings, expected, publicOrigin, temporary = false) {
  const base = image(ctx, artifact, item.Image);
  const [network] = decode(ctx.run("docker", ["network", "inspect", expected.network]));
  if (
    network.Driver !== "bridge" ||
    network.Internal ||
    network.Labels?.["com.docker.compose.project"] !== settings.COMPOSE_PROJECT_NAME ||
    network.Labels?.["com.docker.compose.network"] !== "portal_net" ||
    network.Id !== item.NetworkSettings.Networks[expected.network]?.NetworkID ||
    !network.Containers?.[item.Id] ||
    Object.keys(network.Containers).some(
      (id) => id !== item.Id && (!temporary || id !== ctx.record.portal?.id),
    )
  )
    throw new Error("Portal network isolation mismatch");
  const port = checkContainer(item, artifact, expected, base, temporary);
  if (item.State.Health?.Status !== "healthy") throw new Error("Portal is not healthy");
  const noindex = settings.NUXT_SITE_NOINDEX === "true";
  await probePortal(ctx.fetch, `http://${loopback}:${port}`, artifact.revision, noindex, true);
  if (publicOrigin)
    await probePortal(ctx.fetch, settings.PUBLIC_ORIGIN, artifact.revision, noindex, false);
  const final = inspect(ctx, temporary ? item.Id : portalId(ctx));
  if (
    final.Id !== item.Id ||
    final.Image !== item.Image ||
    final.State.StartedAt !== item.State.StartedAt ||
    final.State.Health?.Status !== "healthy" ||
    checkContainer(final, artifact, expected, base, temporary) !== port
  )
    throw new Error("Portal changed during verification");
}

export async function inspectPortal(ctx, artifact, settings, { publicOrigin = false } = {}) {
  const id = portalId(ctx);
  if (!id && !artifact) return { status: "absent", digest: null };
  const item = inspect(ctx, id);
  const image = item.Config.Image;
  if (artifact)
    await verify(ctx, item, artifact, settings, model(ctx, artifact, settings), publicOrigin);
  return {
    id,
    imageId: item.Image,
    image,
    digest: image.split("@")[1] ?? null,
    status: item.State.Status,
    health: item.State.Health?.Status ?? "unknown",
  };
}

function safePath(path, directory) {
  const info = lstatSync(path);
  if (
    (directory ? !info.isDirectory() : !info.isFile() || info.nlink !== 1) ||
    (process.platform !== "win32" &&
      (info.uid !== process.getuid() || (info.mode & 0o7777) !== (directory ? 0o755 : 0o644)))
  )
    throw new Error("Unsafe portal asset permissions or link");
}

function assetDirectory(ctx) {
  let root =
    ctx.portalAssetsRoot ??
    (process.platform === "win32"
      ? `${process.env.SystemDrive}\\var\\lib\\xca-portal-assets`
      : "/var/lib/xca-portal-assets");
  safePath(root, true);
  if (realpathSync(root) !== root) throw new Error("Unsafe portal asset root");
  for (const name of [ctx.env.COMPOSE_PROJECT_NAME, "_nuxt"]) {
    root = join(root, name);
    if (!lstatSync(root, { throwIfNoEntry: false })) {
      mkdirSync(root, { mode: 0o755 });
      chmodSync(root, 0o755);
    }
    safePath(root, true);
  }
  return root;
}

// Read only immutable, top-level chunks. Check space before copying the directory into private staging.
// 只发布顶层哈希资源，复制到私有暂存目录前先核对空间。
const source = "/app/.output/public/_nuxt";
const inventory = `
const fs = require('node:fs'), crypto = require('node:crypto');
if (fs.realpathSync('${source}') !== '${source}') process.exit(1);
process.chdir('${source}');
const result = {bytes:0, count:0, files:[]};
for (const name of fs.readdirSync('.', {recursive:true})) {
  const stat = fs.lstatSync(name);
  if (!stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1)) process.exit(1);
  result.bytes += stat.size; result.count++;
  if (${asset}.test(name)) result.files.push([name,crypto.createHash('sha256').update(fs.readFileSync(name)).digest('hex')]);
}
console.log(JSON.stringify(result));`;

function retain(ctx, id, root) {
  const { bytes, count, files } = decode(ctx.run("docker", ["exec", id, "node", "-e", inventory]));
  const stat = statfsSync(root);
  if (
    !files.length ||
    !Number.isSafeInteger(bytes) ||
    !Number.isSafeInteger(count) ||
    stat.bavail * stat.bsize < bytes + (count + 2) * stat.bsize ||
    (stat.files && stat.ffree < count + 2)
  )
    throw new Error("Missing portal assets or insufficient space/inodes");
  const temp = mkdtempSync(join(root, ".stage-"));
  try {
    ctx.run("docker", ["cp", `${id}:${source}/.`, temp]);
    for (const [name, digest] of files) {
      if (typeof name !== "string" || !asset.test(name))
        throw new Error("Unsafe portal asset name");
      const target = join(root, name);
      const exists = lstatSync(target, { throwIfNoEntry: false });
      const path = exists ? target : join(temp, name);
      if (exists) safePath(target, false);
      const info = lstatSync(path);
      if (
        !info.isFile() ||
        info.nlink !== 1 ||
        createHash("sha256").update(readFileSync(path)).digest("hex") !== digest
      )
        throw new Error("Portal asset collision or invalid file");
      if (!exists) {
        chmodSync(path, 0o644);
        linkSync(path, target);
      }
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

export async function preparePortal(ctx, artifact, settings, imageId) {
  const expected = model(ctx, artifact, settings);
  image(ctx, artifact, imageId);
  const root = assetDirectory(ctx);
  const previous = portalId(ctx);
  const id = compose(ctx, settings, [
    "run",
    "--detach",
    "--no-deps",
    "--pull",
    "never",
    "--publish",
    "127.0.0.1::3000",
    "portal",
  ]);
  if (!/^[a-f0-9]{64}$/.test(id) || id === previous) throw new Error("Invalid temporary portal ID");
  let item = inspect(ctx, id);
  if (item.Config.Labels["com.docker.compose.oneoff"] !== "True")
    throw new Error("Expected temporary portal");
  try {
    for (let i = 0; i < 75 && item.State.Running && item.State.Health?.Status === "starting"; i++) {
      await ctx.pause(1000);
      item = inspect(ctx, id);
    }
    if (item.Image !== imageId) throw new Error("Temporary portal image mismatch");
    await verify(ctx, item, artifact, settings, expected, false, true);
    if (previous) {
      const old = inspect(ctx, previous);
      if (
        old.Id !== ctx.record.portal.id ||
        old.Image !== ctx.record.portal.imageId ||
        old.Config.Image !== ctx.env.XCA_PORTAL_IMAGE ||
        !old.HostConfig.ReadonlyRootfs ||
        old.Mounts.length
      )
        throw new Error("Previous portal changed");
      retain(ctx, previous, root);
    }
    retain(ctx, id, root);
  } finally {
    ctx.run("docker", ["rm", "--force", id]);
  }
}

export async function startPortal(ctx, artifact, settings) {
  model(ctx, artifact, settings);
  compose(ctx, settings, [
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
}

export async function removePortal(ctx, artifact, settings) {
  const id = portalId(ctx);
  if (!id) return;
  const item = inspect(ctx, id);
  if (settings.XCA_PORTAL_IMAGE !== artifact.image || item.Config.Image !== artifact.image)
    throw new Error("Refusing to remove unexpected portal");
  image(ctx, artifact, item.Image);
  ctx.run("docker", ["rm", "--force", id]);
}
