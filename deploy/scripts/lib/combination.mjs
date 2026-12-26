import { once } from "node:events";
import { createServer } from "node:net";
import { helper, limits } from "./media.mjs";
import { live, unchanged, verifyRuntime } from "./runtime.mjs";
import { isProductionTarget } from "./validate.mjs";

const keys = [
  "XCA_PORTAL_IMAGE",
  "XCA_PORTAL_RELEASE",
  "XCA_MANIFEST_DIGEST",
  "PORTAL_HOST_PORT",
  "PORTAL_CPUS",
  "PORTAL_MEM_LIMIT",
  "NUXT_SITE_NOINDEX",
];
const tag = /^portal-[a-f0-9]{40}$/;
const digest = /^sha256:[a-f0-9]{64}$/;

export function combinationOptions(ctx) {
  const { options, env, command } = ctx;
  const adopt = options.adoptPortal;
  const installed = keys.some((key) => Object.hasOwn(env, key));
  if (installed && adopt) throw new Error("Portal already configured; cannot adopt again");
  if (options.portalPort && !adopt) throw new Error("--portal-port requires --adopt-portal");
  if (!installed && !adopt) {
    if (options.manifestDigest || tag.test(options.release))
      throw new Error("First portal release requires --adopt-portal");
    return;
  }
  if (options.digest || options.image || (options.release && !tag.test(options.release)))
    throw new Error("Portal deployments require a complete --release portal-<commit>");
  if (options.manifestDigest && (!digest.test(options.manifestDigest) || !options.release))
    throw new Error("Pin both --release and --manifest-digest");
  if (["plan", "update", "rollback"].includes(command)) {
    if (!ctx.ui.interactive && !options.manifestDigest)
      throw new Error("Automation must pin --manifest-digest");
    if (command === "rollback" && !options.release) throw new Error("Select a rollback release");
  }
  if (["up", "migrate"].includes(command)) throw new Error("Use update for a managed portal");
  ctx.portalSettings = settingsFor(ctx, installed);
}

function settingsFor(ctx, installed) {
  const { env, options } = ctx;
  const production = isProductionTarget(env);
  const settings = options.adoptPortal
    ? {
        ...env,
        PORTAL_HOST_PORT: options.portalPort ?? (production ? "3100" : "3101"),
        PORTAL_CPUS: "1",
        PORTAL_MEM_LIMIT: "512m",
        NUXT_SITE_NOINDEX: String(!production),
      }
    : env;
  if (installed) {
    const original = ctx.files.get(options.envFile);
    for (const key of keys) {
      if (original.match(new RegExp(`^[ \\t]*${key}[ \\t]*=`, "gm"))?.length !== 1 || !env[key])
        throw new Error(`Missing or duplicate managed setting: ${key}`);
    }
    if (!tag.test(env.XCA_PORTAL_RELEASE) || !digest.test(env.XCA_MANIFEST_DIGEST))
      throw new Error("Invalid portal release pin");
  }
  const port = Number(settings.PORTAL_HOST_PORT);
  if (
    !/^[1-9]\d{0,4}$/.test(settings.PORTAL_HOST_PORT) ||
    port > 65535 ||
    port === Number(env.API_HOST_PORT) ||
    !/^[1-9]\d{0,5}[mg]$/.test(settings.PORTAL_MEM_LIMIT) ||
    !/^\d+(?:\.\d{1,3})?$/.test(settings.PORTAL_CPUS) ||
    !(Number(settings.PORTAL_CPUS) > 0) ||
    settings.NUXT_SITE_NOINDEX !== String(!production)
  )
    throw new Error("Invalid portal limits, port or indexing policy");
  return settings;
}

export async function portalPreflight(ctx) {
  const { record, env, portal, options, command } = ctx;
  if (command === "history" || command === "restore") return;
  const registered = ctx.journal.history.some((entry) => entry.activePortalDigest);
  if (!env.XCA_PORTAL_IMAGE) {
    if (registered) throw new Error("Registered portal configuration is missing");
    if (await portal.portalExists(ctx))
      throw new Error("Unexpected portal container without configuration");
    if (options.adoptPortal && record.previousSchema !== ctx.db.MAX_SCHEMA)
      throw new Error(`Adoption requires an existing clean v${ctx.db.MAX_SCHEMA} API`);
    return;
  }
  if (command === "status") {
    record.portal = await portal.inspectPortal(ctx, null, env);
    record.manifestDigest = env.XCA_MANIFEST_DIGEST;
    record.portalRelease = env.XCA_PORTAL_RELEASE;
    ctx.ui.log(`Portal  ${record.portal.status}  ${record.portal.digest ?? "—"}`);
  }
}

async function resolve(ctx, label, request) {
  try {
    const manifest = await ctx.release.resolveManifest(ctx, request);
    const pair = await ctx.release.verifyCombination(ctx, manifest, label);
    if (manifest.schema !== pair.backend.migrations.length)
      throw new Error("Manifest disagrees with the verified backend schema");
    return { ...pair, manifest };
  } catch (error) {
    throw new Error(`${label} combination: ${error.message}`);
  }
}

function candidate(ctx, pair) {
  const { options, portalSettings, record } = ctx;
  const settings = {
    ...portalSettings,
    XCA_PORTAL_IMAGE: pair.frontend.image,
    XCA_BACKEND_IMAGE: record.apiChanged ? pair.backend.image : ctx.env.XCA_BACKEND_IMAGE,
    XCA_PORTAL_RELEASE: pair.manifest.release,
    XCA_MANIFEST_DIGEST: pair.manifest.manifestDigest,
  };
  let text = ctx.files.get(options.envFile);
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  for (const key of [...keys, "XCA_BACKEND_IMAGE"]) {
    const pattern = new RegExp(`^[ \\t]*${key}[ \\t]*=[^\\r\\n]*`, "m");
    const line = `${key}=${settings[key]}`;
    text = pattern.test(text)
      ? text.replace(pattern, line)
      : `${text}${text.endsWith("\n") ? "" : nl}${line}${nl}`;
  }
  ctx.portalSettings = settings;
  ctx.pairConfig = text;
}

export async function resolvePair(ctx) {
  const { env, options, command, record } = ctx;
  const selecting = ["plan", "update", "rollback"].includes(command);
  if (!options.adoptPortal) {
    ctx.previousPair = await resolve(ctx, "current", {
      release: env.XCA_PORTAL_RELEASE,
      manifestDigest: env.XCA_MANIFEST_DIGEST,
    });
    const { backend, frontend } = ctx.previousPair;
    if (backend.digest !== record.previousDigest || frontend.image !== env.XCA_PORTAL_IMAGE)
      throw new Error("Current combination does not match the managed images");
    record.previousPortalDigest = frontend.digest;
    record.previousManifestDigest = env.XCA_MANIFEST_DIGEST;
    record.previousPortalRelease = env.XCA_PORTAL_RELEASE;
    record.portal = await ctx.portal.inspectPortal(ctx, frontend, env, {
      publicOrigin: command !== "recover" && command !== "uploads",
    });
  }
  const pair = selecting ? await resolve(ctx, "target", options) : ctx.previousPair;
  ctx.pair = pair;
  const { backend, frontend, manifest } = pair;
  record.apiChanged = backend.digest !== record.previousDigest;
  record.portalChanged = frontend.digest !== record.previousPortalDigest;
  if (options.adoptPortal && record.apiChanged)
    throw new Error("Adoption must not replace the running API");
  if (
    ctx.previousPair &&
    manifest.release === env.XCA_PORTAL_RELEASE &&
    manifest.manifestDigest !== env.XCA_MANIFEST_DIGEST
  )
    throw new Error("Refusing a replaced release manifest");
  record.adoption = !!options.adoptPortal;
  record.portalRelease = manifest.release;
  record.manifestDigest = manifest.manifestDigest;
  record.targetPortalDigest = frontend.digest;
  record.portalRevision = frontend.revision;
  record.portalPort = ctx.portalSettings.PORTAL_HOST_PORT;
  record.origin = env.PUBLIC_ORIGIN;
  ctx.ui.log(`组合  ${manifest.release}  ${manifest.manifestDigest}`);
  ctx.ui.log(`API  ${backend.image}  Portal  ${frontend.image}  127.0.0.1:${record.portalPort}`);
  if (
    selecting &&
    (record.apiChanged ||
      record.portalChanged ||
      record.previousManifestDigest !== record.manifestDigest)
  )
    candidate(ctx, pair);
  return backend;
}

// Probe the Docker writable layer separately from the API's private media filesystem.
// 容器可写层与 API 私有卷可能位于不同文件系统，分别检查剩余量。
function checkCapacity(ctx) {
  const { record, env } = ctx;
  const reserve = Number(env.MEDIA_MIN_FREE_MIB || limits.MEDIA_MIN_FREE_MIB) * 1048576;
  const inodeReserve = Number(env.MEDIA_MIN_FREE_INODES || limits.MEDIA_MIN_FREE_INODES);
  const [blocks, size, inodes] = ctx
    .run("docker", [...helper(ctx, "list"), "stat -f -c '%a %S %d' /"])
    .split(" ")
    .map(Number);
  const bytes = blocks * size;
  const required = ctx.minBytes * (Number(record.apiChanged) + Number(record.portalChanged));
  if (
    !(
      bytes >= required &&
      inodes > 1024 &&
      record.media.available >= reserve + required &&
      record.media.inodes > inodeReserve + 1024
    )
  )
    throw new Error("Insufficient Docker or media space for candidate images");
  record.imageSpace = { bytes, inodes, required };
  ctx.ui.log(`镜像空间  可用 ${bytes} 字节，${inodes} 个 inode，变更预留 ${required} 字节`);
}

export async function preparePair(ctx) {
  const { portal, pair, record, portalSettings } = ctx;
  if (record.portalChanged || record.apiChanged) checkCapacity(ctx);
  if (!record.portalChanged || ctx.preview) return;
  if (record.adoption) {
    const probe = createServer();
    probe.listen(Number(record.portalPort), "127.0.0.1");
    await once(probe, "listening");
    const closed = once(probe, "close");
    probe.close();
    await closed;
  }
  const imageId = await ctx.release.pullRelease(ctx, pair.frontend);
  await portal.preparePortal(ctx, pair.frontend, portalSettings, imageId);
  ctx.portalImageId = imageId;
}

export async function confirmPrevious(ctx) {
  unchanged(ctx);
  if (ctx.previousPair) {
    const current = await ctx.portal.inspectPortal(ctx, ctx.previousPair.frontend, ctx.env);
    if (current.id !== ctx.record.portal.id) throw new Error("Portal changed after preflight");
  } else if (ctx.options.adoptPortal && (await ctx.portal.portalExists(ctx))) {
    throw new Error("Portal appeared during adoption");
  }
}

export async function verifyPair(ctx) {
  if (!ctx.pair) return;
  const { record, pair, portalSettings } = ctx;
  const active = await ctx.portal.inspectPortal(ctx, pair.frontend, portalSettings, {
    publicOrigin: !record.adoption && ctx.command !== "uploads",
  });
  if (record.portalChanged ? active.imageId !== ctx.portalImageId : active.id !== record.portal.id)
    throw new Error("Unexpected portal replacement");
  if (
    ctx.portalOnly &&
    live(ctx, ctx.previousModel, record.container.imageId).id !== record.container.id
  )
    throw new Error("API changed during portal deployment");
  record.activePortal = active;
}

export async function restorePortal(ctx) {
  if (!ctx.pair) return;
  const { portal, previousPair, record } = ctx;
  if (ctx.portalSwitching) {
    if (previousPair) await portal.startPortal(ctx, previousPair.frontend, ctx.env);
    else if (await portal.portalExists(ctx))
      await portal.removePortal(ctx, ctx.pair.frontend, ctx.portalSettings);
  }
  if (previousPair) {
    await portal.inspectPortal(ctx, previousPair.frontend, ctx.env, {
      publicOrigin: ctx.command !== "uploads",
    });
    record.activePortalDigest = previousPair.frontend.digest;
  } else if (await portal.portalExists(ctx)) throw new Error("Failed to undo portal adoption");
  if (ctx.portalOnly) {
    await verifyRuntime(ctx, ctx.previousModel, record.container.imageId, record.previousSchema);
  }
}
