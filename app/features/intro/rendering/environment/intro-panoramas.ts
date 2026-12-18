import type { IntroSkyMode } from "./intro-scene-palette";

export interface IntroPanorama {
  bitmap: ImageBitmap;
  url: string;
}

export interface IntroPanoramas {
  ready: Promise<Record<IntroSkyMode, IntroPanorama> | null>;
  readonly signal: AbortSignal;
  dispose(): void;
}

// This loader must stay independent of Three.js so decoding can overlap the renderer import.
// 加载器不依赖 Three.js，使全景解码能与渲染模块导入并行进行。
export function loadIntroPanoramas(): IntroPanoramas {
  const controller = new AbortController();
  const bitmaps: ImageBitmap[] = [];

  function dispose() {
    controller.abort();
    for (const bitmap of bitmaps) bitmap.close();
    bitmaps.length = 0;
  }

  async function load(url: string) {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`Intro sky unavailable: ${response.status} ${url}`);
    const blob = await response.blob();
    controller.signal.throwIfAborted();
    const bitmap = await createImageBitmap(blob, {
      imageOrientation: "flipY",
      premultiplyAlpha: "none",
      colorSpaceConversion: "none",
    });
    // Decoding itself cannot be aborted, including when the other panorama has failed.
    // 解码本身无法中断，另一张全景加载失败后也可能返回位图。
    if (controller.signal.aborted) {
      bitmap.close();
      throw controller.signal.reason;
    }
    bitmaps.push(bitmap);
    return { bitmap, url };
  }

  const ready = Promise.all([load("/intro/sky-day.webp"), load("/intro/sky-night.webp")]).then(
    ([day, night]) => ({ day, night }),
    () => {
      dispose();
      return null;
    },
  );
  return { ready, signal: controller.signal, dispose };
}
