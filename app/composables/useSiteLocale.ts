import { animateAppearanceChange, stopAppearanceTransition } from "@neoverse-ui/motion";
import { getOverlayPhase, waitForOverlayExit } from "@neoverse-ui/overlay-runtime";
import { nextTick } from "vue";
import { createTranslator, isSiteLocale, type SiteLocale } from "~/i18n";

// Only the latest browser selection may commit after snapshot or top-layer handoff.
// 等待快照或顶层交接时，只提交浏览器中最后一次选择。
let pending: { value: SiteLocale } | undefined;

export function useSiteLocale() {
  // The cookie is available during SSR, so reloads render the selected language immediately.
  // Cookie 在 SSR 期间可用，因此刷新后立即渲染所选语言。
  const saved = useCookie<string>("xca-locale", { sameSite: "lax", maxAge: 60 * 60 * 24 * 365 });
  const locale = useState<SiteLocale>("xca-locale", () =>
    isSiteLocale(saved.value) ? saved.value : "zh-CN",
  );
  const selectedLocale = useState<SiteLocale>("xca-selected-locale", () => locale.value);
  const t = createTranslator(() => locale.value);
  const { $glassRenderer } = useNuxtApp();

  function setLocale(value: string) {
    if (!isSiteLocale(value) || value === selectedLocale.value) return;
    selectedLocale.value = value;
    saved.value = value;
    if (import.meta.server) {
      locale.value = value;
      return;
    }

    const choice = { value };
    pending = choice;
    const update = async () => {
      if (pending !== choice) return;
      pending = undefined;
      locale.value = value;
      document.documentElement.lang = value;
      await nextTick();
      // Repaint the shared WebGL glass canvas after capture unhides it so header rims never blank.
      // 截取解除画布隐藏后立即重绘共享 WebGL 玻璃边缘，避免顶栏边缘在语言切换期间发空。
      $glassRenderer?.refresh();
    };
    const commit = (animate: boolean) => {
      if (pending !== choice) return;
      if (!animate || locale.value === value) {
        stopAppearanceTransition(document);
        void update();
      } else {
        void animateAppearanceChange(update, {
          kind: "locale",
          document,
          // Only the root is named during appearance motion, including on the activity page.
          // 外观动效期间只有根节点保留快照名称，活动页也遵循此规则。
          hasNamedElements: false,
        });
      }
    };
    // A kept-open popover cannot sample glass through a document snapshot.
    // 持续打开的浮层无法透过文档快照采样玻璃背景。
    if (getOverlayPhase(document) === "closed") commit(true);
    else void waitForOverlayExit(document).then((phase) => commit(phase === "closed"));
  }

  return { locale, selectedLocale, t, setLocale };
}
