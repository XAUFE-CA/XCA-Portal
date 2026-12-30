import { closeSync, fstatSync, fsyncSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { MAX_SCHEMA, runArchive } from "./database.mjs";
import { checkSpace, digestFile, privatePath } from "./journal.mjs";
import { checkMedia, createMedia, helper, limits, mediaName, requireFresh } from "./media.mjs";

function stream(ctx, mode, script, input, output) {
  return (ctx.runArchive ?? runArchive)([...helper(ctx, mode), script], input, output);
}

function checkedFile(path, sha, work) {
  privatePath(path);
  const fd = openSync(path, "r");
  try {
    const info = fstatSync(fd);
    if (!info.size || digestFile(fd) !== sha) throw new Error("Media archive checksum mismatch");
    work(fd);
    if (fstatSync(fd).ctimeMs !== info.ctimeMs)
      throw new Error("Media archive changed during verification");
  } finally {
    closeSync(fd);
  }
}

const compare = "cd /data && tar --compare --file=-";

export function archiveMedia(ctx, backup, apiId) {
  const { files, bytes } = checkMedia(ctx, { write: true, apiId });
  const path = `${backup.path}.media.tar`;
  checkSpace(dirname(path), ctx.minBytes + bytes + files * 1024 + 10240);
  const fd = openSync(path, "wx+", 0o600);
  let media;
  try {
    stream(ctx, "read", "cd /data && tar --format=ustar --create --file=- images", null, fd);
    fsyncSync(fd);
    media = { path, bytes: fstatSync(fd).size, sha256: digestFile(fd), files };
  } finally {
    closeSync(fd);
  }
  checkedFile(path, media.sha256, (input) => stream(ctx, "read", compare, input, null));
  ctx.db.checkMigration(ctx, ctx.record.previousSchema, true);
  const verified = checkMedia(ctx, { apiId });
  if (verified.files !== files || verified.bytes !== bytes)
    throw new Error("Media changed during backup");
  checkedFile(backup.path, backup.sha256, (input) => {
    if (fstatSync(input).size !== backup.bytes)
      throw new Error("Database archive changed during backup");
  });
  const manifest = {
    deployment: ctx.record.id,
    project: ctx.env.COMPOSE_PROJECT_NAME,
    volume: mediaName(ctx),
    volumeId: ctx.volumeId,
    schema: ctx.record.previousSchema,
    digest: ctx.record.previousDigest,
    database: backup.sha256,
    media: media.sha256,
    files,
  };
  const pair = `${backup.path}.pair`;
  writeFileSync(pair, `${JSON.stringify(manifest)}\n`, { mode: 0o600, flag: "wx", flush: true });
  const pairFd = openSync(pair, "r");
  try {
    backup.pair = { path: pair, sha256: digestFile(pairFd) };
    backup.media = media;
  } finally {
    closeSync(pairFd);
  }
}

export function checkIsolation(ctx, admin) {
  if (!ctx.options.container) throw new Error("Specify the isolated restore container explicitly");
  const [target] = JSON.parse(ctx.run("docker", ["container", "inspect", admin.container]));
  const project = ctx.env.COMPOSE_PROJECT_NAME;
  const data = target?.Mounts?.[0];
  if (
    !/^xca-restore-[a-z0-9_-]+$/.test(project) ||
    !/^[a-f0-9]{64}$/.test(target?.Id) ||
    target.Config?.Labels?.["net.xcac.restore"] !== project ||
    !target.State?.Running ||
    target.HostConfig?.NetworkMode !== "none" ||
    Object.keys(target.NetworkSettings?.Networks ?? {}).some((n) => n !== "none") ||
    target.HostConfig?.Privileged ||
    target.HostConfig?.VolumesFrom?.length ||
    target.Mounts?.length !== 1 ||
    data?.Type !== "volume" ||
    data.Destination !== "/var/lib/postgresql" ||
    data.Name !== `${project}_pg` ||
    !data.RW
  )
    throw new Error("Restore requires an isolated PostgreSQL container and dedicated data volume");
  const [vol] = JSON.parse(ctx.run("docker", ["volume", "inspect", data.Name]));
  const owners = ctx.run("docker", [
    "ps",
    "--all",
    "--quiet",
    "--no-trunc",
    "--filter",
    `volume=${data.Name}`,
  ]);
  if (
    owners !== target.Id ||
    vol?.Labels?.["net.xcac.restore"] !== project ||
    vol.Driver !== "local" ||
    Object.keys(vol.Options ?? {}).length
  )
    throw new Error("Restore database volume is not isolated");
  admin.container = target.Id;
  ctx.options.container = target.Id;
  requireFresh(ctx);
}

export function verifyPair(ctx, dump, sha) {
  const pair = `${dump}.pair`;
  const path = `${dump}.media.tar`;
  if (!ctx.options.pairSha256 || !/^[a-f0-9]{64}$/.test(ctx.options.pairSha256))
    throw new Error("Specify --pair-sha256 from the deployment record");
  let manifest;
  checkedFile(pair, ctx.options.pairSha256, (fd) => {
    manifest = JSON.parse(readFileSync(fd, "utf8"));
  });
  if (
    manifest.project === ctx.env.COMPOSE_PROJECT_NAME ||
    manifest.volume !== `${manifest.project}_media` ||
    manifest.database !== sha ||
    !Number.isInteger(manifest.schema) ||
    manifest.schema < 21 ||
    manifest.schema > MAX_SCHEMA ||
    !Number.isSafeInteger(manifest.files) ||
    manifest.files < 0
  )
    throw new Error("Mismatched media and database archives");
  checkedFile(path, manifest.media, (fd) => {
    const listing = stream(
      ctx,
      "list",
      "tar --list --verbose --numeric-owner --quoting-style=escape --file=-",
      fd,
      null,
    );
    const [root, ...entries] = listing.trim().split(/\r?\n/);
    if (
      !/^drwx------\s+65532\/65532\s+0\s+\S+ \S+ images\/$/.test(root) ||
      entries.length !== manifest.files ||
      new Set(entries.map((e) => e.split(" ").at(-1))).size !== entries.length ||
      entries.some(
        (line) =>
          !/^-rw-------\s+65532\/65532\s+\d+\s+\S+ \S+ images\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(
            line,
          ),
      )
    )
      throw new Error(`Invalid private archive entries for ${basename(dump)}`);
  });
  return { manifest, path };
}

export function restoreMedia(ctx, { manifest, path }) {
  createMedia(ctx);
  const stats = checkMedia(ctx, { empty: true, write: true });
  if (!manifest.files) {
    checkMedia(ctx);
    return;
  }
  const settings = { ...limits, ...ctx.env };
  checkedFile(path, manifest.media, (fd) => {
    if (
      fstatSync(fd).size + Number(settings.MEDIA_MIN_FREE_MIB) * 1048576 >= stats.available ||
      manifest.files + Number(settings.MEDIA_MIN_FREE_INODES) >= stats.inodes
    )
      throw new Error("Insufficient space for media restore");
    stream(
      ctx,
      "write",
      "cd /data && tar --extract --no-same-owner --keep-old-files --file=- --wildcards 'images/?*'",
      fd,
      null,
    );
  });
  checkedFile(path, manifest.media, (fd) =>
    stream(ctx, "read", "cd /data && tar --compare --file=- --wildcards 'images/?*'", fd, null),
  );
  if (checkMedia(ctx, { write: true }).files !== manifest.files)
    throw new Error("Media restore count mismatch");
}
