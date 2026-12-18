import { createGlassRenderer } from "@neoverse-ui/glass-runtime";
import { type WatchStopHandle, watch } from "vue";

export default defineNuxtPlugin((nuxtApp) => {
  const renderer = createGlassRenderer();
  const { currentRoute } = useRouter();
  let stop: WatchStopHandle | undefined;
  let disposed = false;
  const dispose = () => {
    disposed = true;
    stop?.();
    renderer.destroy();
  };
  onNuxtReady(() => {
    if (disposed) return;
    // On dense pages, let Neoverse paint rims with their controls rather than tracking
    // every field and table cell on a viewport-fixed canvas during native scrolling.
    // 控件密集的页面由 Neoverse 在控件本层绘制边缘，原生滚动时无需在固定画布上逐个追踪表单和单元格。
    stop = watch(
      () => currentRoute.value.meta.glassEdgePass,
      (pass) => {
        if (pass === "css") renderer.destroy();
        else renderer.mount();
      },
      { immediate: true },
    );
  });
  nuxtApp.vueApp.onUnmount(dispose);
  if (import.meta.hot) import.meta.hot.dispose(dispose);
  return { provide: { glassRenderer: renderer } };
});
