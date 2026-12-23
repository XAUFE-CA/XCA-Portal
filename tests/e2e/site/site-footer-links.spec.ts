import { expect, test } from "@playwright/test";
import { linkPlate, useFooterPage } from "../support/footer";
import { setThemePreference } from "../support/preferences";

test.beforeEach(async ({ page }) => {
  await useFooterPage(page);
});

test("footer links answer hover with the shared breadcrumb plate", async ({ page }) => {
  await page.goto("/about", { waitUntil: "domcontentloaded" });
  const link = page.getByRole("contentinfo").getByRole("link", { name: "MIT", exact: true });
  // The shared plate sits behind the label, is rounded, and stays invisible until hover.
  // 共享底板位于文字之后，带圆角，悬停前保持不可见。
  const rest = await linkPlate(link);
  expect(rest.opacity).toBe("0");
  expect(rest.radius).not.toBe("0px");
  await expect(link).toHaveCSS("text-decoration-line", "none");
  // The shared link grows its hit box, so the plate reaches past the glyphs.
  // 共享链接扩大命中盒，底板因此比字形更宽。
  const padding = await link.evaluate((node) => getComputedStyle(node).paddingInlineStart);
  expect(Number.parseFloat(padding)).toBeGreaterThan(0);
  // Hover reveals the plate without moving the text.
  // 悬停显示底板，且不挤动文字。
  const before = await link.boundingBox();
  await link.hover();
  await expect.poll(async () => (await linkPlate(link)).opacity).toBe("1");
  expect((await linkPlate(link)).background).not.toBe("rgba(0, 0, 0, 0)");
  const after = await link.boundingBox();
  expect(Math.abs((after?.x ?? 0) - (before?.x ?? 0))).toBeLessThan(1);
});

test("footer links press into the shared plate without fading it", async ({ page }) => {
  await page.goto("/about", { waitUntil: "domcontentloaded" });
  const link = page.getByRole("contentinfo").getByRole("link", { name: "MIT", exact: true });
  await link.hover();
  const hovered = await linkPlate(link);
  // Pressing stacks the shared wash and pulls the plate in.
  // 按下时叠加共享底色并向内收紧。
  await page.mouse.down();
  await expect.poll(async () => (await linkPlate(link)).image).toContain("gradient");
  await expect.poll(async () => (await linkPlate(link)).transform).not.toBe("none");
  // The base colour must survive the press instead of fading.
  // 底色必须在按下时保持，而不是变淡。
  expect((await linkPlate(link)).background).toBe(hovered.background);
  // Release away from the link so the test never opens the destination.
  // 移开后再抬起鼠标，避免测试真的打开目标页面。
  await page.mouse.move(0, 0);
  await page.mouse.up();
});

test("footer links show the same plate on keyboard focus", async ({ page }) => {
  await page.goto("/about", { waitUntil: "domcontentloaded" });
  // Wait until the mount-time preview notice closes so its focus restore cannot override Tab.
  // 等待挂载时弹出的预览公告关闭完成，避免焦点恢复覆盖 Tab 后的焦点。
  await expect(page.locator("html")).toHaveAttribute("data-xca-preview-dismissed", "");
  const link = page.getByRole("contentinfo").getByRole("link", { name: "MIT", exact: true });
  // Keyboard focus reveals the plate the same way hover does.
  // 键盘聚焦与悬停一样显示底板。
  await page.keyboard.press("Tab");
  await link.focus();
  await expect.poll(async () => (await linkPlate(link)).opacity).toBe("1");
});

test("footer credit links keep the row's muted ink until hover", async ({ page }) => {
  await page.goto("/about", { waitUntil: "domcontentloaded" });
  const footer = page.getByRole("contentinfo");
  const link = footer.getByRole("link", { name: "MIT", exact: true });
  // The copyright and license rows read muted, so their links start on that ink.
  // 版权与许可行读作次要墨色，链接从同一墨色起步。
  const restInk = await link.evaluate((node) => getComputedStyle(node).color);
  const rowInk = await link.evaluate((node) => {
    const row = node.parentElement;
    return row ? getComputedStyle(row).color : "";
  });
  expect(restInk).toBe(rowInk);
  // Hover lifts the label to the primary role while the plate answers.
  // 悬停时文字升为主文本色，同时显示底板。
  const expected = await page.evaluate(() => {
    const probe = document.createElement("span");
    probe.style.color = "var(--neoverse-breadcrumb-link-hover-foreground)";
    document.body.append(probe);
    const resolved = getComputedStyle(probe).color;
    probe.remove();
    return resolved;
  });
  expect(expected).not.toBe(restInk);
  await link.hover();
  await expect.poll(() => link.evaluate((node) => getComputedStyle(node).color)).toBe(expected);
});

test("footer hover plate stays visible in light and dark", async ({ page }) => {
  const plateFor = async (theme: "light" | "dark") => {
    await setThemePreference(page, theme);
    await page.goto("/about", { waitUntil: "domcontentloaded" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const link = page.getByRole("contentinfo").getByRole("link", { name: "MIT", exact: true });
    await link.hover();
    await expect.poll(async () => (await linkPlate(link)).opacity).toBe("1");
    return (await linkPlate(link)).background;
  };
  const light = await plateFor("light");
  const dark = await plateFor("dark");
  expect(light).not.toBe("rgba(0, 0, 0, 0)");
  expect(dark).not.toBe("rgba(0, 0, 0, 0)");
});
