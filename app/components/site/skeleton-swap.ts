import { nextTick } from "vue";

// Vue's duration timer can expire before the compositor starts. Read both layers after the DOM
// update and let the actual fade finish or cancel. Reduced motion has no fade to wait for.
// 合成器启动前 Vue 的时长计时器就可能到期。等两层 DOM 更新后跟随实际动画结束或取消，
// 减少动态效果时没有动画，直接完成切换。
export async function finishSkeletonFade(element: Element, done: () => void) {
  await nextTick();
  const fade = element
    .getAnimations()
    .find(
      (animation) =>
        animation instanceof CSSAnimation && animation.animationName === "skeleton-fade",
    );
  if (fade) await fade.finished.catch(() => undefined);
  done();
}

const animated = {
  name: "skeleton-swap",
  onEnter: finishSkeletonFade,
  onLeave: finishSkeletonFade,
};
const instant = { css: false };

export function skeletonSwap(enabled = true) {
  return enabled ? animated : instant;
}
