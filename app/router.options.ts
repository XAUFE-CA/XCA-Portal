import type { RouterConfig } from "@nuxt/schema";
import { START_LOCATION } from "vue-router";

function hashScrollOffset(hash: string): number {
  const target = document.getElementById(hash.slice(1));
  if (!target) return 0;
  return (
    (Number.parseFloat(getComputedStyle(target).scrollMarginTop) || 0) +
    (Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0)
  );
}

// Cross-page transitions jump to the target scroll offset immediately instead of running a
// smooth scroll across the View Transition while the header is returning to the top.
// 跨页切换立即定位目标滚动位置，避免在视图过渡与顶栏归位期间触发持续数十帧的平滑滚动。
export default {
  scrollBehavior(to, from, savedPosition) {
    const nuxtApp = useNuxtApp();
    const router = useRouter();
    if (from === START_LOCATION && !savedPosition && !to.hash) return false;
    if (to.path.replace(/\/$/, "") === from.path.replace(/\/$/, "")) {
      if (from.hash && !to.hash) return savedPosition ?? { left: 0, top: 0 };
      if (to.hash) return { el: to.hash, top: hashScrollOffset(to.hash) };
      return false;
    }
    const scrollToTop =
      typeof to.meta.scrollToTop === "function"
        ? to.meta.scrollToTop(to, from)
        : to.meta.scrollToTop;
    if (scrollToTop === false) return false;

    const destination = () => {
      if (savedPosition) return { ...savedPosition, behavior: "instant" as const };
      if (to.hash) {
        return { el: to.hash, top: hashScrollOffset(to.hash), behavior: "instant" as const };
      }
      return { left: 0, top: 0, behavior: "instant" as const };
    };
    if (from === START_LOCATION) return destination();

    return new Promise((resolve) => {
      const doScroll = () => {
        requestAnimationFrame(() => {
          if (router.currentRoute.value.fullPath !== to.fullPath) {
            resolve(false);
            return;
          }
          resolve(destination());
        });
      };
      nuxtApp.hooks.hookOnce("page:loading:end", () => {
        const pending = (nuxtApp as { "~transitionPromise"?: Promise<unknown> })[
          "~transitionPromise"
        ];
        if (pending) void pending.then(doScroll);
        else doScroll();
      });
    });
  },
} satisfies RouterConfig;
