import { expect, type Locator, type Page, test } from "@playwright/test";
import { useBriefEntry } from "../support/entry";

test.beforeEach(async ({ page }) => {
  await useBriefEntry(page);
});

// A reload committed in the network may still resolve evaluations in the old document; wait for
// the new document identity before checking its restored scroll and painted chapter.
// 网络已提交的重载可能仍把求值派发到旧文档；先等新文档身份，再检查恢复的滚动与已绘制章节。
async function reloadIntoNewDocument(page: Page, before: number) {
  await page.reload({ waitUntil: "commit" });
  await expect.poll(() => page.evaluate(() => performance.timeOrigin)).not.toBe(before);
}

// The restored offset needs a painted frame (and loaded fonts) before the scroll timeline
// reports the chapter's end state.
// 恢复的偏移需要一帧绘制（以及字体就绪）后滚动时间线才报告章节的终态。
async function settleRestoredFrame(page: Page) {
  await page.evaluate(async () => {
    const frame = Promise.withResolvers<void>();
    requestAnimationFrame(() => requestAnimationFrame(() => frame.resolve()));
    await document.fonts.ready;
    await frame.promise;
  });
}

// The reloaded document may resolve before its stylesheet attaches the scroll-driven entry
// animation; sampling then reads the base opacity instead of the pending reveal.
// 重载后的文档可能在样式表挂上滚动驱动的入场动画前就可求值；此时采样会读到基础透明度，
// 而不是待显现状态。
async function waitForEntryAnimation(numeral: Locator) {
  await expect
    .poll(() =>
      numeral.evaluate((element) =>
        element
          .getAnimations()
          .some(
            (animation) =>
              animation instanceof CSSAnimation &&
              animation.animationName === "about-initial-reading-frame",
          ),
      ),
    )
    .toBe(true);
}

function pauseAnimationsAtStart(element: Locator) {
  return element.evaluate((node) => {
    for (let layer: Element | null = node; layer; layer = layer.parentElement) {
      for (const animation of layer.getAnimations()) {
        animation.pause();
        animation.currentTime = 0;
      }
    }
  });
}

function paintedOpacity(locator: Locator) {
  return locator.evaluate((element) => {
    if (getComputedStyle(element).visibility !== "visible") return 0;
    let opacity = 1;
    for (let layer: Element | null = element; layer; layer = layer.parentElement) {
      opacity *= Number(getComputedStyle(layer).opacity);
    }
    return opacity;
  });
}

test("refresh keeps the painted chapter while scroll motion initializes", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/about");
  const values = page.locator("#about-values");
  const numeral = values.locator(".about-chapter__numeral");
  const hero = page.locator("#about-hero");
  const heroNumber = hero.locator(".about-chapter__numeral");
  const heroCard = hero.locator(".about-hero__carrier");
  await expect(numeral).toHaveCSS("opacity", "0");

  let gate = Promise.withResolvers<void>();
  await page.route("**/_nuxt/**", async (route) => {
    if (route.request().resourceType() === "script") await gate.promise;
    await route.continue();
  });
  const firstOrigin = await page.evaluate(() => performance.timeOrigin);
  try {
    await reloadIntoNewDocument(page, firstOrigin);
    await waitForEntryAnimation(numeral);
    await expect(numeral).toHaveCSS("position", "absolute");
    // Reproduce the interval before the browser resolves the named timeline, even on fast frames.
    // 暂时解除命名时间线的绑定，在快速绘制时也能复现时间线尚未就绪的间隙。
    await values.evaluate((chapter) => chapter.style.setProperty("view-timeline-name", "none"));
    expect(await paintedOpacity(numeral)).toBe(0);
    await values.evaluate((chapter) => chapter.style.removeProperty("view-timeline-name"));
    await pauseAnimationsAtStart(heroCard);
    expect(await paintedOpacity(heroNumber)).toBe(1);
    expect(await paintedOpacity(heroCard)).toBe(1);
    expect(await paintedOpacity(numeral)).toBe(0);
  } finally {
    gate.resolve();
  }
  // Hand the document to the live scroll stage before driving it. A late scroll restoration or a
  // stage settle firing after the manual scroll would snap the page back to the top.
  // 交给实时滚动阶段后再驱动页面；迟到的滚动恢复或阶段收敛若在手动滚动之后触发，会把页面拉回顶部。
  await page.waitForLoadState("load");
  await settleRestoredFrame(page);

  await expect(numeral).toHaveCSS("opacity", "0");
  await expect(heroNumber).toHaveCSS("translate", "0px");
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await values.evaluate((element) => element.scrollIntoView({ behavior: "instant" }));
  await expect(numeral).toHaveCSS("opacity", "1");

  const savedScroll = await page.evaluate(() => scrollY);
  await page.addInitScript((savedY) => {
    const positions: number[] = [];
    Reflect.set(window, "aboutReloadPositions", positions);
    window.addEventListener(
      "scroll",
      () => {
        const y = window.scrollY;
        if (y > 0 && Math.abs(y - savedY) > 1) positions.push(y);
      },
      { passive: true },
    );
  }, savedScroll);
  gate = Promise.withResolvers<void>();
  const secondOrigin = await page.evaluate(() => performance.timeOrigin);
  try {
    await reloadIntoNewDocument(page, secondOrigin);
    await expect(numeral).toHaveCSS("position", "absolute");
    await expect
      .poll(() => page.evaluate(() => scrollY), { timeout: 5_000 })
      .toBeCloseTo(savedScroll, 0);
    await settleRestoredFrame(page);
    await expect.poll(() => paintedOpacity(numeral)).toBe(1);
    await expect(page.locator(".site-header")).not.toHaveCSS(
      "transform",
      "matrix(1, 0, 0, 1, 0, 0)",
      { timeout: 5_000 },
    );
  } finally {
    gate.resolve();
  }
  await page.waitForLoadState("load");
  await expect(page.locator(".site-header-wrap")).toHaveClass(/site-header-wrap--animated/);
  expect(await page.evaluate(() => Reflect.get(window, "aboutReloadPositions"))).toEqual([]);
  expect(await page.evaluate(() => scrollY)).toBeCloseTo(savedScroll, 0);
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

test("refresh preserves a partially revealed chapter until scrolling resumes", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/about");
  await page.evaluate(() => document.fonts.ready);
  const chapter = page.locator("#about-values");
  const foreground = chapter.locator('[data-about-depth="foreground"]').first();
  await chapter.evaluate((element) => {
    window.scrollTo({
      top: scrollY + element.getBoundingClientRect().top - innerHeight * (2 / 3),
      behavior: "instant",
    });
  });
  const savedY = await page.evaluate(() => scrollY);
  const gate = Promise.withResolvers<void>();
  await page.route("**/_nuxt/**", async (route) => {
    if (route.request().resourceType() === "script") await gate.promise;
    await route.continue();
  });
  const sample = () =>
    foreground.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        opacity: style.visibility === "visible" ? Number(style.opacity) : 0,
        documentTop: element.getBoundingClientRect().top + scrollY,
      };
    });
  let initial: { opacity: number; documentTop: number };
  try {
    await reloadIntoNewDocument(page, await page.evaluate(() => performance.timeOrigin));
    await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(savedY, 0);
    await expect
      .poll(async () => (await sample()).opacity, { timeout: 4_000 })
      .toBeGreaterThan(0.2);
    initial = await sample();
    expect(initial.opacity).toBeLessThan(0.8);
  } finally {
    gate.resolve();
  }
  await page.waitForLoadState("load");
  await expect(page.locator(".site-header-wrap")).toHaveClass(/--animated/);
  await expect(chapter).toHaveAttribute("data-about-phase", "entering");
  const hydrated = await sample();
  expect(hydrated.opacity).toBeCloseTo(initial.opacity, 2);
  expect(hydrated.documentTop).toBeCloseTo(initial.documentTop, 0);
  await page.evaluate(() => window.scrollBy({ top: innerHeight / 3, behavior: "instant" }));
  await expect(foreground).toHaveCSS("opacity", "1");
});

test("refresh keeps the reading position instead of jumping back to the hash", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/about");
  await page.locator('.about-rail a[href="#about-topics"]').click();
  await waitForChapterJump(page, "about-topics");
  const savedScroll = await page.evaluate(() => {
    window.scrollTo({ top: scrollY - 120, behavior: "instant" });
    return scrollY;
  });
  await page.reload();
  await expect(page.locator(".site-header-wrap")).toHaveClass(/site-header-wrap--animated/);
  await expect(page).toHaveURL(/#about-topics$/);
  expect(await page.evaluate(() => scrollY)).toBeCloseTo(savedScroll, 0);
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

test("the chapter rail springs gently into place on a multi-chapter jump", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/about");
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const rail = page.locator(".about-rail");
  const plate = rail.locator(".ui-navigation-selection");
  await expect(plate).toHaveAttribute("data-ready", "true");
  const travel = await plate.evaluate(async (indicator) => {
    const track = indicator.closest("nav");
    if (!track) throw new Error("Missing chapter navigation");
    const position = () =>
      indicator.getBoundingClientRect().top - track.getBoundingClientRect().top;
    const origin = position();
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
    const deadline = performance.now() + 3_000;
    while (performance.now() < deadline) {
      const { promise, resolve } = Promise.withResolvers<number>();
      requestAnimationFrame(resolve);
      await promise;
      const motion = indicator.getAnimations().find(({ effect }) => {
        if (!(effect instanceof KeyframeEffect)) return false;
        return effect.getKeyframes().some((frame) => "translate" in frame || "transform" in frame);
      });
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
