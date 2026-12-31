import { expect, type Page, test } from "@playwright/test";
import { useBriefEntry } from "../support/entry";

test.beforeEach(async ({ page }) => {
  await useBriefEntry(page);
});

function headerRadius(page: Page) {
  return page.evaluate(() => {
    const header = document.querySelector(".site-header");
    if (!header) throw new Error("The site header is required to read its radius");
    return getComputedStyle(header).borderRadius;
  });
}

async function expectCapsule(page: Page) {
  const header = page.locator(".site-header");
  await expect(header).toHaveCSS("border-radius", await rootValue(page, "--neoverse-radius-pill"));
  await header.evaluate(async (element) => {
    const transitions = element.getAnimations().filter((motion) => motion instanceof CSSTransition);
    await Promise.all(transitions.map((motion) => motion.finished));
  });
  if (await page.evaluate(() => CSS.supports("corner-shape", "round"))) {
    await expect(header).toHaveCSS("corner-shape", /^(round|superellipse\(1\))$/);
  }
}

function rootValue(page: Page, property: string) {
  return page.evaluate(
    (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim(),
    property,
  );
}

async function makeScrollable(page: Page) {
  await page.evaluate(() => {
    const spacer = document.createElement("div");
    spacer.style.height = "1600px";
    document.querySelector(".site-main")?.append(spacer);
  });
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollHeight - document.documentElement.clientHeight,
      ),
    )
    .toBeGreaterThan(200);
}

test("the desktop header detaches into a compact capsule without changing its height", async ({
  page,
}) => {
  await page.goto("/about");
  await expect(page.locator(".site-header")).toBeVisible();
  await makeScrollable(page);

  const card = await rootValue(page, "--neoverse-radius-card");
  expect(card).not.toBe("");

  // The bottom edge is already a card edge before the bar detaches.
  // 顶栏尚未收拢时，底部就已经是卡片边缘。
  await expect.poll(() => headerRadius(page)).toBe(`0px 0px ${card} ${card}`);

  const header = page.locator(".site-header");
  const attached = await header.boundingBox();
  if (!attached) throw new Error("The page-top header must be visible");
  expect(attached.height).toBeLessThanOrEqual(64);

  await page.evaluate(() => window.scrollTo({ top: 240, behavior: "instant" }));
  await expect(page.locator(".site-header-wrap")).toHaveClass(/floating/);
  await expectCapsule(page);
  expect((await header.boundingBox())?.height).toBe(attached.height);
});

test("the mobile header becomes a compact capsule without replacing the bottom Dock", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/about");
  const header = page.locator(".site-header");
  const dock = page.locator(".site-navigation--dock");
  await expect(dock).toBeVisible();

  const attached = await header.boundingBox();
  if (!attached) throw new Error("The mobile header must be visible");
  expect(attached.height).toBeLessThanOrEqual(64);

  await page.evaluate(() => window.scrollTo({ top: 240, behavior: "instant" }));
  await expect(page.locator(".site-header-wrap")).toHaveClass(/floating/);
  await expectCapsule(page);
  await expect(dock).toBeVisible();
  expect((await header.boundingBox())?.height).toBe(attached.height);
});

test("the mobile header covers the safe area until it floats below it", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const session = await page.context().newCDPSession(page);
  const top = 32;
  await session.send("Emulation.setSafeAreaInsetsOverride", { insets: { top } });
  await page.goto("/about");
  const header = page.locator(".site-header");
  const wrap = page.locator(".site-header-wrap");
  await expect(wrap).toHaveClass(/animated/);
  const attached = await header.boundingBox();
  if (!attached) throw new Error("The mobile header must be visible");
  expect(attached.y).toBe(0);
  for (const control of [".site-header__brand", ".site-menu"]) {
    expect((await header.locator(control).boundingBox())?.y).toBeGreaterThanOrEqual(top);
  }

  const height = (await wrap.boundingBox())?.height;
  await page.evaluate(() => window.scrollTo({ top: 240, behavior: "instant" }));
  await expect(wrap).toHaveClass(/floating/);
  const floating = await header.boundingBox();
  if (!floating) throw new Error("The floating header must be visible");
  expect(floating.y).toBeGreaterThanOrEqual(top);
  expect(floating.height).toBe(attached.height - top);
  expect((await wrap.boundingBox())?.height).toBe(height);

  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await expect(wrap).not.toHaveClass(/floating/);
  expect(await header.boundingBox()).toEqual(attached);
});

test("the header keeps the shared glass edge and outer shadow without an inset stroke", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/about");
  const header = page.locator(".site-header");
  await expect(header).toBeVisible();
  await expect(header).not.toHaveAttribute("data-neoverse-glass-edge-pass");

  const state = await header.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      shadow: style.boxShadow,
      outerShadow: getComputedStyle(element, "::after").boxShadow,
      rim: style.getPropertyValue("--neoverse-material-edge-refraction-opacity").trim(),
      material: style
        .getPropertyValue("--neoverse-material-glass-elevated-edge-refraction-opacity")
        .trim(),
    };
  });

  expect(state.shadow).toBe("none");
  expect(state.outerShadow).not.toBe("none");
  expect(state.outerShadow).not.toContain("inset");
  expect(Number(state.rim)).toBeGreaterThan(0);
  expect(state.rim).toBe(state.material);
});
