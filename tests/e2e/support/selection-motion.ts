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
    const position = () => {
      const style = getComputedStyle(indicator);
      const base = Number.parseFloat(style.left);
      // Shared indicators travel with transform (`left` + `transform`) or CSS `translate`.
      // 共享指示器使用 left + transform 或独立 translate 属性移动，读取两者与基础偏移之和。
      const translate =
        style.transform === "none" || style.transform === ""
          ? 0
          : new DOMMatrixReadOnly(style.transform).m41;
      const offset =
        style.translate === "none" || style.translate === ""
          ? 0
          : Number.parseFloat(style.translate);
      return (
        (Number.isFinite(base) ? base : 0) + translate + (Number.isFinite(offset) ? offset : 0)
      );
    };
    const before = position();
    option.click();
    const deadline = performance.now() + 5000;
    let motion: Animation[] = [];
    while (performance.now() < deadline) {
      await new Promise(requestAnimationFrame);
      // The language fade also runs a text-fill transition on the indicator; only animations that
      // move its position describe the selection travelling, while a width-only resize does not.
      // 语言淡化同时会在选中背景上跑一条文字填充色过渡；只有改变位置的动画表示选中在移动，
      // 仅改变宽度的伸缩不算。
      motion = indicator.getAnimations().filter((animation) => {
        const effect = animation.effect;
        return (
          effect instanceof KeyframeEffect &&
          effect
            .getKeyframes()
            .some((frame) => "left" in frame || "transform" in frame || "translate" in frame)
        );
      });
      if (motion.length > 0) break;
    }
    if (motion.length === 0) throw new Error("Selection must travel instead of swapping endpoints");
    for (const animation of motion) animation.pause();
    const sample = (progress: number) => {
      for (const animation of motion) {
        animation.currentTime = Number(animation.effect?.getComputedTiming().duration) * progress;
      }
      return position();
    };
    const start = sample(0);
    const middle = sample(0.5);
    const end = sample(1);
    for (const animation of motion) animation.finish();
    await Promise.all(motion.map((animation) => animation.finished));
    if (Math.abs(start - before) > 1)
      throw new Error("Selection must start at its visible position");
    return { start, middle, end };
  }, choice);
}

export type { SelectionSample };
export { sampleInstantSelection, sampleSelectionMotion };

async function sampleInstantSelection(page: Page, choice: SelectionSample) {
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
    const centered = () => {
      const plate = indicator.getBoundingClientRect();
      const target = option.getBoundingClientRect();
      return Math.abs(plate.left + plate.width / 2 - (target.left + target.width / 2)) <= 1;
    };
    option.click();
    const deadline = performance.now() + 5000;
    while (performance.now() < deadline && !indicator.hasAttribute("data-instant")) {
      await new Promise(requestAnimationFrame);
    }
    while (performance.now() < deadline && !centered()) {
      await new Promise(requestAnimationFrame);
    }
    return {
      instant: indicator.hasAttribute("data-instant"),
      aligned: centered(),
    };
  }, choice);
}
