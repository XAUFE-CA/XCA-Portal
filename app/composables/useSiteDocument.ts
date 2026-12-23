import { defaultMaterial, materialAttribute } from "@neoverse-ui/tokens";

// Nuxt renders either app.vue or error.vue, never one inside the other.
// Nuxt 分别渲染 app.vue 和 error.vue，两者不互相嵌套。
export function useSiteDocument() {
  const { locale, t } = useSiteLocale();
  const { theme } = useSiteTheme();
  // Only register the initial theme here; interactive changes apply inside the view transition.
  // 此处仅注册首屏主题，交互切换由视图过渡内部应用。
  if (import.meta.server) useHead({ htmlAttrs: { "data-theme": theme.value } });
  useHead(() => ({ htmlAttrs: { lang: locale.value, [materialAttribute]: defaultMaterial } }));
  return { locale, t };
}
