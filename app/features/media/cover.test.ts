import { expect, test } from "bun:test";
import { center, coverFrame } from "./cover-crop";
import { checkCoverHeader } from "./cover-header";

function image(type: string, bytes: Uint8Array<ArrayBuffer>) {
  return new File([bytes], "sample", { type: `image/${type}` });
}

function png(width: number, height: number) {
  const bytes = new Uint8Array(24);
  const header = new DataView(bytes.buffer);
  header.setUint32(0, 0x89504e47);
  header.setUint32(4, 0x0d0a1a0a);
  header.setUint32(8, 13);
  header.setUint32(12, 0x49484452);
  header.setUint32(16, width);
  header.setUint32(20, height);
  return bytes;
}

test("preflight rejects a forged MIME type, an oversized file and an oversized PNG canvas before decode", async () => {
  const valid = png(8000, 8000);
  await expect(checkCoverHeader(image("png", valid))).resolves.toBeUndefined();
  await expect(checkCoverHeader(image("jpeg", valid))).rejects.toThrow("media.decode");
  await expect(checkCoverHeader(image("png", png(8001, 8000)))).rejects.toThrow("media.pixels");
  await expect(checkCoverHeader(image("png", png(0, 4000)))).rejects.toThrow("media.decode");
  const block = new Blob([new Uint8Array(1024 * 1024)]);
  const limit = new File(
    [valid, block.slice(valid.length), ...Array(49).fill(block)],
    "large.png",
    {
      type: "image/png",
    },
  );
  await expect(checkCoverHeader(limit)).resolves.toBeUndefined();
  await expect(
    checkCoverHeader(new File([limit, "x"], limit.name, { type: limit.type })),
  ).rejects.toThrow("media.size");
});

test("JPEG metadata that looks like a small frame cannot mask an oversized progressive frame", async () => {
  const bytes = new Uint8Array([
    0xff, 0xd8, 0xff, 0xe1, 0, 12, 0xff, 0xc0, 0, 8, 8, 0, 9, 0, 16, 1, 0xff, 0xc2, 0, 11, 8, 0x1f,
    0x40, 0x1f, 0x41, 1, 1, 0x11, 0,
  ]);
  await expect(checkCoverHeader(image("jpeg", bytes))).rejects.toThrow("media.pixels");
  bytes[24] = 0x40;
  await expect(checkCoverHeader(image("jpeg", bytes))).resolves.toBeUndefined();
  bytes[5] = 0;
  await expect(checkCoverHeader(image("jpeg", bytes))).rejects.toThrow("media.decode");
});

test("a JPEG frame following long metadata is still checked across read windows", async () => {
  const bytes = new Uint8Array(65536 + 12);
  bytes.set([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xfb]);
  bytes.set([0xff, 0xc0, 0, 11, 8, 0x17, 0x70, 0x1f, 0x40, 1, 1, 0x11, 0], 65535);
  await expect(checkCoverHeader(image("jpeg", bytes))).resolves.toBeUndefined();
  new DataView(bytes.buffer).setUint16(65540, 8001);
  await expect(checkCoverHeader(image("jpeg", bytes))).rejects.toThrow("media.pixels");
});

test("WebP checks the canvas for extended, lossless and lossy encodings", async () => {
  for (const kind of ["VP8X", "VP8L", "VP8 "]) {
    const bytes = new Uint8Array(30);
    const header = new DataView(bytes.buffer);
    bytes.set(new TextEncoder().encode(`RIFF....WEBP${kind}`));
    header.setUint32(4, 22, true);
    header.setUint32(16, 10, true);
    if (kind === "VP8X") {
      header.setUint16(24, 8000, true);
      header.setUint16(27, 7999, true);
    } else if (kind === "VP8L") {
      bytes[20] = 0x2f;
      header.setUint32(21, (7999 << 14) | 8000, true);
    } else {
      bytes.set([0x9d, 1, 0x2a], 23);
      header.setUint16(26, 8001, true);
      header.setUint16(28, 8000, true);
    }
    await expect(checkCoverHeader(image("webp", bytes))).rejects.toThrow("media.pixels");
  }
});

function box(type: string, ...parts: Uint8Array[]) {
  const bytes = new Uint8Array(parts.reduce((length, part) => length + part.length, 8));
  new DataView(bytes.buffer).setUint32(0, bytes.length);
  bytes.set(new TextEncoder().encode(type), 4);
  let offset = 8;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

test("AVIF validates every spatial extent, ignoring lookalike metadata", async () => {
  const brand = box("ftyp", new TextEncoder().encode("avif0000avif"));
  const size = box("ispe", new Uint8Array(4), png(1280, 720).subarray(16));
  const large = box("ispe", new Uint8Array(4), png(8001, 8000).subarray(16));
  const metadata = box("mdat", size, new Uint8Array(65536));
  const avif = (...items: Uint8Array[]) => {
    const properties = box("iprp", box("ipco", ...items));
    return new File([brand, metadata, box("meta", new Uint8Array(4), properties)], "sample.avif", {
      type: "image/avif",
    });
  };
  await expect(checkCoverHeader(avif(size))).resolves.toBeUndefined();
  await expect(checkCoverHeader(avif(size, large))).rejects.toThrow("media.pixels");
  await expect(checkCoverHeader(avif())).rejects.toThrow("media.decode");
});

test("crop is centered, fits the purpose and never enlarges small images", () => {
  expect(coverFrame(2400, 1800, center, "gallery-thumbnail")).toMatchObject({
    x: 0,
    y: 225,
    w: 2400,
    h: 1350,
    units: 80,
  });
  expect(coverFrame(2400, 1800, center, "activity-cover").units).toBe(100);
  expect(coverFrame(16, 9, center, "activity-cover")).toMatchObject({
    x: 0,
    y: 0,
    w: 16,
    h: 9,
    units: 1,
    maxZoom: 100,
  });
  const corner = { x: 100, y: 100, zoom: 200 };
  expect(coverFrame(720, 1280, corner, "gallery-thumbnail")).toMatchObject({
    x: 360,
    y: 1077.5,
    w: 360,
    h: 202.5,
    units: 22,
  });
  expect(coverFrame(24, 18, corner, "activity-cover")).toMatchObject({
    x: 8,
    y: 9,
    w: 16,
    h: 9,
    units: 1,
    maxZoom: 150,
  });
});
