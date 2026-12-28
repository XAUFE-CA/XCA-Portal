import { expect, test } from "@playwright/test";
import type { App } from "vue";
import type { Router } from "vue-router";
import { installAccountFixture } from "../support/account-center";
import { acknowledgePreview, useBriefEntry } from "../support/entry";

test.beforeEach(acknowledgePreview);

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test("the mobile dock only adds the account tab for a member and keeps the shared indicator", async ({
  page,
  context,
}) => {
  const fixture = await installAccountFixture(context);
  const member = fixture.account;
  fixture.account = null;
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/about", { waitUntil: "domcontentloaded" });
  const dock = page.locator(".site-navigation--dock");
  const list = dock.locator(".site-navigation__dock");
  const tabs = list.getByRole("link");
  const publicTabs = ["门户首页", "活动中心", "创意大厅", "关于学社"];
  await expect(tabs).toHaveText(publicTabs);
  const guestWidth = (await list.boundingBox())?.width ?? 0;
  await expect(list).toBeInViewport({ ratio: 1 });

  fixture.account = member;
  const resized = await list.evaluate(async (node) => {
    const channel = new BroadcastChannel("xca-auth");
    channel.postMessage({ type: "invalidate" });
    channel.close();
    const deadline = performance.now() + 8000;
    while (performance.now() < deadline) {
      const resize = node.getAnimations().find((motion) => {
        const effect = motion.effect;
        return (
          effect instanceof KeyframeEffect && effect.getKeyframes().some((frame) => frame.width)
        );
      });
      if (resize) {
        await resize.finished;
        return true;
      }
      await new Promise(requestAnimationFrame);
    }
    return false;
  });
  expect(resized).toBe(true);
  await expect(tabs.last()).toHaveClass(/nv-appear/);
  await expect(tabs).toHaveText([...publicTabs, "个人中心"]);
  await expect(list.locator(".ui-control-surface__indicator")).toHaveAttribute(
    "data-ready",
    "true",
  );
  const geometry = await list.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const boxes = Array.from(node.querySelectorAll("a[href]"), (button) =>
      button.getBoundingClientRect(),
    );
    const widths = boxes.map((tab) => tab.width);
    return {
      width: box.width,
      tabStep: boxes[1].left - boxes[0].left,
      height: box.height,
      centered: Math.abs(box.left + box.width / 2 - innerWidth / 2) <= 1,
      bottomGap: innerHeight - box.bottom,
      equal: Math.max(...widths) - Math.min(...widths) <= 1,
      material: getComputedStyle(node).backdropFilter,
    };
  });
  expect(geometry.width).toBeGreaterThan(guestWidth);
  expect(geometry.width - guestWidth).toBeCloseTo(geometry.tabStep, 0);
  expect(geometry.height).toBeLessThanOrEqual(60);
  const icon = await tabs.first().locator("svg").boundingBox();
  expect(icon?.width).toBeGreaterThanOrEqual(20);
  expect(geometry.centered && geometry.equal).toBe(true);
  expect(geometry.bottomGap).toBeGreaterThanOrEqual(20);
  expect(geometry.material).toContain("blur(");

  await page.setViewportSize({ width: 320, height: 844 });
  await expect(list).toBeInViewport({ ratio: 1 });
  await expect(tabs.last()).toBeInViewport({ ratio: 1 });
  await tabs.last().click();
  await expect(page).toHaveURL(/\/account$/);
  await expect(tabs.last()).toHaveAttribute("aria-current", "page");
  await page.setViewportSize({ width: 768, height: 844 });
  await expect(page.locator(".site-header .site-navigation")).toBeVisible();
  await expect(dock).toHaveCount(0);
});

test("the dock clears an expanded terminal and yields to the software keyboard only when needed", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await useBriefEntry(page);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const dock = page.locator(".site-navigation--dock");
  await expect(dock).toBeVisible();
  await page.getByRole("button", { name: "展开终端" }).click();
  await expect(dock).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(dock).toBeVisible();

  const input = page.locator("#xca-command-input");
  await input.focus();
  await expect(dock).toBeVisible();
  // Simulate keyboard geometry without resizing the layout viewport.
  // 模拟键盘缩小可视视口，布局视口不变。
  await page.evaluate(() => {
    const viewport = window.visualViewport;
    if (!viewport) throw new Error("The browser should expose the visual viewport");
    Object.defineProperty(viewport, "height", { configurable: true, value: innerHeight - 260 });
    viewport.dispatchEvent(new Event("resize"));
  });
  await expect(dock).toBeHidden();
  await expect(input).toBeFocused();
  await page.evaluate(() => {
    const viewport = window.visualViewport;
    if (!viewport) throw new Error("The browser should expose the visual viewport");
    Reflect.deleteProperty(viewport, "height");
    viewport.dispatchEvent(new Event("resize"));
  });
  await expect(dock).toBeVisible();
});

test.describe("before hydration", () => {
  test.use({ javaScriptEnabled: false });

  test("reloading About keeps the mobile Dock in the first server-rendered frame", async ({
    page,
  }) => {
    await page.goto("/about", { waitUntil: "domcontentloaded" });
    await page.reload({ waitUntil: "domcontentloaded" });
    const dock = page.locator(".site-header-wrap > .site-navigation");
    await expect(dock).toHaveCSS("position", "fixed");
    await expect(dock.getByRole("link", { name: "关于学社" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    const box = await dock.boundingBox();
    expect(box?.y).toBeGreaterThan(700);
  });
});

test("the first mobile visit to About keeps the original Dock while the content loads", async ({
  page,
}) => {
  await useBriefEntry(page);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/documents/about", async (route) => {
    await pending;
    await route.continue();
  });
  try {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const dock = page.locator(".site-navigation--dock");
    await expect(dock).toBeVisible();
    const before = await dock.elementHandle();
    await dock.getByRole("link", { name: "关于学社" }).tap();
    await expect(page).toHaveURL(/\/about$/);
    await expect(dock).toBeVisible();
    await expect(page.locator("html")).not.toHaveAttribute("data-xca-route-capture");
    expect(await dock.evaluate((element, origin) => element === origin, before)).toBe(true);
    await before?.dispose();
  } finally {
    release();
  }
});

test("rapid taps interrupt loading pages without losing the live Dock", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await useBriefEntry(page);
  const release = Promise.withResolvers<void>();
  await page.route("**/api/documents/vibe", async (route) => {
    await release.promise;
    await route.continue();
  });
  await page.goto("/about", { waitUntil: "domcontentloaded" });
  const dock = page.locator(".site-navigation--dock");
  await expect(dock.locator(".ui-control-surface__indicator")).toHaveAttribute(
    "data-ready",
    "true",
  );
  const tabs = dock.getByRole("link");
  const points = await tabs.evaluateAll((items) =>
    items.map((item) => {
      const box = item.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    }),
  );
  const monitor = await dock.evaluateHandle((bar) => {
    let frame = 0;
    const missed: string[] = [];
    const sample = () => {
      const box = bar.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      if (!bar.isConnected || !bar.contains(hit) || !bar.checkVisibility({ checkOpacity: true }))
        missed.push(location.pathname);
      frame = requestAnimationFrame(sample);
    };
    sample();
    return () => {
      cancelAnimationFrame(frame);
      return missed;
    };
  });
  try {
    await tabs.nth(2).tap();
    await expect(page.locator(".vibe-hall-skeleton")).toBeVisible();
    // Raw taps do not wait for a stable target between animations.
    // 直接派发触摸，不等待上一段动画落定。
    for (const index of [1, 3, 0, 2, 1, 0]) {
      const { x, y } = points[index];
      await page.touchscreen.tap(x, y);
      await page.evaluate(() => {
        const next = Promise.withResolvers<number>();
        requestAnimationFrame(next.resolve);
        return next.promise;
      });
    }
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator(".xca-terminal-hero")).toBeVisible();
    await expect(tabs.first()).toHaveAttribute("aria-current", "page");
    await tabs.nth(3).tap();
    await expect(page).toHaveURL(/\/about$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(tabs.first()).toHaveAttribute("aria-current", "page");
    expect(await monitor.evaluate((stop) => stop())).toEqual([]);
  } finally {
    release.resolve();
    await monitor.dispose();
  }
});

test("touch-drag moves the shared Dock slider before opening the destination on release", async ({
  page,
  context,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await useBriefEntry(page);
  await page.goto("/about", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".site-navigation--dock")).toBeVisible();
  await page.evaluate(() => {
    const app = document.querySelector<HTMLElement & { __vue_app__: App }>("#__nuxt")?.__vue_app__;
    if (!app) throw new Error("Missing portal app");
    const router: Router = app.config.globalProperties.$router;
    const remove = router.beforeResolve(() => {
      remove();
      const gate = Promise.withResolvers<void>();
      document.addEventListener("release-dock-route", () => gate.resolve(), { once: true });
      document.documentElement.dataset.testDockRouteHeld = "";
      return gate.promise;
    });
  });
  const dock = page.locator(".site-navigation--dock");
  const home = dock.getByRole("link", { name: "门户首页", exact: true });
  const about = dock.getByRole("link", { name: "关于学社", exact: true });
  const indicator = dock.locator(".ui-control-surface__indicator");
  await expect(indicator).toHaveAttribute("data-ready", "true");
  const origin = await about.boundingBox();
  const target = await home.boundingBox();
  if (!origin || !target) throw new Error("Both dock tabs must be laid out");
  const startX = origin.x + origin.width / 2;
  const endX = target.x + target.width / 2;
  const y = origin.y + origin.height / 2;
  const cdp = await context.newCDPSession(page);
  const originalX = (await indicator.boundingBox())?.x ?? 0;
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: startX, y }],
  });
  for (const step of [0.2, 0.5, 0.8, 1]) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: startX + (endX - startX) * step, y }],
    });
  }
  await expect(indicator).toHaveAttribute("data-dragging", { timeout: 3000 });
  await expect
    .poll(async () => (await indicator.boundingBox())?.x ?? originalX)
    .toBeLessThan(originalX - 10);
  await expect(page).toHaveURL(/\/about$/);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  const root = page.locator("html");
  await expect(root).toHaveAttribute("data-test-dock-route-held", "");
  await expect(page).toHaveURL(/\/about$/);
  await expect(home).toHaveAttribute("aria-current", "page", { timeout: 1800 });
  await expect
    .poll(async () => (await indicator.boundingBox())?.x ?? originalX)
    .toBeLessThan(originalX - 10);
  await page.evaluate(() => document.dispatchEvent(new Event("release-dock-route")));
  await expect(page).toHaveURL(/\/$/);
  await expect(home).toHaveAttribute("aria-current", "page");
  await expect(indicator).not.toHaveAttribute("data-dragging");
});

test("long-pressing Dock content does not open a menu or select text", async ({
  page,
  context,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/about", { waitUntil: "domcontentloaded" });
  const dock = page.locator(".site-navigation--dock");
  const selected = dock.getByRole("link", { name: "关于学社", exact: true });
  await expect(selected).toBeVisible();
  const box = await selected.boundingBox();
  if (!box) throw new Error("The active tab must be laid out");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const cdp = await context.newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  // Hold beyond the portal menu's touch threshold.
  // 长按超过门户菜单的触发时间。
  await page.waitForTimeout(650);
  await expect(page.getByRole("menu")).toHaveCount(0);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });

  const state = await selected.evaluate((tab) => {
    const nativeMenu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    return {
      nativeMenuCanceled: !tab.dispatchEvent(nativeMenu),
      dockSelection: getComputedStyle(tab.closest(".site-navigation") ?? tab).userSelect,
      labelSelection: getComputedStyle(tab).userSelect,
    };
  });
  expect(state).toEqual({
    nativeMenuCanceled: true,
    dockSelection: "none",
    labelSelection: "none",
  });
  await dock.getByRole("link", { name: "门户首页", exact: true }).tap();
  await expect(page).toHaveURL(/\/$/);
});

test("the about context menu leaves the Dock clear without disabling motto selection", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 440 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/about", { waitUntil: "domcontentloaded" });
  const dock = page.locator(".site-navigation--dock");
  const motto = page.locator(".about-values__breakout-inner strong");
  await expect(motto).toBeVisible();
  await expect(dock).toBeVisible();
  await expect(motto).not.toHaveCSS("user-select", "none");
  await motto.evaluate((text) => {
    text.scrollIntoView({ block: "center", behavior: "instant" });
    const box = text.getBoundingClientRect();
    text.dispatchEvent(new MouseEvent("pointerdown", { button: 2, bubbles: true }));
    const range = document.createRange();
    range.selectNodeContents(text);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    text.dispatchEvent(
      new MouseEvent("contextmenu", {
        button: 2,
        clientX: box.left + box.width / 2,
        clientY: box.top + box.height / 2,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  const menu = page.getByRole("menu", { name: "关于学社操作", exact: true });
  await expect(menu.getByRole("menuitem", { name: "复制选中内容" })).toBeEnabled();
  await expect
    .poll(async () => {
      const panel = await menu.boundingBox();
      const bar = await dock.boundingBox();
      return panel !== null && bar !== null && panel.y + panel.height <= bar.y;
    })
    .toBe(true);
  const frames = await menu.evaluate(async (panel) => {
    const bar = document.querySelector(".site-navigation--dock");
    if (!bar) throw new Error("The Dock must stay mounted");
    const end = performance.now() + 360;
    let overlap = false;
    let dockHidden = false;
    do {
      const dockBox = bar.getBoundingClientRect();
      overlap ||= panel.getBoundingClientRect().bottom > dockBox.top + 0.5;
      dockHidden ||= dockBox.height === 0 || getComputedStyle(bar).visibility === "hidden";
      await new Promise(requestAnimationFrame);
    } while (performance.now() < end);
    return { overlap, dockHidden };
  });
  expect(frames).toEqual({ overlap: false, dockHidden: false });
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(dock).toBeVisible();
});
