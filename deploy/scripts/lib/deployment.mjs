import { setTimeout as pause } from "node:timers/promises";
import { confirmPrevious, portalPreflight, restorePortal, verifyPair } from "./combination.mjs";
import * as database from "./database.mjs";
import { acquire, newRecord, rotate, saveRecord } from "./journal.mjs";
import { checkMedia, createMedia } from "./media.mjs";
import { archiveMedia } from "./media-archive.mjs";
import { confirmPlan, inspectHistory, loadSettings, preflight, resolveArtifacts } from "./plan.mjs";
import * as portalRuntime from "./portal-runtime.mjs";
import { restoreDatabase } from "./postgres.mjs";
import * as releases from "./release.mjs";
import {
  assertSchema,
  commitImage,
  compose,
  live,
  migrate,
  snapshot,
  startApi,
  unchanged,
  verifyLocalImage,
  verifyRuntime,
} from "./runtime.mjs";
import { commandRunner, diagnostic, terminal } from "./terminal.mjs";

const advice = {
  preflight: "核对锁、历史、配置权限、Docker 上下文、数据库状态和工具。不要强行改号或接管锁。",
  artifact: "核对发布摘要、签名、来源证明、迁移链、仓库权限和网络；不要跳过验签。",
  plan: "核对目标、维护窗口和独立迁移审批，取消时未执行生产变更。",
  backup: "检查归档、磁盘和权限。未执行迁移；如已停服，保持停写并人工核对原版本。",
  migration: "保持停写，核对 schema_migrations、迁移输出与备份。禁止强制改号、自动重试或恢复覆盖。",
  rollout: "检查 API 启动状态和镜像摘要，保持停写直至核验通过。",
  verification: "核对数据库、容器、回环探针、门户代理与访问控制。不得开放内部探针。",
  closeout: "核对实际容器、配置文件、备份和部署记录，未确认一致前不要重试。",
};

function persist(ctx) {
  if (ctx.recording) saveRecord(ctx.root, ctx.record);
}

async function stage(ctx, name, action) {
  const item = ctx.record.stages.find((entry) => entry.name === name);
  const start = performance.now();
  ctx.stage = name;
  item.status = "RUNNING";
  item.startedAt = new Date().toISOString();
  ctx.ui.progress(item);
  persist(ctx);
  try {
    await action(ctx);
    item.status = "PASS";
  } catch (error) {
    item.status = "FAILED";
    throw error;
  } finally {
    item.durationMs = Math.round(performance.now() - start);
    ctx.ui.progress(item);
    persist(ctx);
  }
}

async function prepare(ctx) {
  loadSettings(ctx);
  ctx.composeArgs = ctx.composeBaseArgs(ctx.envFiles);
  if (!ctx.preview) ctx.unlock = acquire(ctx.root, ctx.record.id);
  inspectHistory(ctx);
  ctx.recording = !ctx.preview && ctx.command !== "recover";
  persist(ctx);
  await preflight(ctx);
  await portalPreflight(ctx);
}

function beforeBackup(ctx) {
  const { record, target } = ctx;
  if (ctx.command === "up" || ctx.command === "migrate") return;
  if (ctx.command === "backup") {
    if (record.previousSchema < 21) return;
    if (record.container.status === "running") {
      if (live(ctx, ctx.previousModel, record.container.imageId).id !== record.container.id)
        throw new Error("API changed after preflight");
      record.requiresRecovery = true;
      persist(ctx);
      ctx.run("docker", ["stop", record.container.id]);
    }
    ctx.db.checkMigration(ctx, record.previousSchema, true);
    return;
  }
  const current = live(ctx, ctx.previousModel, record.container.imageId);
  if (current.id !== record.container.id) throw new Error("API changed after preflight");
  snapshot(ctx);
  compose(ctx, target.image, [
    "run",
    "--rm",
    "--no-deps",
    "--pull",
    "never",
    "-T",
    "tls-probe",
    "--require-tls13",
    "--require-pqc-kex",
  ]);
  if (record.plan.maintenance) {
    record.requiresRecovery = true;
    persist(ctx);
    compose(ctx, record.container.image, ["stop", "api"]);
    ctx.db.checkMigration(ctx, record.previousSchema, true, record.targetSchema);
  }
}

function stopped(ctx) {
  const id = ctx.record.container.id;
  if (
    id &&
    ctx.record.previousSchema >= 21 &&
    ctx.run("docker", ["inspect", "--type", "container", "--format", "{{.State.Running}}", id]) !==
      "false"
  )
    throw new Error("API still running during media backup");
}

async function archive(ctx) {
  const { record } = ctx;
  beforeBackup(ctx);
  unchanged(ctx);
  assertSchema(ctx, record.previousSchema);
  const path = record.backupPath ?? record.plan?.backupPath;
  if (path) {
    stopped(ctx);
    record.backup = await ctx.db.backup(ctx, path);
    persist(ctx);
    if (record.previousSchema >= 21) {
      archiveMedia(ctx, record.backup, record.container.id);
      stopped(ctx);
    }
  }
  if (record.previousSchema < 21 && record.targetSchema >= 21) {
    createMedia(ctx);
    checkMedia(ctx, { empty: true, write: true });
    persist(ctx);
  }
  assertSchema(ctx, record.previousSchema);
}

async function rollout(ctx) {
  assertSchema(ctx, ctx.record.targetSchema);
  ctx.record.requiresRecovery = true;
  persist(ctx);
  ctx.switching = true;
  if (!ctx.portalOnly) startApi(ctx, ctx.target.image);
  if (ctx.record.portalChanged) {
    if (!ctx.portalOnly)
      await verifyRuntime(ctx, ctx.targetModel, ctx.imageId, ctx.record.targetSchema);
    await confirmPrevious(ctx);
    ctx.portalSwitching = true;
    ctx.record.portalSwitching = true;
    persist(ctx);
    await ctx.portal.startPortal(ctx, ctx.pair.frontend, ctx.portalSettings);
  }
}

async function verify(ctx) {
  const { record } = ctx;
  const active = await verifyRuntime(
    ctx,
    ctx.portalOnly ? ctx.previousModel : ctx.targetModel,
    ctx.portalOnly ? record.container.imageId : ctx.imageId,
    record.targetSchema,
  );
  await verifyPair(ctx);
  commitImage(ctx);
  ctx.switching = false;
  record.activeDigest = active.digest;
  if (ctx.pair) record.activePortalDigest = ctx.pair.frontend.digest;
  record.requiresRecovery = false;
  if (ctx.command === "rollback") record.rollbackStatus = "PASS";
}

async function rollbackFailure(ctx) {
  const { record } = ctx;
  if (!ctx.switching) return;
  if (record.plan.pending.length || record.container.health !== "healthy") {
    record.rollbackStatus = "BLOCKED";
    return;
  }
  try {
    unchanged(ctx);
    assertSchema(ctx, record.previousSchema);
    ctx.db.checkMigration(ctx, record.previousSchema, false);
    ctx.overrides = undefined;
    const old = record.container;
    verifyLocalImage(ctx, old.image, old.imageId);
    record.rollbackStatus = "RUNNING";
    persist(ctx);
    if (!ctx.portalOnly) {
      startApi(ctx, old.image);
      await verifyRuntime(ctx, ctx.previousModel, old.imageId, record.previousSchema);
    }
    await restorePortal(ctx);
    record.activeDigest = old.digest;
    record.rollbackStatus = "PASS";
    record.requiresRecovery = false;
    record.advice = "已核验并恢复原镜像，数据库未回退。检查本次失败后再安排更新。";
  } catch (error) {
    record.rollbackStatus = record.rollbackStatus === "RUNNING" ? "FAILED" : "BLOCKED";
    record.rollbackError = diagnostic(error, ctx.env);
  }
}

async function reconcile(ctx) {
  const { interrupted, record, options, ui } = ctx;
  ui.log(`人工核验  ${interrupted.id}  当前版本 ${record.previousDigest}`);
  if (ctx.preview) return;
  if (
    !options.yes &&
    (!ui.interactive || (await ui.ask("确认人工恢复已验收？[y/N] ")).toLowerCase() !== "y")
  )
    throw new Error("Recovery not confirmed");
  unchanged(ctx);
  await verifyRuntime(ctx, ctx.previousModel, record.container.imageId, record.previousSchema);
  await confirmPrevious(ctx);
  if (ctx.pair) record.activePortalDigest = ctx.pair.frontend.digest;
  if (interrupted.status === "RUNNING") {
    const running = interrupted.stages.find((item) => item.status === "RUNNING");
    if (running) {
      running.status = "FAILED";
      interrupted.failedStage = running.name;
    }
    for (const item of interrupted.stages) {
      if (item.status === "PENDING") item.status = "SKIPPED";
    }
    interrupted.error = "Interrupted; exact termination time unknown";
    interrupted.exitCode = 3;
  }
  interrupted.status = "FAILED";
  interrupted.requiresRecovery = false;
  interrupted.recovery = {
    id: record.id,
    operator: record.operator,
    verifiedAt: new Date().toISOString(),
    digest: record.previousDigest,
    portalDigest: record.activePortalDigest,
    manifestDigest: record.manifestDigest,
    schema: record.previousSchema,
  };
  saveRecord(ctx.root, interrupted);
  ctx.recording = true;
  record.recovered = interrupted.id;
}

async function execute(ctx) {
  const { command, record } = ctx;
  await stage(ctx, "preflight", prepare);
  if (command === "history" || command === "status") return;
  if (command === "restore") {
    await stage(ctx, "verification", () => {
      unchanged(ctx);
      record.restored = restoreDatabase(ctx.envFiles, ctx.options);
      record.volumeId = record.restored.volumeId;
      record.targetSchema = record.restored.version;
    });
    return;
  }
  if (command === "up" || command === "migrate") {
    if (ctx.preview) return;
    await stage(ctx, "backup", archive);
    await stage(ctx, "migration", migrate);
    if (command === "up") {
      await stage(ctx, "rollout", () => startApi(ctx, ctx.target.image));
      await stage(ctx, "verification", () => {
        const current = live(ctx, ctx.options.requireDigest ? ctx.targetModel : null);
        if (current.health !== "healthy")
          throw new Error("API not healthy after initial deployment");
        checkMedia(ctx, { apiId: current.id, write: true });
      });
    }
    return;
  }
  if (command === "backup") {
    if (!ctx.preview) {
      await stage(ctx, "backup", archive);
      if (record.requiresRecovery)
        await stage(ctx, "verification", async () => {
          ctx.run("docker", ["start", record.container.id]);
          for (let n = 0; n < 75; n++) {
            const current = live(ctx, ctx.previousModel, record.container.imageId);
            if (current.id !== record.container.id) throw new Error("API changed during backup");
            if (current.health !== "starting") break;
            await ctx.pause(1000);
          }
          await verifyRuntime(
            ctx,
            ctx.previousModel,
            record.container.imageId,
            record.previousSchema,
          );
          record.requiresRecovery = false;
        });
    }
    return;
  }
  await executeRelease(ctx);
}

async function executeRelease(ctx) {
  const { command, record } = ctx;
  await stage(ctx, "artifact", resolveArtifacts);
  if (command === "check") return;
  if (command === "recover") return stage(ctx, "verification", reconcile);
  await stage(ctx, "plan", confirmPlan);
  if (record.previousDigest === record.targetDigest && !ctx.candidate && !ctx.pairConfig) {
    if (ctx.pair) record.activePortalDigest = ctx.pair.frontend.digest;
    record.status = "SKIPPED";
    record.activeDigest = record.previousDigest;
    return;
  }
  if (ctx.preview) return;
  if (ctx.pair) await confirmPrevious(ctx);
  if (command === "uploads" || ctx.portalOnly) {
    if (live(ctx, ctx.previousModel, record.container.imageId).id !== record.container.id)
      throw new Error("API changed after preflight");
    snapshot(ctx);
    if (!ctx.portalOnly) checkMedia(ctx, { apiId: record.container.id, write: true });
  } else await stage(ctx, "backup", archive);
  if (command === "update" && !ctx.portalOnly) {
    record.requiresRecovery = true;
    await stage(ctx, "migration", migrate);
  }
  await stage(ctx, "rollout", rollout);
  await stage(ctx, "verification", verify);
}

async function fail(ctx, error) {
  const { record } = ctx;
  record.status = "FAILED";
  record.failedStage = ctx.stage;
  record.error = diagnostic(error, ctx.env);
  record.advice = advice[ctx.stage];
  if (ctx.command === "rollback") record.rollbackStatus = "FAILED";
  await rollbackFailure(ctx);
  record.exitCode = record.requiresRecovery ? 3 : 1;
  if (record.requiresRecovery) record.advice += " 保持人工维护，查阅 status、history 和恢复手册。";
}

function finish(ctx, start) {
  const { record } = ctx;
  const skipped = [];
  for (const item of record.stages) {
    if (item.status !== "PENDING") continue;
    item.status = "SKIPPED";
    skipped.push(item.name);
  }
  if (skipped.length && ["update", "plan", "rollback"].includes(ctx.command)) {
    ctx.ui.progress({ name: skipped.join(", "), status: "SKIPPED" });
  }
  if (record.status === "RUNNING") record.status = "PASS";
  record.durationMs = Math.round(performance.now() - start);
  record.finishedAt = new Date().toISOString();
  persist(ctx);
}

export async function runDeployment(command, { envFiles, options }, composeBaseArgs, io = {}) {
  const start = performance.now();
  const record = newRecord(command, "—");
  const env = {};
  const ctx = {
    command,
    envFiles,
    env,
    files: new Map(),
    options: { ...options },
    record,
    composeBaseArgs,
    preview: Boolean(options.dryRun || ["check", "plan", "history", "status"].includes(command)),
    ui: terminal(options, io),
    run: io.run ?? commandRunner(env),
    fetch: io.fetch ?? fetch,
    pause: io.pause ?? pause,
    release: { ...releases, ...io.release },
    portal: io.portal ?? portalRuntime,
    db: io.db ?? database,
    runArchive: io.runArchive,
  };
  record.readOnly = ctx.preview;
  record.stages = Object.keys(advice).map((name) => ({ name, status: "PENDING" }));
  try {
    try {
      await execute(ctx);
      await stage(ctx, "closeout", rotate);
    } catch (error) {
      await fail(ctx, error);
    }
    finish(ctx, start);
    return record;
  } finally {
    ctx.unlock?.();
  }
}
