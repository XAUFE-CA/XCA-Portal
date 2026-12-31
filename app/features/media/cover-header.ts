export const maxCoverMiB = 50;

export class CoverError extends Error {
  constructor(
    readonly key: "media.size" | "media.pixels" | "media.small" | "media.decode" | "media.encode",
  ) {
    super(key);
  }
}

function invalid(): never {
  throw new CoverError("media.decode");
}

export function checkPixels(width: number, height: number) {
  if (!width || !height) invalid();
  if (width * height > 64_000_000) throw new CoverError("media.pixels");
}

function png(data: DataView) {
  if (
    data.getUint32(0) !== 0x89504e47 ||
    data.getUint32(4) !== 0x0d0a1a0a ||
    data.getUint32(8) !== 13 ||
    data.getUint32(12) !== 0x49484452
  )
    invalid();
  checkPixels(data.getUint32(16), data.getUint32(20));
}

// Skip large metadata and pixel payloads without copying the entire photo into JS.
// 分段读取文件头，跳过大块元数据和像素内容，不把整张照片复制到 JS 内存中。
async function readWindow(file: File, at: number) {
  return new DataView(await file.slice(at, at + 64 * 1024).arrayBuffer());
}

async function jpeg(file: File) {
  let base = 0;
  let data = await readWindow(file, base);
  if (data.getUint16(0) !== 0xffd8) invalid();
  let offset = 2;
  let prefix = false;
  while (offset < file.size) {
    if (file.size - offset < 9) invalid();
    if (offset + 9 > base + data.byteLength) {
      base = offset;
      data = await readWindow(file, base);
    }
    const at = offset - base;
    const marker = data.getUint8(at);
    offset++;
    if (marker === 0xff) {
      prefix = true;
      continue;
    }
    if (!prefix || marker === 0xda || marker === 0xd9) invalid();
    prefix = false;
    const length = data.getUint16(at + 1);
    if (length < 2 || offset + length > file.size) invalid();
    if (marker >= 0xc0 && marker <= 0xc3) {
      if (length < 8) invalid();
      checkPixels(data.getUint16(at + 6), data.getUint16(at + 4));
      return;
    }
    offset += length;
  }
  invalid();
}

function webp(data: DataView) {
  if (data.getUint32(0) !== 0x52494646 || data.getUint32(8) !== 0x57454250) invalid();
  switch (data.getUint32(12)) {
    case 0x56503858: {
      // VP8X stores two little-endian 24-bit canvas dimensions, each minus one.
      // VP8X 用两个小端 24 位整数记录画布的宽和高，值均减一。
      const dimension = (at: number) =>
        data.getUint16(at, true) + (data.getUint8(at + 2) << 16) + 1;
      checkPixels(dimension(24), dimension(27));
      return;
    }
    case 0x5650384c: {
      if (data.getUint8(20) !== 0x2f) invalid();
      const bits = data.getUint32(21, true);
      checkPixels((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
      return;
    }
    case 0x56503820:
      if (data.getUint16(23) !== 0x9d01 || data.getUint8(25) !== 0x2a) invalid();
      checkPixels(data.getUint16(26, true) & 0x3fff, data.getUint16(28, true) & 0x3fff);
      return;
    default:
      invalid();
  }
}

function tag(data: DataView, at: number) {
  return String.fromCharCode(
    data.getUint8(at),
    data.getUint8(at + 1),
    data.getUint8(at + 2),
    data.getUint8(at + 3),
  );
}

function checkAvifDimensions(data: DataView, offset: number, length: number, key: string) {
  if (key === "/moov/trak/mdia/minf/stbl/stsd/av01") {
    if (length < 28) invalid();
    checkPixels(data.getUint16(offset + 24), data.getUint16(offset + 26));
  } else {
    if (length < 12) invalid();
    checkPixels(data.getUint32(offset + 4), data.getUint32(offset + 8));
  }
}

// Follow container boundaries so metadata or compressed bytes cannot masquerade as dimensions.
// 只沿容器边界读取尺寸，避免将元数据或压缩内容中的字节误认为尺寸。
async function avif(file: File) {
  let base = 0;
  let data = await readWindow(file, base);
  let found = false;
  async function visit(start: number, end: number, path: string) {
    for (let at = start; at < end; ) {
      if (at + 8 > end) invalid();
      // A long box header plus the dimensions in an av01 sample entry need at most 44 bytes.
      // 扩展框头加上 av01 采样项的尺寸，最多需要读取 44 字节。
      if (at + 44 > base + data.byteLength && base + data.byteLength < file.size) {
        base = at;
        data = await readWindow(file, base);
      }
      let size = data.getUint32(at - base) || end - at;
      let body = at + 8;
      if (size === 1) {
        if (body + 8 > end || data.getUint32(body - base) !== 0) invalid();
        size = data.getUint32(body - base + 4);
        body += 8;
      }
      const limit = at + size;
      if (limit < body || limit > end) invalid();
      const key = `${path}/${tag(data, at - base + 4)}`;
      switch (key) {
        case "/meta":
          await visit(body + 4, limit, key);
          break;
        case "/meta/iprp":
        case "/meta/iprp/ipco":
        case "/moov":
        case "/moov/trak":
        case "/moov/trak/mdia":
        case "/moov/trak/mdia/minf":
        case "/moov/trak/mdia/minf/stbl":
          await visit(body, limit, key);
          break;
        case "/moov/trak/mdia/minf/stbl/stsd":
          await visit(body + 8, limit, key);
          break;
        case "/moov/trak/mdia/minf/stbl/stsd/av01":
        case "/meta/iprp/ipco/ispe":
          checkAvifDimensions(data, body - base, limit - body, key);
          found = true;
          break;
      }
      at = limit;
    }
  }
  if (tag(data, 4) !== "ftyp") invalid();
  const end = data.getUint32(0);
  if (end < 16 || end > file.size) invalid();
  let branded = false;
  for (let at = 8; at + 4 <= end; at += 4) {
    if (at === 12) continue;
    if (at + 4 > base + data.byteLength) {
      base = at;
      data = await readWindow(file, base);
    }
    const brand = tag(data, at - base);
    if (brand === "avif" || brand === "avis") {
      branded = true;
      break;
    }
  }
  if (!branded) invalid();
  await visit(end, file.size, "");
  if (!found) invalid();
}

export async function checkCoverHeader(file: File) {
  if (file.size > maxCoverMiB * 1024 * 1024) throw new CoverError("media.size");
  if (file.size < 24) invalid();
  switch (file.type) {
    case "image/png":
      return png(new DataView(await file.slice(0, 24).arrayBuffer()));
    case "image/webp":
      return webp(new DataView(await file.slice(0, 30).arrayBuffer()));
    case "image/jpeg":
      return jpeg(file);
    case "image/avif":
      return avif(file);
    default:
      invalid();
  }
}
