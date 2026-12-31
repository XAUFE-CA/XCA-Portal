import { expect, type Locator, type Page } from "@playwright/test";

export async function expectSingleBackdrop(card: Locator) {
  await expect(card).toHaveCSS("backdrop-filter", /blur\(/);
  const descendants = card.locator("*");
  const nested = await descendants.evaluateAll((nodes) =>
    nodes.some((node) => getComputedStyle(node).backdropFilter !== "none"),
  );
  expect(nested).toBe(false);
}

export async function sampleRegionBrightness(
  page: Page,
  clip: { x: number; y: number; width: number; height: number },
) {
  const png = (await page.screenshot({ clip })).toString("base64");
  return page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (byte) => byte.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const ctx = new OffscreenCanvas(1, 1).getContext("2d");
    if (!ctx) throw new Error("A 2D canvas is required to read painted pixels");
    ctx.drawImage(image, 0, 0, 1, 1);
    const [r = 0, g = 0, b = 0] = ctx.getImageData(0, 0, 1, 1).data;
    return (r + g + b) / 3;
  }, png);
}
