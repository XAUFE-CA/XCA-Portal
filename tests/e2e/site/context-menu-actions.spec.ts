import { expect, test } from "@playwright/test";
import {
  openContextMenuAt as openAt,
  contextMenuPanel as panel,
  useContextMenuPage,
} from "../support/context-menu";

test("repeating a confirmation renews the visible toast without interrupting it", async ({
  page,
  context,
}) => {
  await page.clock.install();
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await useContextMenuPage(page);
  const status = page.getByRole("status").filter({ hasText: "已复制到剪贴板" });
  const copyTitle = async () => {
    await page.evaluate(() => navigator.clipboard.writeText(""));
    await openAt(page, page.locator(".xca-terminal-hero__heading"));
    await panel(page).getByRole("menuitem", { name: "复制标题" }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("XCA Portal");
    await expect(status).toBeVisible();
  };

  await copyTitle();
  const original = await status.elementHandle();
  await page.clock.fastForward(2400);
  await copyTitle();
  // Cross the first dismissal deadline but leave the repeated confirmation time to be read.
  // 越过第一次提示的关闭时限，重复提示仍应保留阅读时间。
  await page.clock.fastForward(2000);
  await expect(status).toBeVisible();
  expect(await status.evaluate((node, previous) => node === previous, original)).toBe(true);
  await page.clock.fastForward(2200);
  await expect(status).toBeHidden();
});

test("replay from the title menu starts and exits the CA animation", async ({ page }) => {
  await useContextMenuPage(page);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args) {
      return args[0] === "webgl2" ? null : Reflect.apply(getContext, this, args);
    } as typeof getContext;
  });
  await openAt(page, page.locator(".xca-terminal-hero__heading"));
  await expect(panel(page)).toHaveAttribute("aria-label", "标题操作");
  await panel(page).getByRole("menuitem", { name: "重播入场动画" }).click();
  await expect(panel(page)).toBeHidden();
  await expect(page.locator('.xca-ca-intro[data-intro-scene="flat"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".xca-terminal-hero--intro")).toHaveCount(0);
  await expect(page.locator("#xca-command-input")).toBeEnabled();
});

test.describe("touch clipboard actions", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test.beforeEach(async ({ page }) => {
    await useContextMenuPage(page);
  });

  for (const availability of ["missing", "blocked", "denied"] as const) {
    test(`tapping Copy Title with ${availability} clipboard access reports the real result`, async ({
      page,
      context,
    }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.evaluate((mode) => {
        if (mode === "missing") {
          Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
        } else {
          Object.defineProperty(navigator.clipboard, "writeText", {
            value: () => Promise.reject(new DOMException("Write blocked", "NotAllowedError")),
          });
        }
        if (mode === "denied") {
          Object.defineProperty(document, "execCommand", { value: () => false });
        }
      }, availability);

      await openAt(page, page.locator(".xca-terminal-hero__heading"));
      await panel(page).getByRole("menuitem", { name: "复制标题" }).tap();
      const feedback = page.locator(".ui-toast__message:visible");
      if (availability === "denied") {
        await expect(feedback).toHaveText("无法自动复制，请使用浏览器的复制功能");
        return;
      }
      await expect(feedback).toHaveText("已复制到剪贴板");
      const copied = await page.evaluate(() => {
        Reflect.deleteProperty(navigator, "clipboard");
        return navigator.clipboard.readText();
      });
      expect(copied).toBe("XCA Portal");
    });
  }

  test("image copy starts on tap before the image bytes arrive", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const { promise, resolve } = Promise.withResolvers<void>();
    await page.route("**/brand/ca-mark.svg", async (route) => {
      if (route.request().resourceType() === "fetch") await promise;
      await route.continue();
    });
    await page.evaluate(() => {
      const write = navigator.clipboard.write.bind(navigator.clipboard);
      navigator.clipboard.write = (items) => {
        document.documentElement.dataset.imageClipboard = "writing";
        return write(items);
      };
    });

    try {
      const logo = page.locator(".site-footer__mark");
      await logo.scrollIntoViewIfNeeded();
      await openAt(page, logo);
      await panel(page).getByRole("menuitem", { name: "复制图片", exact: true }).tap();
      await expect(page.locator("html")).toHaveAttribute("data-image-clipboard", "writing");
    } finally {
      resolve();
    }
    await expect(page.locator(".ui-toast__message:visible")).toHaveText("图片已复制");
    expect(await page.evaluate(async () => (await navigator.clipboard.read())[0]?.types)).toContain(
      "image/png",
    );
  });
});
