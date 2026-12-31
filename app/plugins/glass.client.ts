import { createGlassRenderer, type GlassRenderer } from "@neoverse-ui/glass-runtime";

// Wheel ticks and scripted scrolling can each emit scrollend between two frames.
// 滚轮和脚本滚动都可能在相邻帧之间触发 scrollend，等滚动停稳再统一重绘。
const SCROLL_IDLE_MS = 120;

function documentGlass(renderer: GlassRenderer): GlassRenderer {
  let capturing = false;
  let timer: number;
  let panels: NodeListOf<HTMLElement> | undefined;

  function restorePanels() {
    if (!panels) return;
    window.clearTimeout(timer);
    for (const panel of panels) delete panel.dataset.neoverseGlassSampling;
    panels = undefined;
  }

  function settle() {
    restorePanels();
    renderer.resume();
  }

  function onScroll() {
    if (capturing) return;
    if (panels) {
      window.clearTimeout(timer);
    } else {
      // Keep the live header blur, but don't resample an entire table or project each edge.
      // 顶栏保留实时模糊，滚动时不重复采样整张表格，也不逐帧投影各控件的边缘。
      renderer.suspend();
      panels = document.querySelectorAll<HTMLElement>(
        ".site-main :is(.admin-panel, .activity-panel):has(table):not([data-neoverse-glass-sampling])",
      );
      for (const panel of panels) panel.dataset.neoverseGlassSampling = "paused";
    }
    timer = window.setTimeout(settle, SCROLL_IDLE_MS);
  }

  // CSS panels can already scroll before Nuxt's idle callback mounts WebGL.
  // 面板的 CSS 早于空闲时才挂载的 WebGL 生效，首次滚动也要暂停采样。
  window.addEventListener("scroll", onScroll, { passive: true });
  return {
    mount: () => renderer.mount(),
    refresh(force) {
      if (!panels) renderer.refresh(force);
    },
    suspend(options) {
      // A route capture takes ownership until its own snapshots have retired.
      // 路由截取接管暂停状态，滚动结束不能提前恢复尚未回收的快照。
      capturing = true;
      restorePanels();
      renderer.suspend(options);
    },
    resume() {
      capturing = false;
      renderer.resume();
    },
    destroy() {
      window.removeEventListener("scroll", onScroll);
      restorePanels();
      renderer.destroy();
    },
  };
}

export default defineNuxtPlugin((nuxtApp) => {
  const renderer = documentGlass(createGlassRenderer());
  let disposed = false;
  const dispose = () => {
    disposed = true;
    renderer.destroy();
  };
  onNuxtReady(() => {
    // One shared edge renderer per document; the CSS material is the fallback.
    // 每个文档共用一个边缘渲染器。CSS 材质作为回退。
    if (!disposed) renderer.mount();
  });
  nuxtApp.vueApp.onUnmount(dispose);
  if (import.meta.hot) import.meta.hot.dispose(dispose);
  return { provide: { glassRenderer: renderer } };
});
