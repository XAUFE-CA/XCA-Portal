import { expect, test } from "@playwright/test";
import {
  openContextMenuAt as openAt,
  contextMenuPanel as panel,
  useContextMenuPage,
} from "../support/context-menu";

test.beforeEach(async ({ page }) => {
  await useContextMenuPage(page);
});

test("terminal menu switches the background through a submenu and the appearance command", async ({
  page,
}) => {
  await openAt(page, page.locator(".xca-terminal-anchor"));
  const backgroundRow = panel(page).getByRole("menuitem", { name: "切换终端背景" });
  await expect(backgroundRow).toHaveAttribute("aria-haspopup", "menu");
  await backgroundRow.click();

  const submenu = page.locator(".ui-context-menu__submenu:visible");
  const radio = submenu.getByRole("menuitemradio", { name: "纯净" });
  await expect(radio).toHaveAttribute("aria-checked", "false");
  await radio.click();

  await openAt(page, page.locator(".xca-terminal-anchor"));
  await panel(page).getByRole("menuitem", { name: "切换终端背景" }).click();
  await expect(
    page.locator(".ui-context-menu__submenu:visible").getByRole("menuitemradio", { name: "纯净" }),
  ).toHaveAttribute("aria-checked", "true");
});

test("terminal-specific rows stay in one group above site actions and preferences", async ({
  page,
}) => {
  await openAt(page, page.locator(".xca-terminal-anchor"));
  const labels = await panel(page).locator(".ui-context-menu__item").allTextContents();
  const group = [
    "复制选中内容",
    "粘贴",
    "复制最后一条命令",
    "清屏",
    "清除命令历史",
    "切换终端背景",
    "展开终端",
  ];
  const indices = group.map((label) => labels.findIndex((text) => text.startsWith(label)));
  // Consecutive indices mean no separator splits the control-specific group.
  // 连续索引说明没有分隔线拆开控件专属分组。
  expect(indices).toEqual([0, 1, 2, 3, 4, 5, 6]);
  const site = labels.findIndex((text) => text.startsWith("重播入场动画"));
  const preferences = labels.findIndex((text) => text.startsWith("切换主题"));
  const native = labels.findIndex((text) => text.startsWith("显示原生菜单"));
  expect(site).toBeGreaterThan(indices.at(-1) ?? -1);
  expect(preferences).toBeGreaterThan(site);
  expect(native).toBeGreaterThan(preferences);
});

test("the panel and its submenu keep the browser menu out", async ({ page }) => {
  const prevented = await page.evaluateHandle(() => {
    const events: MouseEvent[] = [];
    // Observe dispatch in capture, then read cancellation after the menu has handled the gesture.
    // 捕获阶段记录事件，等菜单处理完手势后再读取默认行为是否已取消。
    document.addEventListener(
      "contextmenu",
      (event) => {
        if (event.target instanceof Element && event.target.closest('[role="menu"]'))
          events.push(event);
      },
      true,
    );
    return () => events.map((event) => event.defaultPrevented);
  });

  await openAt(page, page.locator(".xca-terminal-anchor"));
  const row = panel(page).getByRole("menuitem", { name: "清屏" });
  let box = await row.boundingBox();
  if (box === null) throw new Error("Menu row must be laid out");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: "right" });
  await expect(panel(page)).toBeVisible();

  await panel(page).getByRole("menuitem", { name: "切换主题" }).click();
  const submenuRow = page
    .locator(".ui-context-menu__submenu:visible")
    .getByRole("menuitemradio")
    .first();
  box = await submenuRow.boundingBox();
  if (box === null) throw new Error("Submenu row must be laid out");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: "right" });
  await expect(page.locator(".ui-context-menu__submenu:visible")).toBeVisible();

  expect(await prevented.evaluate((read) => read())).toEqual([true, true]);
});

test("right-clicking another region never returns focus to the previous menu owner", async ({
  page,
}) => {
  const tab = page.locator(".site-navigation").getByRole("tab").first();
  await tab.focus();
  await page.keyboard.press("Shift+F10");
  const navigation = page.getByRole("menu", { name: "导航操作" });
  await expect(navigation.getByRole("menuitem").first()).toBeFocused();
  const returns = await tab.evaluateHandle((button) => {
    let count = 0;
    button.addEventListener("focus", () => count++);
    return () => count;
  });
  const heading = page.locator(".xca-terminal-hero__heading");
  await heading.click({ button: "right", position: { x: 8, y: 8 } });
  const title = page.getByRole("menu", { name: "标题操作" });
  await expect(title.getByRole("menuitem").first()).toBeFocused();
  await expect(navigation).toBeHidden();
  expect(await returns.evaluate((read) => read())).toBe(0);
});

test("both menu levels stay above the mobile Dock in a short viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 510 });
  const dock = page.locator(".site-navigation--dock");
  await expect(dock).toBeVisible();
  await openAt(page, page.locator(".xca-terminal-anchor"));
  const terminal = page.getByRole("menu", { name: "终端操作" });
  await terminal.getByRole("menuitem", { name: "切换主题" }).click();
  const themes = page.getByRole("menu", { name: "切换主题" });
  await expect(themes.getByRole("menuitemradio", { name: "深色" })).toBeInViewport();
  const bar = await dock.boundingBox();
  if (!bar) throw new Error("The mobile Dock must be laid out");
  for (const menu of [terminal, themes]) {
    const box = await menu.boundingBox();
    if (!box) throw new Error("Both menu levels must be visible");
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(bar.y);
  }
});

test("terminal and about menus carry the shared theme and language rows", async ({ page }) => {
  await openAt(page, page.locator(".xca-terminal-anchor"));
  const themeRow = panel(page).getByRole("menuitem", { name: "切换主题" });
  await expect(themeRow).toHaveAttribute("aria-haspopup", "menu");
  await expect(panel(page).getByRole("menuitem", { name: "切换语言" })).toHaveAttribute(
    "aria-haspopup",
    "menu",
  );

  await themeRow.click();
  const themeMenu = page.locator(".ui-context-menu__submenu:visible");
  await expect(themeMenu.getByRole("menuitemradio", { name: "系统" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await themeMenu.getByRole("menuitemradio", { name: "深色" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  await page.goto("/about", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".about-card")).toBeVisible();
  await openAt(page, page.locator(".about-page"));
  await expect(panel(page)).toHaveAttribute("aria-label", "关于学社操作");
  const aboutTheme = panel(page).getByRole("menuitem", { name: "切换主题" });
  await expect(aboutTheme).toHaveAttribute("aria-haspopup", "menu");
  await aboutTheme.click();
  await expect(
    page.locator(".ui-context-menu__submenu:visible").getByRole("menuitemradio", { name: "深色" }),
  ).toHaveAttribute("aria-checked", "true");
});
