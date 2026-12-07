import { expect, type Locator, type Page, test } from "@playwright/test";
import { useBriefEntry } from "../support/entry";

test.beforeEach(async ({ page }) => {
  await useBriefEntry(page);
});

test("refresh keeps the painted chapter while scroll motion initializes", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/about");
  const values = page.locator("#about-values");
  const numeral = values.locator(".about-chapter__numeral");
  const hero = page.locator("#about-hero");
  const heroNumber = hero.locator(".about-chapter__numeral");
  const heroCard = hero.locator(".about-hero__carrier");
  const paintedOpacity = (locator: Locator) =>
    locator.evaluate((element) => {
      if (getComputedStyle(element).visibility !== "visible") return 0;
      let opacity = 1;
      for (let layer: Element | null = element; layer; layer = layer.parentElement) {
        opacity *= Number(getComputedStyle(layer).opacity);
      }
      return opacity;
    });
  await expect(numeral).toHaveCSS("opacity", "0");

  let gate = Promise.withResolvers<void>();
  await page.route("**/_nuxt/**", async (route) => {
    if (route.request().resourceType() === "script") await gate.promise;
    await route.continue();
  });
  try {
    await page.reload({ waitUntil: "commit" });
    await expect(numeral).toHaveCSS("position", "absolute");
    await heroCard.evaluate((card) => {
      for (let layer: Element | null = card; layer; layer = layer.parentElement) {
        for (const animation of layer.getAnimations()) {
          animation.pause();
          animation.currentTime = 0;
        }
      }
    });
    expect(await paintedOpacity(heroNumber)).toBe(1);
    expect(await paintedOpacity(heroCard)).toBe(1);
    expect(await paintedOpacity(numeral)).toBe(0);
  } finally {
    gate.resolve();
  }

  await expect(numeral).toHaveCSS("opacity", "0");
  await expect(heroNumber).toHaveCSS("translate", "0px");
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await values.evaluate((element) => element.scrollIntoView({ behavior: "instant" }));
  await expect(numeral).toHaveCSS("opacity", "1");

  const savedScroll = await page.evaluate(() => scrollY);
  gate = Promise.withResolvers<void>();
  try {
    await page.reload({ waitUntil: "commit" });
    await expect(numeral).toHaveCSS("position", "absolute");
    await expect
      .poll(() => page.evaluate(() => scrollY), { timeout: 5_000 })
      .toBeCloseTo(savedScroll, 0);
    await expect.poll(() => paintedOpacity(numeral)).toBe(1);
  } finally {
    gate.resolve();
  }
  await expect(page.locator('.about-rail a[href="#about-values"]')).toHaveAttribute(
    "aria-current",
    "location",
  );
  await expect(numeral).toHaveCSS("opacity", "1");
  await expect(page.locator(".site-header-wrap")).toHaveClass(/site-header-wrap--floating/);
  const headerMorphingOnReload = await page.evaluate(() =>
    (document.querySelector(".site-header")?.getAnimations() ?? []).some(
      (animation) => animation instanceof CSSTransition && animation.transitionProperty === "width",
    ),
  );
  expect(headerMorphingOnReload).toBe(false);
});

test("chapter numerals paint the same glyphs with and without the webfont", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
  let unavailable = true;
  await page.route("**/_nuxt/maple-mono-nf-cn-regular*.woff2", (route) =>
    unavailable ? route.abort() : route.continue(),
  );
  const loadMaple = () =>
    page.evaluate(async () => {
      const faces = await document.fonts.load('16px "Maple Mono NF CN"', "01234").catch(() => []);
      return faces.some((face) => face.status === "loaded");
    });
  const capture = async (id: "hero" | "values") => {
    const chapter = page.locator(`#about-${id}`);
    if (id === "values") {
      await chapter.evaluate((element) => element.scrollIntoView({ behavior: "instant" }));
    }
    const numeral = chapter.locator(".about-chapter__numeral");
    await expect(numeral).toHaveCSS("opacity", "1");
    return numeral.screenshot({
      style: "body { visibility: hidden; } .about-chapter__numeral { visibility: visible; }",
    });
  };

  await page.goto("/about");
  expect(await loadMaple()).toBe(false);
  const fallbackOne = await capture("hero");
  const fallbackTwo = await capture("values");
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  unavailable = false;
  await page.reload();
  expect(await loadMaple()).toBe(true);
  expect((await capture("hero")).equals(fallbackOne), "01 changes with the font").toBe(true);
  expect((await capture("values")).equals(fallbackTwo), "02 changes with the font").toBe(true);
});

function waitForChapterJump(page: Page, id: string) {
  return page.waitForFunction(
    (id) => {
      const target = document.getElementById(id);
      if (!target || location.hash !== `#${id}`) return false;
      const margin = Number.parseFloat(getComputedStyle(target).scrollMarginBlockStart);
      const destination = Math.max(
        0,
        Math.min(
          scrollY + target.getBoundingClientRect().top - margin,
          document.documentElement.scrollHeight - innerHeight,
        ),
      );
      return Math.abs(scrollY - destination) < 2;
    },
    id,
    { timeout: 5_000 },
  );
}

test("chapter links settle below the sticky header with their numerals visible", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/about");
  await expect(page.locator(".about-card")).toHaveAttribute("aria-busy", "false");
  await page.evaluate(() => document.fonts.ready.then(() => undefined));

  for (const chapter of ["values", "topics", "participate", "hero"]) {
    const id = `about-${chapter}`;
    const link = page.locator(`.about-rail__panel a[href="#${id}"]`);
    await link.click();
    await waitForChapterJump(page, id);
    await expect(link).toHaveAttribute("aria-current", "location");

    const gap = await page.locator(`#${id} .about-chapter__numeral`).evaluate((numeral) => {
      const header = document.querySelector(".site-header");
      if (!header) throw new Error("Missing sticky header");
      return numeral.getBoundingClientRect().top - header.getBoundingClientRect().bottom;
    });
    expect(gap, `header clearance for ${chapter}`).toBeGreaterThanOrEqual(8);
  }
});

test.describe("compact chapter navigation", () => {
  test.use({ hasTouch: true, isMobile: true });

  for (const [width, height, locale, colorScheme] of [
    [320, 568, "en", "dark"],
    [390, 844, "zh-CN", "light"],
    [820, 540, "en", "light"],
    [844, 390, "en", "dark"],
  ] as const) {
    test(`${width}px keeps the outline pinned during consecutive chapter jumps`, async ({
      page,
      baseURL,
    }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme, reducedMotion: "no-preference" });
      await page
        .context()
        .addCookies([{ name: "xca-locale", value: locale, url: baseURL ?? "http://localhost" }]);
      await page.goto("/about");
      await expect(page.locator(".about-card")).toHaveAttribute("aria-busy", "false");
      await page.evaluate(() => document.fonts.ready.then(() => undefined));

      const outline = page.locator(".about-rail nav");
      for (const chapter of ["values", "topics", "participate", "hero"]) {
        const link = outline.locator(`a[href="#about-${chapter}"]`);
        await expect(link).toBeInViewport();
        expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44);
        await link.tap();
        await waitForChapterJump(page, `about-${chapter}`);
        await expect(link).toHaveAttribute("aria-current", "location");
        const numeral = page.locator(`#about-${chapter} .about-chapter__numeral`);
        await expect(numeral).toHaveCSS("opacity", "1");
        await expect
          .poll(() =>
            numeral.evaluate((number) => {
              const header = document.querySelector(".site-header")?.getBoundingClientRect();
              const rail = document.querySelector(".about-rail__panel")?.getBoundingClientRect();
              const heading = number
                .closest(".about-chapter")
                ?.querySelector("h1, h2, h3")
                ?.getBoundingClientRect();
              const box = number.getBoundingClientRect();
              const banner = document.querySelector(".about-card__banner")?.getBoundingClientRect();
              const overlapsBanner =
                number.classList.contains("about-chapter__numeral--hero") &&
                banner &&
                box.top < banner.bottom &&
                box.bottom > banner.top &&
                box.right > banner.left &&
                box.left < banner.right;
              return (
                !!header &&
                !!rail &&
                !!heading &&
                !overlapsBanner &&
                box.width > 0 &&
                rail.top >= header.bottom &&
                rail.top <= header.bottom + 24 &&
                box.top >= rail.bottom + 4 &&
                box.bottom <= heading.top + 1 &&
                box.left >= 0 &&
                box.right <= innerWidth
              );
            }),
          )
          .toBe(true);
        await expect(link).toBeInViewport();
      }

      if (width < 608) {
        await expect(page.locator(".about-values__breakout-quote > svg")).toBeVisible();
        await expect(page.locator(".about-values__mark")).toBeVisible();
        const actions = await page.locator(".about-participate__dock a").evaluateAll((links) =>
          links.map((link) => {
            const { x, y, width, height } = link.getBoundingClientRect();
            return { x, y, width, height };
          }),
        );
        expect(actions).toHaveLength(2);
        expect(actions[0]?.x).toBe(actions[1]?.x);
        expect(actions[0]?.width).toBe(actions[1]?.width);
        expect(actions.every(({ height }) => height >= 44)).toBe(true);
        expect(actions[1]?.y).toBeGreaterThan((actions[0]?.y ?? 0) + (actions[0]?.height ?? 0));
      }

      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(1);
    });
  }
});

test("the chapter rail springs gently into place on a multi-chapter jump", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/about");
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const rail = page.locator(".about-rail");
  const plate = rail.locator(".ui-navigation-selection");
  await expect(plate).toHaveAttribute("data-ready", "true");
  const travel = await plate.evaluate(async (indicator) => {
    const position = () => new DOMMatrixReadOnly(getComputedStyle(indicator).transform).m42;
    const origin = position();
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
    const deadline = performance.now() + 3_000;
    while (performance.now() < deadline) {
      const { promise, resolve } = Promise.withResolvers<number>();
      requestAnimationFrame(resolve);
      await promise;
      const motion = indicator
        .getAnimations()
        .find(
          (animation) =>
            animation instanceof CSSTransition && animation.transitionProperty === "transform",
        );
      if (!motion) continue;
      const duration = Number(motion.effect?.getComputedTiming().duration);
      motion.pause();
      motion.currentTime = 0;
      const start = position();
      motion.currentTime = duration * 0.7;
      const rebound = position();
      motion.finish();
      return { origin, start, rebound, end: position() };
    }
    throw new Error("The selection plate did not animate");
  });
  await expect(rail.getByRole("link").last()).toHaveAttribute("aria-current", "location");
  expect(Math.abs(travel.start - travel.origin)).toBeLessThan(1);
  expect(travel.rebound - travel.end).toBeGreaterThan(0);
  expect(travel.rebound - travel.end).toBeLessThan((travel.end - travel.start) * 0.03);
});

test("participation shows a numbered sequence without progress states or motion", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/about");
  const flow = page.getByRole("list", { name: "参与步骤" });
  await flow.scrollIntoViewIfNeeded();

  const steps = flow.getByRole("listitem");
  await expect(steps).toHaveCount(3);
  await expect(steps.locator(".ui-step-flow__marker")).toHaveText(["1", "2", "3"]);
  await expect(flow.locator('[aria-current="step"]')).toHaveCount(0);
  await expect(flow).not.toContainText(/已完成|当前阶段/);
  expect(await flow.evaluate((list) => list.getAnimations({ subtree: true }).length)).toBe(0);
});
