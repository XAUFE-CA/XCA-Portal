import type { GlassRenderer } from "@neoverse-ui/glass-runtime";
import { animateAppearanceChange, stopAppearanceTransition } from "@neoverse-ui/motion";
import { nextTick } from "vue";
import { hasOpenTopLayerSurface, waitForTopLayerClose } from "~/utils/top-layer";

export type SiteTheme = "light" | "dark" | "system";
export interface SetThemeOptions {
  animate?: boolean;
  origin?: Element;
  /** A pointer anchor keeps a menu's own location as the reveal origin after its panel closes. */
  point?: { x: number; y: number };
}

/** The shared Aurora Glass renderer repaints its edge for the new palette. */
type Glass = Pick<GlassRenderer, "refresh"> | undefined;

const COOKIE_KEY = "xca-theme";
const THEME_ORIGIN_SELECTOR = "[data-xca-theme-origin]";

// Client document only; all callers (header and terminal) share interruption state.
// 仅限客户端文档。所有调用方（页头与终端）共享中断状态。
let request = 0;

/** Fall back to the header's current theme segment so menu and terminal changes spread too. */
function isVisibleOrigin(element: Element | null | undefined): element is Element {
  if (!element?.isConnected) return false;
  const box = element.getBoundingClientRect();
  return box.width > 0 && box.height > 0;
}

function visibleOrigin(selector: string): Element | undefined {
  const element = document.querySelector<HTMLElement>(selector);
  return isVisibleOrigin(element) ? element : undefined;
}

function defaultThemeOrigin(): Element | undefined {
  return (
    visibleOrigin(`${THEME_ORIGIN_SELECTOR} [role=radio][aria-checked='true']`) ??
    visibleOrigin(THEME_ORIGIN_SELECTOR) ??
    visibleOrigin("[data-xca-theme-anchor]")
  );
}

/** The capture reads the origin's rect synchronously; this detached 1px anchor carries a pointer. */
function pointOrigin(point: { x: number; y: number }): HTMLElement {
  const origin = document.createElement("span");
  origin.setAttribute("aria-hidden", "true");
  origin.style.cssText = `position:fixed;left:${point.x - 0.5}px;top:${point.y - 0.5}px;width:1px;height:1px;pointer-events:none;`;
  document.body.append(origin);
  return origin;
}

function resolvePalette(mode: string | undefined): "light" | "dark" {
  if (mode === "light" || mode === "dark") return mode;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function commitImmediate(apply: () => void, glass: Glass): void {
  stopAppearanceTransition(document);
  apply();
  glass?.refresh();
}

export function useSiteTheme() {
  const saved = useCookie<string>(COOKIE_KEY, { sameSite: "lax", maxAge: 60 * 60 * 24 * 365 });
  const theme = useState<SiteTheme>(COOKIE_KEY, () =>
    saved.value === "light" || saved.value === "dark" ? saved.value : "system",
  );
  const { $glassRenderer } = useNuxtApp();

  function setTheme(value: SiteTheme, options: SetThemeOptions = {}) {
    // Command services read the selected mode synchronously after setTheme.
    // 命令服务在 setTheme 之后同步读取所选模式。
    theme.value = value;
    saved.value = value;
    if (!import.meta.client) return;

    const root = document.documentElement;
    const version = ++request;
    const apply = () => {
      if (version !== request) return;
      if (root.dataset.theme !== value) root.dataset.theme = value;
    };

    if (options.animate === false) {
      commitImmediate(apply, $glassRenderer);
      return;
    }

    const startTransition = () => {
      if (version !== request) return;
      const next = resolvePalette(value);
      // During a reveal the DOM already uses the incoming palette. Let Neoverse-UI
      // retarget that same snapshot instead of mistaking the live palette for a settled one.
      // 揭示期间 DOM 已使用新色板；让共享动效继续使用同一快照，不视为已落定。
      const revealing = root.getAttribute("data-neoverse-appearance-motion")?.startsWith("theme-");
      if (!revealing && resolvePalette(root.dataset.theme) === next) {
        apply();
        return;
      }
      // A compact popover may unmount its clicked segment as it closes; use the persistent
      // menu anchor instead of handing the capture a detached or zero-sized origin.
      // 紧凑浮层关闭时可能一并卸载被点的分段；此时改用常驻菜单锚点，
      // 而不是把已脱离或尺寸为零的节点交给截取。
      const settledOrigin = isVisibleOrigin(options.origin) ? options.origin : undefined;
      // A menu row closes with its own panel before this capture starts. Anchor the reveal at
      // the point that opened the menu instead of the header segment in the top-right corner.
      // 菜单行随所在面板先关闭，本次截取才启动；用打开菜单的指针位置作为揭示原点，
      // 而不是退回右上角的页头分段。
      const proxy =
        settledOrigin === undefined && options.point ? pointOrigin(options.point) : undefined;
      const origin = settledOrigin ?? proxy ?? defaultThemeOrigin();
      void animateAppearanceChange(
        async () => {
          if (version !== request) return;
          apply();
          await nextTick();
          // Refresh the shared WebGL Aurora Glass edge in the incoming live view.
          // 在进入的实时视图中刷新共享 WebGL 极光玻璃边缘。
          $glassRenderer?.refresh();
        },
        {
          kind: origin ? "theme-reveal" : "theme-fade",
          origin,
          document,
          theme: {
            current: () => resolvePalette(root.dataset.theme),
            next,
          },
        },
      ).finally(() => proxy?.remove());
    };

    // An open surface in the native top layer cannot sample the page behind it, so the capture
    // has to wait for it. A menu row closes its own panel in the same tick as it commits this
    // preference, so that panel is still open here; a kept-open surface animates only when the
    // chosen control itself is still visible, and otherwise commits at once to keep its glass.
    // 原生顶层中打开的表面上无法采样其背后的页面，因此截取必须等它离开。菜单行在提交本偏好的
    // 同一时刻关闭自身面板，此刻它仍然打开；保持打开的表面只有在所选控件仍可见时才播放揭示，
    // 否则直接提交以保留其玻璃。
    if (!hasOpenTopLayerSurface()) {
      startTransition();
      return;
    }
    void waitForTopLayerClose().then((closed) => {
      if (version !== request) return;
      if (closed || isVisibleOrigin(options.origin)) startTransition();
      else commitImmediate(apply, $glassRenderer);
    });
  }

  return { theme, setTheme };
}
