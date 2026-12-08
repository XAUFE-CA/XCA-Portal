import { sampleCubicBezier } from "@neoverse-ui/motion";

export type AboutChapterRole = "first" | "middle" | "last";
export type AboutChapterPhase = "entering" | "active" | "exiting";

export interface ChapterMetrics {
  readonly top: number;
  readonly height: number;
  readonly role: AboutChapterRole;
}

export interface ScrollMotionConfig {
  readonly viewportHeight: number;
  readonly anchorInset: number;
  readonly scrollY: number;
  readonly maxScrollY: number;
  readonly midDistance: number;
  readonly farDistance: number;
  readonly parallaxScale: number;
  readonly easing: string;
}

export interface ChapterMotionFrame {
  readonly phase: AboutChapterPhase;
  readonly stageOpacity: number;
  readonly stageY: number;
  readonly stageScale: number;
  readonly foregroundOpacity: number;
  readonly foregroundY: number;
  readonly foregroundScale: number;
  readonly objectY: number;
  readonly objectTurn: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function ramp(value: number, start: number, end: number): number {
  if (end <= start) return value >= end ? 1 : 0;
  return clamp((value - start) / (end - start), 0, 1);
}

export function resolveParallaxScale(viewportWidth: number): number {
  if (viewportWidth < 640) return 0.55;
  if (viewportWidth < 1024) return 0.78;
  return 1;
}

// Snap scroll parallax offsets to physical device pixels so backdrop-filter planes stay tile-aligned.
// 将滚动视差偏移对齐到物理设备像素，避免背景模糊图层落在亚像素边界上。
export function snapParallaxOffset(value: number, devicePixelRatio = 1): number {
  const scale = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const snapped = Math.round(value * scale) / scale;
  return Math.abs(snapped) < 0.0005 ? 0 : snapped;
}

function enterProgress(
  chapter: ChapterMetrics,
  config: ScrollMotionConfig,
  startLine: number,
  endLine: number,
): number {
  if (chapter.role === "first") return 1;
  const { viewportHeight, anchorInset, scrollY, maxScrollY } = config;
  const settleLine = Math.max(viewportHeight * endLine, anchorInset);
  const end = chapter.top - settleLine;
  const reachableEnd = chapter.role === "last" ? Math.min(end, maxScrollY) : end;
  const travel = Math.max(0, viewportHeight * startLine - settleLine);
  return ramp(scrollY, reachableEnd - travel, reachableEnd);
}

// Pick the chapter closest to the reading center for the Plan D progress rail.
// 选取最接近视口阅读中心的章节，驱动右侧进度指示轨。
export function resolveActiveChapterIndex(
  chapters: readonly ChapterMetrics[],
  scrollY: number,
  viewportHeight: number,
  maxScrollY: number,
  anchorInset = 0,
): number {
  if (chapters.length <= 1) return 0;
  if (scrollY <= 8) return 0;
  if (maxScrollY > 0 && scrollY >= maxScrollY - 8) return chapters.length - 1;
  const focus = scrollY + Math.max(viewportHeight * 0.44, anchorInset);
  let bestIndex = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const [index, chapter] of chapters.entries()) {
    if (anchorInset > 0 && focus >= chapter.top && focus < chapter.top + chapter.height) {
      return index;
    }
    const center = chapter.top + chapter.height * 0.45;
    const distance = Math.abs(center - focus);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = index;
    }
  }
  return bestIndex;
}

// Fuse Plan D depth reveal/exit (opacity, scale, stagger) with Plan F editorial scroll parallax.
// 融合方案 D 的滚动景深渐入退场（透明度、缩放、错峰）与方案 F 的长卷视差错动。
export function evaluateChapterMotion(
  chapter: ChapterMetrics,
  config: ScrollMotionConfig,
): ChapterMotionFrame {
  const { viewportHeight, scrollY, midDistance, farDistance, parallaxScale } = config;
  const stageEnter = enterProgress(chapter, config, 0.98, 0.5);
  const foregroundEnter = enterProgress(chapter, config, 0.9, 0.42);
  const bottom = chapter.top + chapter.height;
  const exitStart = Math.max(0, bottom - viewportHeight * 0.34);
  const exitEnd = Math.max(exitStart + 1, bottom - viewportHeight * 0.04);
  const exit = chapter.role === "last" ? 0 : ramp(scrollY, exitStart, exitEnd);

  const eased = (progress: number) => sampleCubicBezier(config.easing, progress);
  const stageIn = eased(stageEnter);
  const fgIn = eased(foregroundEnter);
  const exitOut = eased(exit);

  const enterLift = (farDistance * 1.65 + midDistance) * parallaxScale;
  const exitLift = farDistance * 1.1 * parallaxScale;
  const stageY = (1 - stageIn) * enterLift - exitOut * exitLift;
  const stageOpacity = clamp(stageIn * (1 - exitOut * 0.76), 0, 1);
  const stageScale = 1 - (1 - stageIn) * 0.075 * parallaxScale - exitOut * 0.045 * parallaxScale;

  // Anchor the hero's parallax to its server-rendered position at the top.
  // 首章以页面顶部的服务端首帧位置作为视差起点。
  const centerOffset =
    chapter.role === "first"
      ? -scrollY
      : chapter.top + chapter.height * 0.5 - (scrollY + viewportHeight * 0.5);
  const driftRatio =
    chapter.role === "last" && config.maxScrollY > 0 && scrollY >= config.maxScrollY - 2
      ? 0
      : clamp(centerOffset / Math.max(1, viewportHeight), -1, 1);
  const fgDrift = driftRatio * midDistance * 1.2 * parallaxScale;
  const fgStaggerLift = (farDistance * 2.15 + midDistance * 1.4) * parallaxScale;
  const foregroundY =
    (1 - fgIn) * fgStaggerLift - exitOut * (exitLift + midDistance * 0.6 * parallaxScale) + fgDrift;
  const foregroundOpacity = clamp(fgIn * (1 - exitOut * 0.8), 0, 1);
  const foregroundScale = 1 - (1 - fgIn) * 0.055 * parallaxScale - exitOut * 0.03 * parallaxScale;

  const objectY =
    (exitOut * midDistance * 1.2 -
      (1 - fgIn) * farDistance * 1.15 -
      driftRatio * farDistance * 0.85) *
    parallaxScale;
  const objectTurn = ((1 - fgIn) * -10 + exitOut * 7 - driftRatio * 2.5) * parallaxScale;

  return {
    phase: exit > 0 ? "exiting" : foregroundEnter < 1 ? "entering" : "active",
    stageOpacity,
    stageY,
    stageScale,
    foregroundOpacity,
    foregroundY,
    foregroundScale,
    objectY,
    objectTurn,
  };
}
