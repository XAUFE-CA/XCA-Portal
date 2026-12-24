import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { combinationOptions, preparePair, resolvePair } from "./combination.mjs";
import { parseEnvFile, validateEnv } from "./env.mjs";
import { backupPath, checkSpace, inspectJournal, journalPath, privatePath } from "./journal.mjs";
import { checkMedia, requireFresh } from "./media.mjs";
import { live, model, verifyRuntime } from "./runtime.mjs";
import { diagnostic, showPlan } from "./terminal.mjs";
import { parseImageReference } from "./validate.mjs";

const targetCommands = ["update", "plan", "rollback"];
const common = [
  "envFile",
  "migrateEnvFile",
  "dryRun",
  "yes",
  "nonInteractive",
  "noColor",
  "json",
  "container",
  "adminUser",
  "osUser",
  "requireDigest",
];

export function validateOptions(ctx) {
  const { command, options, envFiles } = ctx;
  const extra = {
    update: ["approveMigration", "adoptPortal", "portalPort"],
    plan: ["adoptPortal", "portalPort"],
    uploads: ["gallery", "activity", "budgetMib", "minFreeMib", "minFreeInodes"],
    rollback: ["image"],
    recover: ["deploymentId"],
    backup: ["out", "adminDatabase"],
    restore: ["in", "sha256", "pairSha256", "confirm", "adminDatabase"],
  };
  const allowed = new Set([...common, ...(extra[command] ?? [])]);
  if (targetCommands.includes(command)) {
    allowed.add("digest");
    allowed.add("release");
    allowed.add("manifestDigest");
  }
  if (Object.keys(options).some((key) => !allowed.has(key)))
    throw new Error(`Unsupported option for ${command}`);
  if (
    !options.envFile ||
    envFiles.length !== (options.migrateEnvFile ? 2 : 1) ||
    options.envFile === options.migrateEnvFile
  ) {
    throw new Error("Specify one --config-file and optionally one distinct --migrate-file");
  }
  if ([options.digest, options.release, options.image].filter(Boolean).length > 1)
    throw new Error("Specify exactly one target");
  if (options.digest && !/^sha256:[a-f0-9]{64}$/.test(options.digest))
    throw new Error("Expected --digest sha256:<64 lowercase hex characters>");
  if (options.release && !/^(sha-[a-f0-9]{12}|portal-[a-f0-9]{40})$/.test(options.release))
    throw new Error("Expected --release sha-<12 hex> or portal-<40 hex>");
  if (
    targetCommands.includes(command) &&
    !ctx.ui.interactive &&
    !(options.digest || options.release || options.image)
  ) {
    throw new Error("Non-interactive mode requires --digest or --release");
  }
  if (command === "restore" && (!options.in || !options.container))
    throw new Error("Specify --in and an explicit isolated --container");
  if (command === "recover" && !options.deploymentId)
    throw new Error("Specify --deployment-id for a reviewed interruption");
}

function integer(raw, fallback) {
  if (!raw) return fallback;
  if (!/^[1-9]\d{0,7}$/.test(raw))
    throw new Error("Invalid disk or backup retention setting; expected a positive integer");
  return Number(raw);
}

export function loadSettings(ctx) {
  validateOptions(ctx);
  const { options, env, record } = ctx;
  for (const file of ctx.envFiles) {
    privatePath(dirname(file), true);
    privatePath(file);
    const contents = readFileSync(file, "utf8");
    const values = parseEnvFile(file, contents);
    if (
      file === options.envFile &&
      (targetCommands.includes(ctx.command) || ctx.command === "uploads") &&
      (contents.match(/^\s*XCA_BACKEND_IMAGE\s*=/gm)?.length !== 1 ||
        !/^\s*XCA_BACKEND_IMAGE=/m.test(contents))
    ) {
      throw new Error("Expected one XCA_BACKEND_IMAGE= entry in the runtime configuration");
    }
    if (file === options.migrateEnvFile && Object.keys(values).join() !== "MIGRATE_DATABASE_URL") {
      throw new Error("--migrate-file must contain only MIGRATE_DATABASE_URL");
    }
    if (options.migrateEnvFile && file === options.envFile && values.MIGRATE_DATABASE_URL)
      throw new Error("Duplicate migration credentials");
    ctx.files.set(file, contents);
    Object.assign(env, values);
  }
  env.POSTGRES_NETWORK ||= "xca_net";
  if (ctx.command !== "history") combinationOptions(ctx);
  ctx.root = journalPath(options.envFile, env.COMPOSE_PROJECT_NAME);
  record.environment = env.COMPOSE_PROJECT_NAME;
  options.container ??= env.DEPLOY_PG_CONTAINER || undefined;
  options.adminUser ??= env.DEPLOY_PG_ADMIN_USER || undefined;
  options.osUser ??= env.DEPLOY_PG_OS_USER || undefined;
  ctx.minBytes = integer(env.DEPLOY_MIN_FREE_MIB, 512) * 1024 * 1024;
  record.minBytes = ctx.minBytes;
  ctx.keep = integer(env.DEPLOY_BACKUP_KEEP, null);
  ctx.ui.log(`${record.environment}  ${record.id}  ${ctx.command}`);
  if (targetCommands.includes(ctx.command)) {
    ctx.ui.progress({
      name: record.stages
        .slice(1)
        .map((item) => item.name)
        .join(" → "),
      status: "PENDING",
    });
  }
}

export function inspectHistory(ctx) {
  const { command, record } = ctx;
  ctx.journal = inspectJournal(ctx.root);
  const { history, unfinished, lock } = ctx.journal;
  if (command === "history" || command === "status") {
    Object.assign(record, { unfinished, lock });
    if (command === "history") record.history = history;
    return;
  }
  if (!ctx.unlock && lock) throw new Error(`Deployment locked: ${lock}`);
  if (command === "recover") {
    if (unfinished.length !== 1 || unfinished[0] !== ctx.options.deploymentId)
      throw new Error("Expected the exact unfinished deployment ID");
    ctx.interrupted = history.find((item) => item.id === unfinished[0]);
  } else if (unfinished.length) {
    throw new Error(
      `Unfinished deployment: ${unfinished.join(", ")}; inspect status and history before recover`,
    );
  }
}

function describe(ctx, current) {
  ctx.record.container = current;
  ctx.record.previousDigest = current.digest;
  ctx.ui.log(`API  ${current.status}  ${current.health ?? "—"}  ${current.digest ?? "—"}`);
}

function database(ctx) {
  ctx.db.checkDatabase(ctx);
  const schema = ctx.db.readSchema(ctx);
  ctx.record.previousSchema = schema.version;
  ctx.record.dirty = schema.dirty;
  ctx.ui.log(`PostgreSQL  v${schema.version}  dirty=${schema.dirty}`);
  if (
    (ctx.command === "check" || ctx.command === "status") &&
    !schema.dirty &&
    schema.version >= 11 &&
    schema.version < ctx.db.MAX_SCHEMA
  ) {
    ctx.record.upgradeTo = ctx.db.MAX_SCHEMA;
    ctx.ui.log(`部署新版 API 前须按 deploy/runbooks/production.md 升级至 v${ctx.db.MAX_SCHEMA}`);
  }
  if (schema.dirty && ctx.command !== "status")
    throw new Error(`Database migration dirty at v${schema.version}; do not force or retry`);
}

function prepareBackup(ctx) {
  const { env, record } = ctx;
  database(ctx);
  describe(ctx, live(ctx));
  if (ctx.options.requireDigest && !parseImageReference(env.XCA_BACKEND_IMAGE).hasDigest) {
    throw new Error("Backup configuration requires an immutable image digest");
  }
  if (record.previousSchema >= 21) {
    if (!["absent", "exited", "running"].includes(record.container.status))
      throw new Error("Unstable API state for backup");
    ctx.db.checkMigration(ctx, record.previousSchema, false);
    if (record.container.status === "running") {
      validateEnv(env, true, { requireDigest: true });
      ctx.previousModel = model(ctx, env.XCA_BACKEND_IMAGE);
      describe(ctx, live(ctx, ctx.previousModel));
      ctx.ui.log("配对备份期间将暂停 API 并在校验通过后恢复");
    }
    checkMedia(ctx, { apiId: record.container.id });
  }
  record.backupPath = backupPath(ctx);
  ctx.ui.log(`备份  ${record.backupPath}`);
}

function prepareOffline(ctx) {
  const { command, env, record } = ctx;
  database(ctx);
  const version = record.previousSchema;
  if (command === "up" && version !== 0 && version !== ctx.db.MAX_SCHEMA)
    throw new Error("Use update or the offline migration runbook before up");
  ctx.db.checkMigration(ctx, version, true, ctx.db.MAX_SCHEMA);
  describe(ctx, live(ctx));
  if (!["absent", "exited"].includes(record.container.status))
    throw new Error("Stop existing API writers or use update");
  record.targetSchema = ctx.db.MAX_SCHEMA;
  record.plan = {
    maintenance: true,
    pending: [],
    backupPath: version === 0 || version === record.targetSchema ? null : backupPath(ctx),
  };
  ctx.target = { image: env.XCA_BACKEND_IMAGE };
  ctx.targetModel = model(ctx, ctx.target.image);
  if (version >= 21) checkMedia(ctx, { apiId: record.container.id });
  else requireFresh(ctx);
}

export async function preflight(ctx) {
  const { command, env, record } = ctx;
  if (command === "history") return;
  if (command === "status") {
    describe(ctx, live(ctx));
    try {
      database(ctx);
    } catch (error) {
      record.databaseError = diagnostic(error, env);
      ctx.ui.log(`PostgreSQL  未确认  ${record.databaseError}`);
    }
    return;
  }
  checkSpace(dirname(ctx.options.envFile), ctx.minBytes);
  ctx.run("docker", ["version", "--format", "{{.Server.Version}}"]);
  if (command === "restore") return;
  if (
    env.XCACTL_DATABASE_URL ||
    env.NUXT_BACKEND_PROXY_SECRET ||
    Object.keys(env).some((key) => key.startsWith("COMPOSE_") && key !== "COMPOSE_PROJECT_NAME")
  ) {
    throw new Error("Do not include operator credentials, proxy secrets or Compose overrides");
  }
  if (command === "backup") return prepareBackup(ctx);
  const initial = command === "migrate" || command === "up";
  validateEnv(env, true, { requireDigest: !initial || ctx.options.requireDigest });
  ctx.run("docker", ["compose", "version"]);
  if (initial) return prepareOffline(ctx);
  ctx.release.verifyImageName(ctx, env.XCA_BACKEND_IMAGE);
  await ctx.release.checkRegistry(ctx);
  database(ctx);
  ctx.db.checkMigration(ctx, record.previousSchema, false);
  ctx.previousModel = model(ctx, env.XCA_BACKEND_IMAGE);
  const current = live(ctx, ctx.previousModel);
  describe(ctx, current);
  if (command !== "rollback" && current.health !== "healthy")
    throw new Error("Current API unhealthy; inspect status before changing the deployment");
  if (command === "uploads" && record.previousSchema < 22)
    throw new Error("Upload configuration requires v22");
  if (command === "check" || command === "recover" || command === "uploads") {
    await verifyRuntime(ctx, ctx.previousModel, current.imageId, record.previousSchema);
  }
}

async function selection(ctx) {
  const { options, ui, release } = ctx;
  if (options.image) return { digest: release.verifyImageName(ctx, options.image) };
  if (options.digest || options.release)
    return { digest: options.digest, release: options.release };
  const choices = await release.listReleases(ctx);
  if (!choices.length) throw new Error("No eligible published backend releases");
  for (const [i, item] of choices.entries()) ui.log(`${i + 1}. ${item.release}  ${item.digest}`);
  const index = await ui.ask("选择发布序号：");
  if (!/^[1-9]\d*$/.test(index) || !choices[Number(index) - 1])
    throw new Error("Invalid release selection");
  return choices[Number(index) - 1];
}

export async function resolveArtifacts(ctx) {
  const { record, release } = ctx;
  const target = ctx.portalSettings ? await resolvePair(ctx) : await backendTarget(ctx);
  ctx.target = target;
  Object.assign(record, {
    targetDigest: target.digest,
    targetSchema: target.migrations.length,
    release: target.release,
    revision: target.revision,
  });
  const same = target.digest === record.previousDigest;
  const previous =
    ctx.previousPair?.backend ??
    (same ? target : await verified(ctx, { digest: record.previousDigest }, "current"));
  record.previousRelease = previous.release;
  record.previousRevision = previous.revision;
  if (
    previous.migrations.length !== record.previousSchema ||
    record.targetSchema < record.previousSchema ||
    record.targetSchema > ctx.db.MAX_SCHEMA ||
    previous.blobs.some(
      (hash, index) =>
        hash !== target.blobs[index] || previous.migrations[index] !== target.migrations[index],
    )
  ) {
    throw new Error(
      "Incompatible or unreviewed migration chain; do not downgrade or rewrite migration history",
    );
  }
  if (ctx.command === "rollback" && record.targetSchema !== record.previousSchema)
    throw new Error("Rollback cannot change the database schema");
  if (record.previousSchema < 21 && record.targetSchema >= 21) {
    ctx.db.checkMigration(ctx, record.previousSchema, false, record.targetSchema);
    requireFresh(ctx);
  }
  if (ctx.options.approveMigration && ctx.options.approveMigration !== target.digest)
    throw new Error("Migration approval does not match the verified target");
  if (record.previousSchema >= 21 && targetCommands.includes(ctx.command)) {
    if (same)
      await verifyRuntime(ctx, ctx.previousModel, record.container.imageId, record.previousSchema);
    else checkMedia(ctx, { apiId: record.container.id });
  }
  if (ctx.command === "uploads") configureUploads(ctx);
  if (ctx.pairConfig) await preparePair(ctx);
  if (same) {
    if (record.container.health !== "healthy")
      throw new Error("Same digest but API is not healthy");
    ctx.ui.log(`当前版本  ${target.release}  ${target.digest}`);
    return;
  }
  ctx.targetModel = model(ctx, target.image);
  if (!ctx.preview) ctx.imageId = await release.pullRelease(ctx, target);
}

async function backendTarget(ctx) {
  const request = targetCommands.includes(ctx.command)
    ? await selection(ctx)
    : { digest: ctx.record.previousDigest };
  return verified(
    ctx,
    request,
    request.digest === ctx.record.previousDigest ? "current" : "target",
  );
}

function describePlan(ctx) {
  const { record } = ctx;
  const apiUnchanged = record.previousDigest === record.targetDigest && !ctx.candidate;
  const same = apiUnchanged && !ctx.pairConfig;
  ctx.portalOnly = apiUnchanged && !!ctx.pairConfig;
  const pending = ctx.target.migrations.slice(record.previousSchema);
  const maintenance =
    pending.length > 0 || (!apiUnchanged && !ctx.candidate && record.previousSchema >= 21);
  const actions = ctx.candidate
    ? ["保存配置快照"]
    : maintenance
      ? ["停写并核对连接", "备份", "迁移"]
      : ["备份", "核对结构"];
  record.plan = {
    pending,
    maintenance,
    backupPath: apiUnchanged || ctx.candidate ? null : backupPath(ctx),
    actions: same ? ["同一摘要，不变更"] : [...actions, "切换 API", "健康检查", "写回配置"],
    risk: same
      ? "无变更"
      : maintenance
        ? "须先隔离流量及其他写入方；从备份前停服至验收结束"
        : "替换单实例期间可能短暂中断",
    rollback: pending.length
      ? "迁移后禁止自动回滚，须人工恢复"
      : "仅限相同迁移链和干净版本，不回退数据库",
  };
  if (maintenance && record.previousSchema >= 21)
    record.plan.risk += "。停写期间配对备份数据库和私有卷";
  if (ctx.portalOnly) {
    record.plan.actions = ["保存配置快照", "联合验收", "写回组合"];
    if (record.portalChanged) record.plan.actions.splice(1, 0, "切换 Portal");
    record.plan.risk = "不停止 API，不迁移或归档数据；仅门户可能短暂中断";
    record.plan.rollback = record.adoption ? "移除首次接入的门户，保留原入口" : "仅恢复原门户";
  } else if (record.portalChanged) record.plan.actions.splice(-2, 0, "切换 Portal");
  return same;
}

export async function confirmPlan(ctx) {
  const { record, ui, options } = ctx;
  const same = describePlan(ctx);
  const { pending } = record.plan;
  showPlan(ui, record);
  if (ctx.preview || same) return;
  if (!options.yes && (!ui.interactive || (await ui.ask("确认执行？[y/N] ")).toLowerCase() !== "y"))
    throw new Error("Deployment not confirmed; automation requires --yes");
  if (pending.length && !options.approveMigration) {
    if (
      !ui.interactive ||
      (await ui.ask("确认迁移审批、恢复演练和入口停写，输入完整目标摘要：")) !== record.targetDigest
    ) {
      throw new Error(
        "Maintenance requires separate --approve-migration <verified digest>; --yes is insufficient",
      );
    }
  }
}

async function verified(ctx, request, label) {
  try {
    return await ctx.release.verifyRelease(ctx, request);
  } catch (error) {
    throw new Error(
      `${label} image verification failed (${request.digest ?? request.release}): ${error.message}`,
    );
  }
}

function configureUploads(ctx) {
  const { record, options } = ctx;
  const keys = {
    gallery: "GALLERY_UPLOADS_ENABLED",
    activity: "ACTIVITY_UPLOADS_ENABLED",
    budgetMib: "MEDIA_BUDGET_MIB",
    minFreeMib: "MEDIA_MIN_FREE_MIB",
    minFreeInodes: "MEDIA_MIN_FREE_INODES",
  };
  const original = ctx.files.get(options.envFile);
  const nl = original.includes("\r\n") ? "\r\n" : "\n";
  let content = original;
  const changes = {};
  for (const [option, key] of Object.entries(keys)) {
    if (options[option] === undefined) continue;
    const re = new RegExp(`^[ \\t]*${key}[ \\t]*=[^\\r\\n]*`, "gm");
    if ((content.match(re)?.length ?? 0) > 1) throw new Error(`Duplicate ${key}`);
    const value = options[option];
    if (!(key.endsWith("_ENABLED") ? /^(true|false)$/ : /^[1-9]\d{0,7}$/).test(value))
      throw new Error(`Invalid ${key}`);
    changes[key] = value;
    const line = `${key}=${value}`;
    content = content.match(re)
      ? content.replace(re, line)
      : content + (content.endsWith("\n") ? "" : nl) + line + nl;
  }
  if (!Object.keys(changes).length) throw new Error("Specify a managed upload setting");
  ctx.overrides = changes;
  record.uploadSettings = changes;
  ctx.ui.log(`图片配置  ${JSON.stringify(changes)}`);
  if (Object.entries(changes).every(([key, value]) => ctx.previousModel.environment[key] === value))
    return;
  checkMedia(ctx, { apiId: record.container.id });
  ctx.candidate = content;
  ctx.targetModel = model(ctx, record.container.image);
  ctx.target.image = record.container.image;
  ctx.imageId = record.container.imageId;
}
