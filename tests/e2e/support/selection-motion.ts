import type { Page } from "@playwright/test";

type SelectionSample = { selector: string; label: string };

async function sampleSelectionMotion(page: Page, choice: SelectionSample) {
  return page.evaluate(async ({ selector, label }) => {
    const indicator = document.querySelector<HTMLElement>(selector);
    const option = [
      ...document.querySelectorAll<HTMLElement>(
        ".site-header a, .site-header [role=radio], .site-header [role=tab]",
      ),
    ].find(
      (element) => (element.getAttribute("aria-label") ?? element.textContent)?.trim() === label,
    );
    if (!indicator || !option) throw new Error("The selection indicator and option are required");
    // Shared selections stretch as they travel and can serialize translate as calc().
    // 共享底板移动时会伸缩，translate 也可能是 calc()，直接测量相对轨道的可见中心。
    const track = indicator.parentElement;
    if (!track) throw new Error("The selection track is required");
    const position = (element: HTMLElement) => {
      const box = element.getBoundingClientRect();
      return box.left + box.width / 2 - track.getBoundingClientRect().left;
    };
    // Hydration can still be centering the initial plate when the control is ready.
    // 控件就绪时初始底板可能还在居中，只跟踪本次选择新启动的动画。
    const existing = indicator.getAnimations();
    const before = position(indicator);
    // Catch the live thumb as its destination changes, before a slow frame can finish the glide.
    // 在实时滑块更新目标位置时捕获动效，避免慢帧错过整段滑动。
    const { promise, resolve } = Promise.withResolvers<Animation[]>();
    const observer = new MutationObserver(() => {
      // The language fade also runs a text-fill transition on the indicator; only animations that
      // move its position describe the selection travelling, while a width-only resize does not.
      // 语言淡化同时会在选中背景上跑一条文字填充色过渡；只有改变位置的动画表示选中在移动，
      // 仅改变宽度的伸缩不算。
      const moving = indicator.getAnimations().filter((animation) => {
        if (existing.includes(animation)) return false;
        const effect = animation.effect;
        return (
          effect instanceof KeyframeEffect &&
          effect
            .getKeyframes()
            .some((frame) => "left" in frame || "transform" in frame || "translate" in frame)
        );
      });
      if (moving.length > 0) resolve(moving);
    });
    observer.observe(indicator, { attributeFilter: ["style"] });
    const timer = window.setTimeout(() => resolve([]), 5000);
    option.click();
    const motion = await promise;
    window.clearTimeout(timer);
    observer.disconnect();
    if (motion.length === 0) throw new Error("Selection must travel instead of swapping endpoints");
    for (const animation of motion) animation.pause();
    const sample = (progress: number) => {
      for (const animation of motion) {
        animation.currentTime = Number(animation.effect?.getComputedTiming().duration) * progress;
      }
      return position(indicator);
    };
    const start = sample(0);
    const middle = sample(0.5);
    const root = document.documentElement;
    const liveTheme =
      root.getAttribute("data-neoverse-appearance-motion") === "theme-reveal" &&
      root.hasAttribute("data-neoverse-appearance-live") &&
      root.hasAttribute("data-neoverse-appearance-cutout");
    const end = sample(1);
    const target = position(option);
    for (const animation of motion) animation.finish();
    await Promise.all(motion.map((animation) => animation.finished));
    if (Math.abs(start - before) > 1)
      throw new Error("Selection must start at its visible position");
    return { start, middle, end, target, liveTheme };
  }, choice);
}

export type { SelectionSample };
export { sampleSelectionMotion };
