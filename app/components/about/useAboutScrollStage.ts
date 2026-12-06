import {
  motionDistances,
  resolveMotionDistance,
  resolveMotionEasing,
  viewTransitionAttribute,
} from "@neoverse-ui/motion";
import { onBeforeUnmount, type Ref, ref, watch } from "vue";
import {
  type ChapterMetrics,
  type ChapterMotionFrame,
  evaluateChapterMotion,
  resolveActiveChapterIndex,
  resolveParallaxScale,
  type ScrollMotionConfig,
} from "./about-scroll-math";

type FrameValue = Exclude<keyof ChapterMotionFrame, "phase">;
type PlaneProperty = readonly [FrameValue, string, string, number];

interface BoundPlane {
  element: HTMLElement;
  properties: readonly PlaneProperty[];
  values: string[];
}

interface BoundChapter {
  anchor: HTMLElement;
  banner: HTMLElement | null;
  planes: BoundPlane[];
  metrics: ChapterMetrics;
  phase?: ChapterMotionFrame["phase"];
  plateau: number;
}

const stageProperties: readonly PlaneProperty[] = [
  ["stageOpacity", "--about-layer-opacity", "", 3],
  ["stageY", "--about-layer-y", "px", 1],
  ["stageScale", "--about-layer-scale", "", 4],
];
const foregroundProperties: readonly PlaneProperty[] = [
  ["foregroundOpacity", "--about-layer-opacity", "", 3],
  ["foregroundY", "--about-layer-y", "px", 1],
  ["foregroundScale", "--about-layer-scale", "", 4],
];
const numeralProperties = foregroundProperties.slice(0, 2);
const markProperties: readonly PlaneProperty[] = [
  ["foregroundOpacity", "--about-layer-opacity", "", 3],
  ["objectY", "--about-layer-y", "px", 1],
  ["objectTurn", "--about-layer-turn", "deg", 2],
];

const planeSelector = "[data-about-depth]";

function bindPlanes(root: HTMLElement) {
  return Array.from(root.querySelectorAll<HTMLElement>(planeSelector), (element): BoundPlane => {
    const depth = element.dataset.aboutDepth;
    const properties =
      depth === "stage"
        ? stageProperties
        : depth === "foreground"
          ? foregroundProperties
          : element.classList.contains("about-values__mark")
            ? markProperties
            : numeralProperties;
    return { element, properties, values: [] };
  });
}

// Non-inheriting properties keep prose, links and icons out of scroll-frame style invalidation.
// 非继承属性只更新绘制层，避免滚动时重新计算正文、链接与图标的样式。
function applyFrame(chapter: BoundChapter, frame?: ChapterMotionFrame) {
  const phase = frame?.phase ?? "active";
  if (chapter.phase !== phase) {
    chapter.phase = phase;
    chapter.anchor.dataset.aboutPhase = phase;
  }
  if (!frame) return;
  for (const { element, properties, values } of chapter.planes) {
    let index = 0;
    for (const [key, property, unit, digits] of properties) {
      const raw = frame[key];
      const value = (Math.abs(raw) < 0.0005 ? 0 : raw).toFixed(digits) + unit;
      if (values[index] !== value) {
        values[index] = value;
        element.style.setProperty(property, value);
      }
      index += 1;
    }
  }
}

function readChapterMetrics(chapter: BoundChapter, scrollY: number): ChapterMetrics {
  const top = (chapter.banner ?? chapter.anchor).getBoundingClientRect().top + scrollY;
  const bottom = chapter.anchor.getBoundingClientRect().bottom + scrollY;
  return { top, height: Math.max(1, bottom - top), role: chapter.metrics.role };
}

function discoverChapters(container: HTMLElement): BoundChapter[] {
  const anchors = [...container.querySelectorAll<HTMLElement>("[data-about-chapter]")];
  const banner = container.querySelector<HTMLElement>(".about-hero-banner-stage");
  return anchors.map((anchor, index) => ({
    planes: [...bindPlanes(anchor), ...(index === 0 && banner ? bindPlanes(banner) : [])],
    plateau: 0,
    anchor,
    banner: index === 0 ? banner : null,
    metrics: {
      top: 0,
      height: 1,
      role: index === 0 ? "first" : index === anchors.length - 1 ? "last" : "middle",
    },
  }));
}

function sameChapterNodes(previous: readonly BoundChapter[], next: readonly BoundChapter[]) {
  return (
    previous.length === next.length &&
    previous.every((chapter, index) => {
      const candidate = next[index];
      return (
        chapter.anchor === candidate?.anchor &&
        chapter.banner === candidate.banner &&
        chapter.planes.length === candidate.planes.length &&
        chapter.planes.every(({ element }, plane) => element === candidate.planes[plane]?.element)
      );
    })
  );
}

function readMotionTokens(container: HTMLElement) {
  return {
    midDistance: resolveMotionDistance(motionDistances.mid, container),
    farDistance: resolveMotionDistance(motionDistances.far, container),
    easing: resolveMotionEasing("--neoverse-motion-easing-symmetric", container),
  };
}

function observeTransitionFinish(onFinish: () => void): (() => void) | undefined {
  const root = document.documentElement;
  if (!root.hasAttribute(viewTransitionAttribute) || typeof MutationObserver === "undefined") {
    return undefined;
  }
  const observer = new MutationObserver(() => {
    if (root.hasAttribute(viewTransitionAttribute)) return;
    observer.disconnect();
    onFinish();
  });
  observer.observe(root, { attributes: true, attributeFilter: [viewTransitionAttribute] });
  return () => observer.disconnect();
}

function settledPlateau({ top, height, role }: ChapterMetrics, config: ScrollMotionConfig) {
  const { viewportHeight, scrollY, maxScrollY } = config;
  // All ramps and parallax are clamped here, including when scrolling jumps to an endpoint.
  // 这些范围内的渐变与视差都已钳制；即使直接滚到端点，也会写入对应终值。
  if (scrollY < Math.min(top, maxScrollY) - 1.5 * viewportHeight) return -1;
  if (role !== "last" && scrollY > top + height + 0.5 * viewportHeight) return 1;
  return 0;
}

function observeStageResize(
  observer: ResizeObserver,
  container: HTMLElement,
  chapters: readonly BoundChapter[],
) {
  observer.disconnect();
  observer.observe(container);
  for (const { anchor, banner } of chapters) {
    observer.observe(anchor);
    if (banner) observer.observe(banner);
  }
}

function observeChapterPlanes(container: HTMLElement, syncChapters: () => void) {
  const selector = `[data-about-chapter], .about-hero-banner-stage, ${planeSelector}`;
  const includesChapter = (nodes: NodeList) => {
    for (const node of nodes) {
      if (node instanceof Element && (node.matches(selector) || node.querySelector(selector))) {
        return true;
      }
    }
    return false;
  };
  const observer = new MutationObserver((records) => {
    if (
      records.some(
        ({ addedNodes, removedNodes }) =>
          includesChapter(addedNodes) || includesChapter(removedNodes),
      )
    ) {
      syncChapters();
    }
  });
  observer.observe(container, { childList: true, subtree: true });
  return observer;
}

function mountScrollStage(container: HTMLElement, onActiveChange: (index: number) => void) {
  let chapters: BoundChapter[] = [];
  let chapterMetrics: ChapterMetrics[] = [];
  let frameId = 0;
  const config = {
    ...readMotionTokens(container),
    scrollY: 0,
    maxScrollY: 0,
    viewportHeight: 0,
    parallaxScale: 1,
  };
  const reducedQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

  const paint = () => {
    if (!chapters.length) return;
    config.scrollY = window.scrollY;
    const reduced = reducedQuery.matches;
    for (const chapter of chapters) {
      if (reduced) {
        chapter.plateau = 0;
        applyFrame(chapter);
        continue;
      }
      const plateau = settledPlateau(chapter.metrics, config);
      if (plateau !== 0 && plateau === chapter.plateau) continue;
      chapter.plateau = plateau;
      applyFrame(chapter, evaluateChapterMotion(chapter.metrics, config));
    }
    onActiveChange(
      resolveActiveChapterIndex(
        chapterMetrics,
        config.scrollY,
        config.viewportHeight,
        config.maxScrollY,
      ),
    );
  };
  const measure = () => {
    if (!chapters.length) return;
    const scrollY = window.scrollY;
    config.viewportHeight = window.innerHeight;
    config.maxScrollY = Math.max(0, document.documentElement.scrollHeight - config.viewportHeight);
    config.parallaxScale = resolveParallaxScale(window.innerWidth);
    chapterMetrics = chapters.map((chapter) => {
      chapter.plateau = 0;
      chapter.metrics = readChapterMetrics(chapter, scrollY);
      return chapter.metrics;
    });
  };
  const scheduleMeasure = () => {
    if (frameId !== 0) return;
    frameId = window.requestAnimationFrame(() => {
      frameId = 0;
      measure();
      paint();
    });
  };
  // Scroll events run before frame callbacks: the queued glass pass reads the new geometry.
  // 滚动事件早于帧回调，已排队的玻璃绘制可采样更新后的几何。
  const handleScroll = () => {
    if (frameId === 0) paint();
  };
  const handleResize = () => {
    Object.assign(config, readMotionTokens(container));
    scheduleMeasure();
  };
  const resizeObserver = new ResizeObserver(scheduleMeasure);
  const syncChapters = () => {
    const discovered = discoverChapters(container);
    if (sameChapterNodes(chapters, discovered)) return;
    // Paint the replacement stage before its first frame, not a frame after the skeleton leaves.
    // 骨架被替换时立即绘制正文章节的首帧，不等到下一帧。
    const replacesChapter = chapters.some(({ anchor }) => !container.contains(anchor));
    chapters = discovered;
    observeStageResize(resizeObserver, container, chapters);
    if (replacesChapter || chapterMetrics.length === 0) {
      if (frameId !== 0) window.cancelAnimationFrame(frameId);
      frameId = 0;
      measure();
      paint();
    } else scheduleMeasure();
  };

  reducedQuery.addEventListener("change", paint);
  window.addEventListener("scroll", handleScroll, { passive: true });
  window.addEventListener("resize", handleResize, { passive: true });
  const chapterObserver = observeChapterPlanes(container, syncChapters);
  const stopTransitionWatch = observeTransitionFinish(scheduleMeasure);
  syncChapters();

  return () => {
    if (frameId !== 0) window.cancelAnimationFrame(frameId);
    window.removeEventListener("scroll", handleScroll);
    window.removeEventListener("resize", handleResize);
    reducedQuery.removeEventListener("change", paint);
    resizeObserver.disconnect();
    chapterObserver.disconnect();
    stopTransitionWatch?.();
  };
}

// One coalesced paint loop tracks async MDC chapters and keeps the TOC rail synced on scroll.
// 统一合并帧循环追踪异步挂载的 MDC 章节，并在滚动时同步右侧目录与各章景深状态。
export function useAboutScrollStage(root: Ref<HTMLElement | undefined>) {
  const activeIndex = ref(0);
  let stopStage: (() => void) | undefined;

  const setup = () => {
    stopStage?.();
    stopStage = undefined;
    const container = root.value;
    if (typeof window === "undefined" || !container) return;
    stopStage = mountScrollStage(container, (index) => {
      activeIndex.value = index;
    });
  };

  watch(root, setup, {
    flush: "post",
    immediate: true,
  });
  onBeforeUnmount(() => {
    stopStage?.();
    stopStage = undefined;
  });
  return { activeIndex };
}
