import { expect, type Locator, type Page, test } from "@playwright/test";
import { acknowledgePreview } from "../support/entry";

test.beforeEach(acknowledgePreview);
test.use({ reducedMotion: "reduce" });

test("a broken replacement cannot silently submit an old cover or an empty selection", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/showcase/submit");
  await expect(page.locator("html")).toHaveClass(/\bui-scrollbar-target\b/);
  const form = page.getByRole("form", { name: "作品信息" });
  const file = form.locator('input[type="file"]');
  const submit = form.getByRole("button", { name: "提交作品" });
  const preview = page.getByRole("complementary", { name: "展示预览" }).getByRole("img");
  await file.setInputFiles("tests/e2e/support/project-thumbnail.png");
  await expect(preview).toHaveJSProperty("naturalWidth", 16);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await form.locator(".cover-picker img").click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "复制图片", exact: true })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "复制图片链接" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await file.setInputFiles({
    name: "broken.png",
    mimeType: "image/png",
    buffer: Buffer.from("not a PNG"),
  });
  const clear = form.getByRole("button", { name: "清除选择" });
  await expect(clear).toBeVisible();
  await expect(submit).toBeDisabled();
  await clear.press("Enter");
  await expect(submit).toBeEnabled();
  await expect(preview).toHaveCount(0);
  await file.setInputFiles("tests/e2e/support/project-thumbnail.png");
  await expect(preview).toHaveJSProperty("naturalWidth", 16);
  await form.getByRole("button", { name: "移除封面" }).press("Enter");
  await expect(preview).toHaveCount(0);
  await expect(submit).toBeEnabled();
});

async function checkCatalogueRatios(page: Page, target: Locator) {
  for (const [width, ratio] of [
    [1440, 8 / 3],
    [390, 16 / 9],
  ]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() =>
        target.evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          return bounds.width / bounds.height;
        }),
      )
      .toBeCloseTo(ratio, 2);
  }
}

test("older static covers keep the catalogue crop but open uncropped in details", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const request = indexedDB.open("xca-vibe-review", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("projects", { keyPath: "project.id" }).add({
        saved: 1,
        project: {
          id: crypto.randomUUID(),
          name: "Legacy",
          author: "Reviewer",
          category: "web",
          description: "Legacy project cover",
          tags: [],
          thumbnail: "/vibe-thumbnails/pixel-prompt.svg",
        },
      });
    };
    request.onsuccess = () => request.result.close();
  });
  const download = Promise.withResolvers<void>();
  await page.route("**/vibe-thumbnails/pixel-prompt.svg", async (route) => {
    await download.promise;
    await route.continue();
  });
  await page.goto("/showcase", { waitUntil: "domcontentloaded" });
  const open = page.getByRole("button", { name: "查看 Legacy 的作品详情" });
  const cover = open.locator("img");
  const placeholder = open.locator(".cover-skeleton");
  try {
    await open.scrollIntoViewIfNeeded();
    await expect(cover).toHaveAttribute("src", "/vibe-thumbnails/pixel-prompt.svg");
    await expect(placeholder).toBeVisible();
    await expect(cover).toBeHidden();
    await checkCatalogueRatios(page, placeholder);
    await open.press("Enter");
    await expect(
      page.getByRole("dialog", { name: "Legacy" }).locator(".cover-skeleton"),
    ).toBeVisible();
  } finally {
    download.resolve();
  }
  const dialog = page.getByRole("dialog", { name: "Legacy" });
  const detail = dialog.getByRole("img");
  await expect(detail).toHaveAccessibleName("“Legacy”的作品封面");
  await expect(detail).toHaveCSS("object-fit", "contain");
  await expect(dialog.locator(".cover-skeleton")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(placeholder).toHaveCount(0);
  await expect(cover).toBeVisible();
  await expect(cover).toHaveCSS("object-fit", "cover");
  await checkCatalogueRatios(page, cover);
});
