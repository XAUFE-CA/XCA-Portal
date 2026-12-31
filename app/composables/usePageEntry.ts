import { presenceTransitionName } from "@neoverse-ui/motion";

// Only animate locally when the incoming page has no route snapshot.
// 仅在目标页面没有路由快照时播放局部入场动效。
export function usePageEntry() {
  const nuxtApp = useNuxtApp();
  return import.meta.client && !nuxtApp.isHydrating && !nuxtApp.$routeHasSnapshot();
}

// Bind the props together because Vue SSR wraps an explicit :appear in an inert template even when false.
// 统一绑定过渡属性，避免 Vue 服务端渲染把显式声明 :appear 的内容包进不显示的模板，即使值为 false。
export function usePageTransition(allow?: () => boolean) {
  return { name: presenceTransitionName, appear: usePageEntry() && (!allow || allow()) };
}
