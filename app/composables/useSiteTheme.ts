import type { GlassRenderer } from "@neoverse-ui/glass-runtime";
import {
  animateAppearanceChange,
  type PageTransitionOrigin,
  stopAppearanceTransition,
} from "@neoverse-ui/motion";
import { getOverlayPhase, waitForOverlayExit } from "@neoverse-ui/overlay-runtime";
import { nextTick } from "vue";

export type SiteTheme = "light" | "dark" | "system";
export interface SetThemeOptions {
  animate?: boolean;
  origin?: PageTransitionOrigin;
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

    const commit = (closed: boolean) => {
      if (version !== request) return;
      let origin = options.origin;
      if (origin instanceof Element && !isVisibleOrigin(origin)) origin = undefined;
      // Only a still-visible segment can reveal the theme through a retained popover.
      // 浮层保持打开时，只有仍可见的分段按钮可以作为主题揭示原点。
      if (!closed && !(origin instanceof Element)) {
        commitImmediate(apply, $glassRenderer);
        return;
      }
      origin ??= defaultThemeOrigin();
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
          kind: "theme-reveal",
          // Route and activity snapshot names are disabled during appearance motion.
          // 外观动效期间，路由正文和活动页分区均停用快照名称。
          hasNamedElements: false,
          origin,
          document,
          theme: {
            current: () => resolvePalette(root.dataset.theme),
            next: resolvePalette(value),
          },
        },
      );
    };

    if (getOverlayPhase(document) === "closed") commit(true);
    else void waitForOverlayExit(document).then((phase) => commit(phase === "closed"));
  }

  return { theme, setTheme };
}
