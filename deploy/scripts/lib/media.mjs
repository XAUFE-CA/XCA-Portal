import { randomUUID } from "node:crypto";
import { query } from "./database.mjs";

export const limits = {
  MEDIA_BUDGET_MIB: "10240",
  MEDIA_MIN_FREE_MIB: "1024",
  MEDIA_MIN_FREE_INODES: "4096",
};

export function mediaName(ctx) {
  const project = ctx.env.COMPOSE_PROJECT_NAME;
  if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(project ?? "")) throw new Error("Invalid media project");
  return `${project}_media`;
}

export function requireFresh(ctx) {
  const name = mediaName(ctx);
  if (ctx.run("docker", ["volume", "ls", "--quiet", "--filter", `name=^${name}$`]))
    throw new Error("Unexpected existing media volume; do not reuse an old volume");
}

export function inspectMediaVolume(ctx) {
  const name = mediaName(ctx);
  const [info] = JSON.parse(ctx.run("docker", ["volume", "inspect", name]));
  const labels = info?.Labels;
  if (
    info?.Name !== name ||
    info.Driver !== "local" ||
    info.Scope !== "local" ||
    Object.keys(info.Options ?? {}).length ||
    labels?.["com.docker.compose.project"] !== ctx.env.COMPOSE_PROJECT_NAME ||
    labels?.["com.docker.compose.volume"] !== "media" ||
    !info.CreatedAt ||
    !info.Mountpoint?.endsWith(`/${name}/_data`) ||
    /[,\r\n]/.test(info.Mountpoint)
  )
    throw new Error("Unexpected media volume owner, driver or path");
  const identity = labels["net.xcac.media.id"] ?? info.CreatedAt;
  const expected = ctx.volumeId ?? ctx.journal?.history.find((item) => item.volumeId)?.volumeId;
  if (expected && identity !== expected)
    throw new Error("Media volume replaced since previous deployment");
  ctx.volumeId = identity;
  if (ctx.record) ctx.record.volumeId = identity;
  return info;
}

// Bind the inspected local directory so a missing name cannot cause implicit volume creation.
// 绑定已核实的本地卷目录，避免卷丢失时按名称隐式创建空卷。
export function helper(ctx, mode = "read") {
  const image = ctx.run("docker", [
    "inspect",
    "--type",
    "container",
    "--format",
    "{{.Image}}",
    ctx.options.container,
  ]);
  if (!/^sha256:[0-9a-f]{64}$/.test(image)) throw new Error("Unverified PostgreSQL utility image");
  const args = [
    "run",
    "--rm",
    "--pull",
    "never",
    "--network",
    "none",
    "--read-only",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--user",
    mode === "init" ? "0:0" : "65532:65532",
    "--entrypoint",
    "/bin/sh",
  ];
  if (mode === "init") args.push("--cap-add", "CHOWN");
  if (mode !== "list") {
    const { Mountpoint } = inspectMediaVolume(ctx);
    args.push(
      "--mount",
      `type=bind,source=${Mountpoint},target=/data${mode === "read" ? ",readonly" : ""}`,
    );
  }
  return [...args, "-i", image, "-ec"];
}

export function createMedia(ctx) {
  requireFresh(ctx);
  const id = randomUUID();
  const name = mediaName(ctx);
  ctx.run("docker", [
    "volume",
    "create",
    "--driver",
    "local",
    "--label",
    `com.docker.compose.project=${ctx.env.COMPOSE_PROJECT_NAME}`,
    "--label",
    "com.docker.compose.volume=media",
    "--label",
    `net.xcac.media.id=${id}`,
    name,
  ]);
  ctx.volumeId = id;
  ctx.run("docker", [
    ...helper(ctx, "init"),
    `test -z "$(find /data -mindepth 1 -print -quit)"
 chmod 700 /data
 mkdir -m 700 /data/images
 chown 65532:65532 /data/images /data`,
  ]);
}

export function assertExclusive(ctx, allowed) {
  const users = ctx.run("docker", [
    "ps",
    "--all",
    "--quiet",
    "--no-trunc",
    "--filter",
    `volume=${mediaName(ctx)}`,
  ]);
  if (users !== (allowed ?? "")) throw new Error("Unexpected media volume attachment");
}

const keyFormat = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

export function inventory(files, rows) {
  const actual = new Map();
  let bytes = 0;
  for (const line of files) {
    const [key, size, owner] = line.split("|");
    if (
      !keyFormat.test(key) ||
      actual.has(key) ||
      owner !== "f:65532:65532:600:1" ||
      !/^\d+$/.test(size) ||
      Number(size) > 786432
    )
      throw new Error("Unsafe media file or permissions");
    actual.set(key, Number(size));
    bytes += Number(size);
  }
  for (const row of rows ? rows.split(/\r?\n/) : []) {
    const [key, state, size, valid] = row.split("|");
    if (
      !keyFormat.test(key) ||
      valid !== "t" ||
      !["ready", "bound", "processing", "deleting"].includes(state)
    )
      throw new Error("Inconsistent media state or business reference");
    if (
      ["ready", "bound"].includes(state) &&
      (!actual.get(key) || actual.get(key) !== Number(size))
    )
      throw new Error("Missing or inconsistent media object");
    actual.delete(key);
  }
  if (actual.size) throw new Error("Unrecognized media files; preserve for review");
  return { files: files.length, bytes };
}

const objects = `SELECT i.object_key,i.state,i.bytes,
 ((i.state='deleting')=(d.object_key IS NOT NULL)
 AND (p.id IS NULL OR (i.purpose='gallery-thumbnail' AND i.owner_id=p.author_id
  AND (i.state='bound' OR (i.state IN ('deleting','deleted') AND p.status IN ('withdrawn','rejected')))))
 AND (a.id IS NULL OR (i.purpose='activity-cover' AND i.state='bound'
  AND (i.target_activity_id IS NULL OR i.target_activity_id=a.id)))
 AND (i.state<>'bound' OR (p.id IS NULL)<>(a.id IS NULL)))
 FROM media.images i LEFT JOIN gallery.projects p ON p.thumbnail_image_id=i.id
 LEFT JOIN public.activities a ON a.cover_image_id=i.id
 LEFT JOIN media.deletions d ON d.object_key=i.object_key
 WHERE i.state<>'deleted' OR a.id IS NOT NULL OR d.object_key IS NOT NULL
 OR (p.id IS NOT NULL AND p.status NOT IN ('withdrawn','rejected'))`;

export function checkMedia(ctx, { empty = false, write = false, apiId } = {}) {
  assertExclusive(ctx, apiId);
  const probe = `cd /data
 test "$(stat -c '%u:%g:%a:%F' .)" = "65532:65532:700:directory"
 test "$(stat -c '%u:%g:%a:%F' images)" = "65532:65532:700:directory"
 test -z "$(find . -mindepth 1 -maxdepth 1 ! -name images -print -quit)"
 cd images
 ${write ? 'f=$(mktemp .probe-XXXXXXXX); printf x > "$f"; rm "$f"' : ""}
 stat -f -c '%a %S %d' .
 find . -mindepth 1 -maxdepth 1 -printf '%f|%s|%y:%U:%G:%m:%n\\n'`;
  const [space, ...entries] = ctx
    .run("docker", [...helper(ctx, write ? "write" : "read"), probe], { timeout: 120000 })
    .split(/\r?\n/);
  const [blocks, size, inodes] = space.split(" ").map(Number);
  const available = blocks * size;
  const settings = { ...limits, ...ctx.env, ...ctx.overrides };
  if (
    !(available >= Number(settings.MEDIA_MIN_FREE_MIB) * 1048576 + 786432) ||
    !(inodes > Number(settings.MEDIA_MIN_FREE_INODES))
  )
    throw new Error("Insufficient media disk space or inodes");
  const stats = inventory(entries, empty ? "" : query(ctx, objects));
  const budget = Number(settings.MEDIA_BUDGET_MIB) * 1048576;
  if (
    stats.bytes >= 0.8 * budget ||
    available < Number(settings.MEDIA_MIN_FREE_MIB) * 2097152 ||
    inodes < Number(settings.MEDIA_MIN_FREE_INODES) * 2
  )
    ctx.ui?.log("警告  私有卷接近容量或剩余空间限制");
  const report = { name: mediaName(ctx), ...stats, available, inodes, budget };
  if (ctx.record) ctx.record.media = report;
  return report;
}
