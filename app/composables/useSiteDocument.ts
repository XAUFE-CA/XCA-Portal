import { defaultMaterial, materialAttribute } from "@neoverse-ui/tokens";
import { onMounted, onUnmounted, ref } from "vue";

// Nuxt renders either app.vue or error.vue, never one inside the other.
// Nuxt 分别渲染 app.vue 和 error.vue，两者不互相嵌套。
export function useSiteDocument() {
  const { locale, t } = useSiteLocale();
  const { theme } = useSiteTheme();
  // Only register the initial theme here; interactive changes apply inside the view transition.
  // 此处仅注册首屏主题，交互切换由视图过渡内部应用。
  if (import.meta.server) useHead({ htmlAttrs: { "data-theme": theme.value } });
  useHead(() => ({ htmlAttrs: { lang: locale.value, [materialAttribute]: defaultMaterial } }));

  // Tint browser chrome from the painted canvas, not the pending theme during a reveal.
  // 浏览器工具栏跟随实际绘制的画布色，不提前切到尚未生效的主题。
  const canvas = ref<string>();
  useHead(() => ({ meta: canvas.value ? [{ name: "theme-color", content: canvas.value }] : [] }));
  let dispose: (() => void) | undefined;
  onMounted(() => {
    const root = document.documentElement;
    const system = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => {
      canvas.value = getComputedStyle(root).backgroundColor;
    };
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributeFilter: ["data-theme"] });
    system.addEventListener("change", sync);
    sync();
    dispose = () => {
      observer.disconnect();
      system.removeEventListener("change", sync);
    };
  });
  onUnmounted(() => dispose?.());
  return { locale, t };
}
