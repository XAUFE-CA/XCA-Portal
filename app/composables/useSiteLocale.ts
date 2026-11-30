import { animateAppearanceChange, stopAppearanceTransition } from "@neoverse-ui/motion";
import { nextTick } from "vue";
import { createTranslator, isSiteLocale, type SiteLocale } from "~/i18n";
import { hasOpenTopLayerSurface, waitForTopLayerClose } from "~/utils/top-layer";

let request = 0;
let pending: SiteLocale | undefined;

export function useSiteLocale() {
  // The cookie is available during SSR, so reloads render the selected language immediately.
  // Cookie 在 SSR 期间可用，因此刷新后立即渲染所选语言。
  const saved = useCookie<string>("xca-locale", { sameSite: "lax", maxAge: 60 * 60 * 24 * 365 });
  const locale = useState<SiteLocale>("xca-locale", () =>
    isSiteLocale(saved.value) ? saved.value : "zh-CN",
  );
  const t = createTranslator(() => locale.value);
  const { $glassRenderer } = useNuxtApp();

  function setLocale(value: string) {
    if (!isSiteLocale(value) || value === (pending ?? locale.value)) return;
    saved.value = value;
    if (!import.meta.client) {
      locale.value = value;
      return;
    }

    const version = ++request;
    pending = value;
    const apply = () => {
      if (version !== request) return;
      pending = undefined;
      locale.value = value;
    };

    const startTransition = () => {
      if (version !== request) return;
      void animateAppearanceChange(
        async () => {
          if (version !== request) return;
          apply();
          await nextTick();
          // Refresh glass bounds after localized labels resize controls under the live view.
          // 文本替换更新控件尺寸后刷新实时视图中的玻璃边缘。
          $glassRenderer?.refresh();
        },
        { kind: "locale", document },
      ).finally(() => {
        if (version === request) pending = undefined;
      });
    };

    if (!hasOpenTopLayerSurface()) {
      startTransition();
      return;
    }
    void waitForTopLayerClose().then((closed) => {
      if (version !== request) return;
      if (closed) startTransition();
      else {
        stopAppearanceTransition(document);
        apply();
        $glassRenderer?.refresh();
      }
    });
  }

  return { locale, t, setLocale };
}
