import { deferred } from "../../utils/deferred";
import { CoverError, checkCoverHeader, checkPixels } from "./cover-header";

export type CoverPurpose = "gallery-thumbnail" | "activity-cover";
export interface Crop {
  zoom: number;
  x: number;
  y: number;
}

export const center: Crop = { zoom: 100, x: 50, y: 50 };
const maxBytes = 768 * 1024;

export async function decodeCover(file: File, signal: AbortSignal) {
  await checkCoverHeader(file);
  signal.throwIfAborted();
  const image = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    signal.throwIfAborted();
    checkPixels(image.width, image.height);
    if (image.width < 16 || image.height < 9) throw new CoverError("media.small");
    return image;
  } catch (error) {
    image.close();
    throw error;
  }
}

interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
  maxZoom: number;
  units: number;
}

export function coverFrame(
  width: number,
  height: number,
  crop: Crop,
  purpose: CoverPurpose,
): Frame {
  const fit = Math.min(width / 16, height / 9);
  const maxZoom = Math.min(400, Math.floor(fit * 100));
  const scale = fit / (Math.min(crop.zoom, maxZoom) / 100);
  const w = scale * 16;
  const h = scale * 9;
  const x = ((width - w) * crop.x) / 100;
  const y = ((height - h) * crop.y) / 100;
  const maxWidth = purpose === "gallery-thumbnail" ? 1280 : 1600;
  return { x, y, w, h, maxZoom, units: Math.min(maxWidth / 16, Math.floor(scale)) };
}

export function drawCover(
  canvas: HTMLCanvasElement,
  image: ImageBitmap,
  frame: Frame,
  units = frame.units,
) {
  canvas.width = units * 16;
  canvas.height = units * 9;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new CoverError("media.encode");
  context.imageSmoothingQuality = "high";
  context.drawImage(image, frame.x, frame.y, frame.w, frame.h, 0, 0, canvas.width, canvas.height);
  return context;
}

function hasTransparency(context: CanvasRenderingContext2D) {
  const { width, height } = context.canvas;
  const { data } = context.getImageData(0, 0, width, height);
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 255) return true;
  }
  return false;
}

export async function encodeCover(
  context: CanvasRenderingContext2D,
  image: ImageBitmap,
  frame: Frame,
  signal: AbortSignal,
  opaque: boolean,
) {
  const { canvas } = context;
  const transparent = !opaque && hasTransparency(context);
  const type = transparent ? "image/png" : "image/jpeg";
  const qualities = transparent ? [undefined] : [0.9, 0.8, 0.7];
  let units = frame.units;
  while (units > 0) {
    let bytes = 0;
    for (const quality of qualities) {
      const { promise, resolve } = deferred<Blob | null>();
      canvas.toBlob(resolve, type, quality);
      const blob = await promise;
      signal.throwIfAborted();
      if (!blob?.size || blob.type !== type) throw new CoverError("media.encode");
      if (blob.size <= maxBytes)
        return new File([blob], transparent ? "cover.png" : "cover.jpg", { type });
      bytes = blob.size;
    }
    units = Math.floor(units * Math.sqrt(maxBytes / bytes) * 0.95);
    if (units) drawCover(canvas, image, frame, units);
  }
  throw new CoverError("media.encode");
}
