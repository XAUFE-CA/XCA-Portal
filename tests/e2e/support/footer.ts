import type { Locator, Page } from "@playwright/test";
import { useBriefEntry } from "./entry";

// Keep the long tagline in one place; the footer renders it verbatim.
// 长标语只在此处维护一份，页脚按原样渲染。
export const TAGLINE_ZH =
  "也许二十年后会令你失望的，不是你曾做过的事，而是你不曾做过的。\n所以抛开绳结，驶离安全的港湾。\n乘风而行，去探索、去梦想、去发现！";
export const TAGLINE_EN =
  "Twenty years from now you will be more disappointed by the things\nthat you didn't do than by the ones you did do.\nSo throw off the bowlines. Sail away from the safe harbor.\nCatch the trade winds in your sails. Explore. Dream. Discover.";

/** Start a footer spec in the brief entry with motion reduced.
 *  让页脚用例走短入场并减少动态效果。 */
export async function useFooterPage(page: Page): Promise<void> {
  await useBriefEntry(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
}

/** Count pixels the flame actually painted; a blank canvas keeps every alpha at zero.
 *  统计火焰实际绘制的像素；空白画布的所有通道保持为零。 */
export function litPixels(canvas: Locator): Promise<number> {
  return canvas.evaluate((node) => {
    const element = node as HTMLCanvasElement;
    const context = element.getContext("2d");
    if (!context) return 0;
    const { data } = context.getImageData(0, 0, element.width, element.height);
    let lit = 0;
    for (let index = 3; index < data.length; index += 4) if (data[index] > 8) lit += 1;
    return lit;
  });
}

/** Average the lit pixels so the flame's hue can be asserted without a screenshot.
 *  统计亮起像素的平均色，使火焰色相不依赖截图也能断言。 */
export function emberTint(canvas: Locator): Promise<{ red: number; green: number; blue: number }> {
  return canvas.evaluate((node) => {
    const element = node as HTMLCanvasElement;
    const context = element.getContext("2d");
    if (!context) throw new Error("The flame canvas must expose a 2D context");
    const { data } = context.getImageData(0, 0, element.width, element.height);
    let red = 0;
    let green = 0;
    let blue = 0;
    let lit = 0;
    for (let index = 0; index < data.length; index += 4) {
      if (data[index + 3] <= 8) continue;
      red += data[index];
      green += data[index + 1];
      blue += data[index + 2];
      lit += 1;
    }
    return {
      red: red / Math.max(lit, 1),
      green: green / Math.max(lit, 1),
      blue: blue / Math.max(lit, 1),
    };
  });
}

/** Read a mark's final color in dark mode by painting it through the page's own filter.
 *  把标识按页面自身的滤镜画入画布，读取它在深色下的最终颜色。 */
export async function markWhite(page: Page, selector: string): Promise<[number, number, number]> {
  return page.evaluate(async (target) => {
    const image = document.querySelector(target);
    if (!(image instanceof HTMLImageElement)) throw new Error(`missing ${target}`);
    await image.decode();
    const filter = getComputedStyle(image).filter;
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("The mark canvas must expose a 2D context");
    if (filter !== "none") context.filter = filter;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    let red = 0;
    let green = 0;
    let blue = 0;
    let count = 0;
    for (let index = 0; index < data.length; index += 4) {
      if (data[index + 3] < 250) continue;
      red += data[index];
      green += data[index + 1];
      blue += data[index + 2];
      count += 1;
    }
    const divisor = Math.max(count, 1);
    const white: [number, number, number] = [
      Math.round(red / divisor),
      Math.round(green / divisor),
      Math.round(blue / divisor),
    ];
    return white;
  }, selector);
}

/** Read the shared breadcrumb plate painted behind a footer link.
 *  读取脚注链接背后绘制的共享面包屑底板。 */
export function linkPlate(link: Locator) {
  return link.evaluate((node) => {
    const style = getComputedStyle(node, "::after");
    return {
      opacity: style.opacity,
      radius: style.borderRadius,
      background: style.backgroundColor,
      image: style.backgroundImage,
      transform: style.transform,
    };
  });
}
