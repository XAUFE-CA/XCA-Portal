import type { GlassRenderer } from "@neoverse-ui/glass-runtime";
import {
  prefersReducedMotion,
  supportsViewTransition,
  viewTransitionAttribute,
} from "@neoverse-ui/motion";
import type { RouteLocationNormalized } from "vue-router";
import { ACCOUNT_ROUTE, SITE } from "~/config/site";
import { deferred } from "~/utils/deferred";

// A reversal inside the spatial transition's lifetime would replay the page just left as the
// incoming snapshot; the short post-settle window covers a tap that lands after the fade ends.
// 在空间过渡时长内反向导航会把刚离开的页面当作进入快照重放；落定后（快照结束起算）的短窗口
// 覆盖淡出刚结束时的点击。
const QUICK_REVERSAL_WINDOW_MS = 1000;
const PAGE_SELECTOR = ".site-main";
const CAPTURE_ATTRIBUTE = "data-xca-route-capture";
const HEADER_RESIZE_TARGETS =
  ".site-header__brand, .site-navigation [data-neoverse-size-motion], .site-preference-group:first-child [data-neoverse-size-motion], .site-menu > button";
type ActiveRouteCapture = {
  transition: ViewTransition;
  navigation: RouteLocationNormalized | undefined;
};
let samplingOwner: ViewTransition | undefined;

// Chrome can resample the live header glass as white while it captures the incoming route
// snapshot; an in-flight language width animation keeps the glass repainting and makes that
// frame likely. Pause only the backdrop sampling before that capture, then restore the live
// sample once the snapshot is painted. The shared fallback keeps the plane opaque meanwhile.
// Chrome 在截取进入路由快照时可能把实时页头玻璃重新采样为一帧白色；语言宽度动画进行中会持续
// 重绘玻璃，使这一帧更容易出现。只在该次截取开始前暂停背景采样，快照绘制完成后恢复实时采样；
// 暂停期间使用共享回退底面保持不透明。
function headerIsResizing(): boolean {
  return [...document.querySelectorAll<HTMLElement>(HEADER_RESIZE_TARGETS)].some((element) =>
    element
      .getAnimations()
      .some(
        (animation) =>
          typeof KeyframeEffect !== "undefined" &&
          animation.effect instanceof KeyframeEffect &&
          animation.effect.getKeyframes().some((frame) => "width" in frame),
      ),
  );
}

// Keep the opaque fallback through the frame that paints the incoming snapshot; sampling
// resumes immediately afterwards, and the navigation itself keeps the live glass.
// 暂停需覆盖进入快照绘制的那一帧；随后立即恢复采样，导航过程保持实时玻璃。
function resumeHeaderGlassAfterPaint(resume: () => void): void {
  requestAnimationFrame(() => requestAnimationFrame(resume));
}

function headerMorphAnimations(): Animation[] {
  const header = document.querySelector<HTMLElement>(".site-header");
  if (!header) return [];
  return header
    .getAnimations()
    .filter(
      (animation) =>
        animation instanceof CSSTransition &&
        (animation.transitionProperty === "width" || animation.transitionProperty === "transform"),
    );
}

// Wait for both the incoming snapshot paint and any floating-header return morph to settle,
// then restore live header glass and its WebGL edge rim without waiting for the full route fade.
// 等待进入快照绘制与悬浮顶栏归位形变都完成后立即恢复实时页头玻璃与 WebGL 边缘，
// 不再拖到整段路由淡出结束。
function waitForHeaderMorph(onSettle: () => void): void {
  const animations = headerMorphAnimations();
  if (animations.length === 0) {
    onSettle();
    return;
  }
  void Promise.all(animations.map((animation) => animation.finished.catch(() => undefined))).then(
    onSettle,
  );
}

function resumeHeaderGlassAfterCapture(
  transition: ViewTransition,
  resume: () => void,
  waitForMorph: boolean,
  onMorphSettled?: () => void,
): void {
  let settled = false;
  const finish = (restoreEdge: boolean) => {
    if (settled) return;
    settled = true;
    resume();
    if (restoreEdge) onMorphSettled?.();
  };
  void transition.ready.then(
    () => {
      resumeHeaderGlassAfterPaint(() => {
        if (waitForMorph) waitForHeaderMorph(() => finish(true));
        else finish(false);
      });
    },
    () => finish(false),
  );
  void transition.finished.then(
    () => finish(false),
    () => finish(false),
  );
}
const SNAPSHOT_PROPERTIES = {
  top: "--xca-route-snapshot-top",
  width: "--xca-route-snapshot-width",
  height: "--xca-route-snapshot-height",
  offset: "--xca-route-snapshot-offset",
} as const;

// The named page is taller than the viewport, so the group's default geometry carries the
// scroll offset and slides both snapshots during the fade. Pin that geometry to the capture
// box and move the incoming snapshot back to its own top; each side then stays still.
// 命名页面高于视口，默认分组几何会携带滚动偏移，使两张快照在淡出期间一起滑动。把分组
// 固定到截取时的盒模型，再把进入快照移回自身顶部，两侧画面便保持静止。
type RouteGlass = Pick<GlassRenderer, "suspend" | "resume"> | undefined;

function syncSnapshotGeometry(root: HTMLElement, source: DOMRect, target: DOMRect): void {
  const offset = target.top - source.top;
  if (root.getAttribute(CAPTURE_ATTRIBUTE) !== "pinned") {
    // At the page top the native group already fits. Writing inherited geometry on
    // the root would invalidate the entire live page for no visible change.
    // 页顶直接沿用原生分组，避免改写根节点的继承变量触发整页样式重算。
    if (offset === 0 && window.scrollY === 0) return;
    root.setAttribute(CAPTURE_ATTRIBUTE, "pinned");
    root.style.setProperty(SNAPSHOT_PROPERTIES.top, `${source.top}px`);
    root.style.setProperty(SNAPSHOT_PROPERTIES.width, `${source.width}px`);
    root.style.setProperty(SNAPSHOT_PROPERTIES.height, `${source.height}px`);
  }
  root.style.setProperty(SNAPSHOT_PROPERTIES.offset, `${offset}px`);
}

function keepRouteSnapshotsStill(
  transition: ViewTransition,
  isCurrent: () => boolean,
  onSettle: () => void,
  glass: RouteGlass,
  suspendHeaderGlass: boolean,
): void {
  const root = document.documentElement;
  const page = document.querySelector<HTMLElement>(PAGE_SELECTOR);
  const sourceRect = page?.getBoundingClientRect();
  // Suspend all WebGL edge passes while a floating header morphs back to top so resize ticks
  // do not stall the transition; a stationary header keeps its live edge rim.
  // 悬浮顶栏归位期间暂停整页 WebGL 边缘渲染，避免宽度过渡逐帧重绘卡顿；静止顶栏保留实时边缘。
  if (suspendHeaderGlass) glass?.suspend();
  else glass?.suspend({ exclude: page });
  root.setAttribute(viewTransitionAttribute, "");
  let syncFrame = 0;
  let listening = false;
  let retired = false;
  const syncOffset = () => {
    syncFrame = 0;
    if (!isCurrent() || !sourceRect) return;
    const target = document.querySelector<HTMLElement>(PAGE_SELECTOR);
    if (!target) return;
    syncSnapshotGeometry(root, sourceRect, target.getBoundingClientRect());
  };
  const onScroll = () => {
    if (syncFrame === 0) syncFrame = requestAnimationFrame(syncOffset);
  };
  const retire = () => {
    if (retired) return;
    retired = true;
    if (syncFrame !== 0) cancelAnimationFrame(syncFrame);
    syncFrame = 0;
    if (listening) window.removeEventListener("scroll", onScroll);
    listening = false;
    onSettle();
    if (!isCurrent()) return;
    // The snapshot tree can outlive `finished` by a compositor frame. Dropping the pinned
    // geometry or the transition name in that frame snaps the old capture back to the
    // unscrolled page top, so retire the capture only after two settled frames.
    // 快照树可能比 finished 多存活一个合成帧。在该帧移除固定几何或过渡名会把旧快照弹回
    // 未滚动页顶，因此等两个稳定帧后再回收截取。
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (!isCurrent()) return;
        root.removeAttribute(viewTransitionAttribute);
        root.removeAttribute(CAPTURE_ATTRIBUTE);
        for (const property of Object.values(SNAPSHOT_PROPERTIES))
          root.style.removeProperty(property);
        glass?.resume();
      });
    });
  };
  if (sourceRect) {
    root.setAttribute(CAPTURE_ATTRIBUTE, "");
    // The header settles from its floating to its expanded height after the route commits;
    // follow the live page top so the incoming snapshot never jumps when the capture ends.
    // 路由提交后页头会从悬浮高度回到展开高度；跟随实时页顶，使快照结束时不会突然跳动。
    void transition.ready.then(
      () => {
        if (!isCurrent()) return;
        syncOffset();
        window.addEventListener("scroll", onScroll, { passive: true });
        listening = true;
      },
      () => undefined,
    );
  }
  // A canceled capture can reject ready while its route update never finishes.
  // 已取消的快照可能使 ready 失败，而路由更新始终无法结束。
  void transition.ready.catch(retire);
  void transition.finished.then(retire, retire);
}

function headerIsFloating(): boolean {
  return document.querySelector(".site-header-wrap--floating") !== null;
}

function headerIsMorphing(): boolean {
  return headerMorphAnimations().length > 0;
}

function pauseHeaderForTransition(
  active: ViewTransition | undefined,
  waitForMorph: boolean,
  glass: RouteGlass,
  isCurrent: () => boolean,
): void {
  // Resolve immediately before the incoming snapshot is taken, not after its promise resolves.
  // 在进入快照截取前立即暂停，而不是等其 Promise 解析后才切换。
  if (!active) return;
  const header = document.querySelector<HTMLElement>(".site-header");
  if (!header) return;
  samplingOwner = active;
  header.dataset.neoverseGlassSampling = "paused";
  const resume = () => {
    if (samplingOwner !== active) return;
    samplingOwner = undefined;
    delete header.dataset.neoverseGlassSampling;
  };
  resumeHeaderGlassAfterCapture(active, resume, waitForMorph, () => {
    if (!isCurrent()) return;
    const page = document.querySelector<HTMLElement>(PAGE_SELECTOR);
    if (page) glass?.suspend({ exclude: page });
  });
}

// The persistent main element supplies a live incoming image. Capture it before
// committing the tab so the browser never holds the indicator still for page mount.
// 常驻正文容器提供实时进入画面。先完成截取再提交标签，避免挂载页面时冻结滑块。
function useTabCapture(canCapture: (to: RouteLocationNormalized) => boolean) {
  const nuxtApp = useNuxtApp();
  const router = useRouter();
  let pending: { to: RouteLocationNormalized; painted: Promise<number> } | undefined;

  router.beforeResolve(async (to) => {
    if (pending?.to !== to) return;
    const { painted } = pending;
    pending = undefined;
    await painted;
    if (!canCapture(to) || document.hidden || prefersReducedMotion()) return;
    // Keep the old image opaque until page:finish. Otherwise the live image
    // briefly shows the same page twice, with the incoming rise offset.
    // 正文挂载前保持旧图不透明，否则上浮中的实时画面会与旧页错位重叠。
    const transition = document.startViewTransition(() => {
      if (canCapture(to)) document.documentElement.setAttribute(CAPTURE_ATTRIBUTE, "waiting");
    });
    await nuxtApp.callHook("page:view-transition:start", transition);
    // A skip releases the guard too; Vue Router decides whether this request is still current.
    // 跳过截取时也要释放守卫，由 Vue Router 判断本次导航是否仍有效。
    await transition.ready.catch(() => undefined);
  });

  return (to: RouteLocationNormalized) => {
    if (
      !canCapture(to) ||
      to.meta.viewTransition === false ||
      !supportsViewTransition() ||
      document.hidden ||
      prefersReducedMotion()
    )
      return;
    // Load the route normally while UiTabs measures and paints the selection.
    // UiTabs 测量并绘制选中底板时，路由组件照常并行加载。
    to.meta.viewTransition = false;
    const painted = deferred<number>();
    requestAnimationFrame(() => requestAnimationFrame(painted.resolve));
    pending = { to, painted: painted.promise };
  };
}

function watchSettledOrigin(
  transition: ViewTransition,
  isCurrent: () => boolean,
  origin: string | undefined,
  refresh: (origin: string) => void,
): void {
  // The reversal window starts where the fade ends, not at route commit.
  // 反向窗口从淡出结束起算而非路由提交。
  void transition.finished.then(
    () => {
      if (isCurrent() && origin !== undefined) refresh(origin);
    },
    () => undefined,
  );
}

// Clipping a document snapshot does not prevent its capture phase from blocking Dock taps.
// 裁剪快照并不能阻止截取阶段吞掉 Dock 点按，主栏目改用各页面的局部入场动画。
const dockDestinations = new Set<string>([
  ACCOUNT_ROUTE,
  ...SITE.navigation.map(({ route }) => SITE.routes[route]),
]);

function isQuickReversal(last: RouteChange | undefined, target: string): boolean {
  return (
    last !== undefined &&
    target === last.from &&
    performance.now() - last.at <= QUICK_REVERSAL_WINDOW_MS
  );
}

type RouteChange = { from: string; at: number };

function capturePolicy(
  to: RouteLocationNormalized,
  from: RouteLocationNormalized,
  active: ActiveRouteCapture | undefined,
  last: RouteChange | undefined,
) {
  if (dockDestinations.has(to.path) && document.querySelector(".site-navigation--dock")) {
    return "suppress";
  }
  if (to.fullPath === from.fullPath) return "same";
  // A quick reversal would replay the outgoing page over the destination.
  // 快速折返时截取快照会让离开的页面在目的页上重放。
  return active || isQuickReversal(last, to.fullPath) ? "suppress" : "capture";
}

// Both Nuxt and live tab captures share the spatial timing and a single owner.
// Nuxt 和实时标签过渡共用空间动效节奏，只有最新快照能回收标记。
export default defineNuxtPlugin((nuxtApp) => {
  let active: ActiveRouteCapture | undefined;
  let currentNavigation: RouteLocationNormalized | undefined;
  let currentOrigin: string | undefined;
  let lastRouteChange: RouteChange | undefined;
  let captureSequence = 0;
  let captureNeedsGlass = false;
  let captureHeaderMorphing = false;
  const router = useRouter();

  const applyHeaderGlassPause = () => {
    if (!captureNeedsGlass) return;
    captureNeedsGlass = false;
    const transition = active?.transition;
    const sequence = captureSequence;
    pauseHeaderForTransition(
      transition,
      captureHeaderMorphing,
      nuxtApp.$glassRenderer as RouteGlass,
      () => active?.transition === transition && sequence === captureSequence,
    );
  };

  router.beforeEach((to, from) => {
    currentNavigation = to;
    currentOrigin = from.fullPath;
    const policy = capturePolicy(to, from, active, lastRouteChange);
    if (policy === "capture") {
      captureHeaderMorphing = headerIsFloating() || headerIsMorphing();
      captureNeedsGlass = captureHeaderMorphing || headerIsResizing();
      return;
    }
    if (policy !== "same") {
      captureNeedsGlass = false;
      captureHeaderMorphing = false;
      // Opt out before Nuxt calls startViewTransition, including on history traversal.
      // 在 Nuxt 发起快照之前退出，浏览器前进、后退也走同一路径。
      to.meta.viewTransition = false;
    }
    active?.transition.skipTransition();
  });

  router.afterEach((to, from, failure) => {
    if (failure) {
      if (active?.navigation === to) active.transition.skipTransition();
      if (currentNavigation !== to) return;
      captureNeedsGlass = false;
      captureHeaderMorphing = false;
    }
    if (failure || from.matched.length === 0 || to.fullPath === from.fullPath) return;
    // Pause floating-header backdrop sampling as soon as the destination commits so no frame
    // paints a transparent glass bar over the clipped View Transition backdrop.
    // 目标路由提交时立即暂停悬浮顶栏背景采样，避免裁剪后的视图过渡背景上出现透明闪烁帧。
    if (captureHeaderMorphing && active) applyHeaderGlassPause();
    // Only settled client navigations set the reversal origin; a canceled one never arrived.
    // 只有落定的客户端导航记录反向起点；被取消的导航从未到达。
    lastRouteChange = { from: from.fullPath, at: performance.now() };
  });

  nuxtApp.hook("page:finish", () => {
    if (active?.navigation !== router.currentRoute.value) return;
    const root = document.documentElement;
    if (root.getAttribute(CAPTURE_ATTRIBUTE) === "waiting")
      root.setAttribute(CAPTURE_ATTRIBUTE, "");
    applyHeaderGlassPause();
  });
  nuxtApp.hook("app:error", () => active?.transition.skipTransition());

  nuxtApp.hook("page:view-transition:start", (transition) => {
    active = { transition, navigation: currentNavigation };
    const sequence = ++captureSequence;
    const origin = currentOrigin;
    const refreshOrigin = (settled: string) => {
      if (lastRouteChange?.from === settled)
        lastRouteChange = { from: settled, at: performance.now() };
    };
    const clearActive = () => {
      if (active?.transition !== transition) return;
      active = undefined;
      captureHeaderMorphing = false;
    };
    const isCurrent = () => sequence === captureSequence;
    watchSettledOrigin(transition, isCurrent, origin, refreshOrigin);
    keepRouteSnapshotsStill(
      transition,
      isCurrent,
      clearActive,
      nuxtApp.$glassRenderer as RouteGlass,
      captureHeaderMorphing,
    );
  });
  return {
    provide: {
      routeHasSnapshot: () => !!active && active.navigation === currentNavigation,
      prepareTabTransition: useTabCapture(
        (to) => to === currentNavigation && !captureNeedsGlass && window.scrollY === 0,
      ),
    },
  };
});
