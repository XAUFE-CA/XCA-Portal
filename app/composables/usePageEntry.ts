// Only animate locally when the incoming page has no route snapshot.
// 仅在目标页面没有路由快照时播放局部入场动效。
export function usePageEntry() {
  const nuxtApp = useNuxtApp();
  return import.meta.client && !nuxtApp.isHydrating && !nuxtApp.$routeHasSnapshot();
}
