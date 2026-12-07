import { expect, type Page, test } from "@playwright/test";

/**
 * Exercise the fallback independently of browsers with native page captures.
 * 独立覆盖不支持原生页面快照的浏览器回退路径。
 */
async function disableViewTransitions(page: Page) {
  await page.addInitScript(() =>
    Object.defineProperty(document, "startViewTransition", {
      value: undefined,
      configurable: true,
    }),
  );
}

function sampleNavigationResize(page: Page, label: "English" | "中文") {
  return page.evaluate(async (nextLabel) => {
    const shell = document.querySelector<HTMLElement>(".site-navigation > [data-surface]");
    const option = [
      ...document.querySelectorAll<HTMLButtonElement>(".site-controls [role=radio]"),
    ].find((button) => button.getAttribute("aria-label") === nextLabel);
    if (!shell || !option) throw new Error("Navigation shell and language option are required");
    const width = () => Number.parseFloat(getComputedStyle(shell).width);
    const before = width();
    option.click();
    const deadline = performance.now() + 5000;
    const widthMotions = () =>
      shell.getAnimations({ subtree: true }).filter((candidate) => {
        const effect = candidate.effect;
        return (
          effect instanceof KeyframeEffect &&
          effect.getKeyframes().some((frame) => typeof frame.width === "string")
        );
      });
    let motions: Animation[];
    do {
      await new Promise(requestAnimationFrame);
      motions = widthMotions();
      if (
        motions.length > 0 ||
        document.documentElement.lang === (nextLabel === "English" ? "en" : "zh-CN")
      ) {
        break;
      }
    } while (performance.now() < deadline);
    if (motions.length === 0) {
      return { before, start: null, middle: null, after: width(), settled: true };
    }
    for (const motion of motions) motion.pause();
    const sample = (progress: number) => {
      for (const motion of motions) {
        motion.currentTime = Number(motion.effect?.getComputedTiming().duration) * progress;
      }
      return width();
    };
    const start = sample(0);
    const middle = sample(0.5);
    const finished = motions.map((motion) => motion.finished);
    for (const motion of motions) motion.finish();
    await Promise.all(finished);
    await new Promise(requestAnimationFrame);
    return { before, start, middle, after: width(), settled: widthMotions().length === 0 };
  }, label);
}

function preferenceSurfaces(page: Page) {
  return page.evaluate(() => {
    const navigation = document.querySelector(".site-navigation > [data-surface]");
    if (!navigation) throw new Error("The navigation surface is required");
    const appearance = (element: Element) => {
      const style = getComputedStyle(element);
      return [
        style.backgroundColor,
        style.backgroundImage,
        style.boxShadow,
        style.borderColor,
        style.borderWidth,
        style.getPropertyValue("--neoverse-material-filter").trim(),
      ].join("|");
    };
    const isPill = (element: Element) => {
      const radius = Number.parseFloat(getComputedStyle(element).borderTopLeftRadius);
      return radius >= element.getBoundingClientRect().height / 2 - 0.5;
    };
    const expected = appearance(navigation);
    const surfaces = document.querySelectorAll(".site-preference-group > [data-surface]");
    const groups = document.querySelectorAll(".site-controls [role=radiogroup]");
    const balanced = [...surfaces].every((surface) => {
      const control = surface.querySelector("[role=radiogroup]");
      if (!control) return false;
      const outer = surface.getBoundingClientRect();
      const inner = control.getBoundingClientRect();
      const insets = [
        inner.left - outer.left,
        outer.right - inner.right,
        inner.top - outer.top,
        outer.bottom - inner.bottom,
      ];
      return Math.max(...insets) - Math.min(...insets) < 1;
    });
    return {
      surfaces: surfaces.length,
      balanced,
      matching: [...surfaces].every(
        (surface) =>
          surface.getAttribute("data-surface") === "auto" &&
          surface.getAttribute("data-neoverse-glass-edge-pass") === "css" &&
          appearance(surface) === expected,
      ),
      pill: [...surfaces].every(isPill) && !isPill(navigation),
      embedded: [...groups].filter((group) => {
        const style = getComputedStyle(group);
        return (
          group.getAttribute("data-surface") === "none" &&
          style.backgroundColor === "rgba(0, 0, 0, 0)" &&
          style.backgroundImage === "none" &&
          style.boxShadow === "none" &&
          style.backdropFilter === "none"
        );
      }).length,
    };
  });
}

for (const width of [1440, 390]) {
  test(`header controls retain shared surfaces, typography and proportions at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
    await page.goto("/");
    if (width === 390) {
      await page.locator(".site-menu").getByRole("button").click();
    }

    const controls = page.locator(".site-controls");
    const themeOptions = controls.getByRole("radiogroup").last().getByRole("radio");
    const localeOptions = controls.getByRole("radiogroup").first().getByRole("radio");
    for (const locale of [0, 1]) {
      await localeOptions.nth(locale).click();
      for (const theme of [0, 1, 2]) {
        await themeOptions.nth(theme).click();
        await page.mouse.move(0, 0);
        await expect
          .poll(() => preferenceSurfaces(page))
          .toEqual({
            surfaces: 2,
            balanced: true,
            matching: true,
            pill: true,
            embedded: 2,
          });
        const geometry = await page.evaluate(() => {
          const navigation = document.querySelector(".site-navigation a");
          if (!navigation) throw new Error("Header navigation is missing");
          const navHeight = navigation.getBoundingClientRect().height;
          const rootStyle = getComputedStyle(document.documentElement);
          const expectedLanguageFontSize = rootStyle
            .getPropertyValue("--neoverse-font-size-xs")
            .trim();
          const firstControl = document.querySelector(".site-controls [role=radio]");
          if (!firstControl) throw new Error("Segmented control option is missing");
          const expectedFontWeight = getComputedStyle(firstControl)
            .getPropertyValue("--neoverse-control-segmented-option-font-weight")
            .trim();
          const localeOptions = [
            ...document.querySelectorAll(
              ".site-preference-group:first-child .ui-segmented-control [role=radio]",
            ),
          ].map((option) => {
            const style = getComputedStyle(option);
            return {
              fontSize: style.fontSize,
              height: option.getBoundingClientRect().height,
              width: option.getBoundingClientRect().width,
              fontWeight: style.fontWeight,
            };
          });
          const themeOptions = [
            ...document.querySelectorAll(".site-theme-control [role=radio]"),
          ].map((option) => ({
            height: option.getBoundingClientRect().height,
            width: option.getBoundingClientRect().width,
            hasIcon: Boolean(option.querySelector(".ui-segmented-control__icon svg")),
            label: option.getAttribute("aria-label") ?? "",
          }));
          return {
            navHeight,
            expectedLanguageFontSize,
            expectedFontWeight,
            localeOptions,
            themeOptions,
          };
        });
        expect(geometry.localeOptions).toHaveLength(2);
        for (const option of geometry.localeOptions) {
          expect(option.height).toBe(geometry.navHeight);
          expect(option.fontWeight).toBe(geometry.expectedFontWeight);
          expect(option.fontSize).not.toBe("");
          expect(geometry.expectedLanguageFontSize).not.toBe("");
          expect(Math.abs(Number.parseFloat(option.fontSize) - 12)).toBeLessThanOrEqual(2);
        }
        expect(geometry.themeOptions).toHaveLength(3);
        const themeWidths = geometry.themeOptions.map((option) => option.width);
        expect(Math.max(...themeWidths) - Math.min(...themeWidths)).toBeLessThan(1);
        for (const option of geometry.themeOptions) {
          expect(option.height).toBe(geometry.navHeight);
          expect(option.hasIcon).toBe(true);
          expect(option.label.length).toBeGreaterThan(0);
        }
      }
    }
  });
}

for (const width of [1440, 900]) {
  for (const reducedMotion of ["no-preference", "reduce"] as const) {
    test(`navigation shell resizes smoothly at ${width}px / ${reducedMotion}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ reducedMotion });
      await page.goto("/about");
      if (width === 900) await page.locator(".site-menu").getByRole("button").click();
      await page.evaluate(() => document.fonts.ready);
      await expect(
        page.locator("[data-variant=language] .ui-segmented-control__slider"),
      ).toHaveAttribute("data-ready", "true");
      for (const label of ["English", "中文"] as const) {
        const result = await sampleNavigationResize(page, label);
        expect(Math.abs(result.after - result.before)).toBeGreaterThan(1);
        expect(result.settled).toBe(true);
        if (reducedMotion === "reduce") {
          expect(result.middle).toBeNull();
        } else {
          if (result.start === null || result.middle === null)
            throw new Error("Language changes must animate the navigation shell width");
          expect(result.start).toBeCloseTo(result.before, 0);
          expect(result.middle).toBeGreaterThan(Math.min(result.before, result.after));
          expect(result.middle).toBeLessThan(Math.max(result.before, result.after));
        }
        await expect(page.getByRole("radio", { name: label, exact: true })).toBeChecked();
      }
    });
  }
}

test("rapid language reversals continue from the visible width and resize restores auto sizing", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await disableViewTransitions(page);
  await page.goto("/about");
  await page.evaluate(() => document.fonts.ready);
  await expect(
    page.locator("[data-variant=language] .ui-segmented-control__slider"),
  ).toHaveAttribute("data-ready", "true");
  const result = await page.evaluate(async () => {
    const shell = document.querySelector<HTMLElement>(".site-navigation > [data-surface]");
    if (!shell) throw new Error("The navigation shell is required");
    const width = () => Number.parseFloat(getComputedStyle(shell).width);
    const initial = width();
    const switchLanguage = (label: string) => {
      const option = [
        ...document.querySelectorAll<HTMLButtonElement>(".site-controls [role=radio]"),
      ].find((button) => button.getAttribute("aria-label") === label);
      if (!option) throw new Error("The language option is required");
      option.click();
    };
    switchLanguage("English");
    await new Promise(requestAnimationFrame);
    const first = shell.getAnimations()[0];
    if (!first || !(first.effect instanceof KeyframeEffect)) throw new Error("Resize is missing");
    first.pause();
    first.currentTime = Number(first.effect.getComputedTiming().duration) / 2;
    const interrupted = width();
    switchLanguage("中文");
    await new Promise(requestAnimationFrame);
    const second = shell.getAnimations()[0];
    if (!second) throw new Error("The reverse resize is missing");
    second.pause();
    second.currentTime = 0;
    const resumed = width();
    window.dispatchEvent(new Event("resize"));
    return { initial, interrupted, resumed, final: width(), active: shell.getAnimations().length };
  });
  expect(result.resumed).toBeCloseTo(result.interrupted, 0);
  expect(result.final).toBeCloseTo(result.initial, 0);
  expect(result.active).toBe(0);
});

test("mobile navigation stays compact until opened and keeps shared theme controls usable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.keyboard.press("Escape");
  await expect(page.locator(".xca-terminal-hero--intro")).toHaveCount(0);

  const header = page.locator(".site-header");
  const toggle = page.locator(".site-menu").getByRole("button");
  const closedBox = await header.boundingBox();
  if (!closedBox) throw new Error("The closed mobile header must have a bounding box");
  const closedHeight = closedBox.height;
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".site-navigation")).toBeHidden();
  await expect(page.locator(".site-controls")).toBeHidden();

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".site-navigation")).toBeVisible();
  await expect(page.locator(".site-controls")).toBeVisible();
  const openBox = await header.boundingBox();
  if (!openBox) throw new Error("The open mobile header must have a bounding box");
  expect(openBox.height).toBe(closedHeight);
  await expect(page.getByRole("dialog", { name: "菜单", exact: true })).toBeVisible();

  await page.getByRole("radio", { name: "浅色" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.getByRole("link", { name: "首页", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".site-navigation")).toBeHidden();
  await expect(page.locator(".site-controls")).toBeHidden();
});

test("an open menu keeps its glass while the language changes", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "no-preference", colorScheme: "light" });
  await page.addInitScript(() => {
    const native = document.startViewTransition?.bind(document);
    const starts: number[] = [];
    Object.assign(window, { menuTransitions: starts });
    if (!native) return;
    document.startViewTransition = (update) => {
      starts.push(performance.now());
      return native(update);
    };
  });
  await page.goto("/about", { waitUntil: "domcontentloaded" });

  await page.locator(".site-menu").getByRole("button").click();
  // The panel label follows the language, so locate it structurally instead of by name.
  // 浮层标签会随语言改变，因此按结构而非名称定位。
  const panel = page.locator(".site-menu .ui-popover__content");
  await expect(panel).toBeVisible();
  const material = await panel.evaluate((element) => getComputedStyle(element).backdropFilter);
  expect(material).toContain("blur");

  await page.getByRole("radio", { name: "English", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  // A kept-open top-layer panel cannot sample through a document snapshot.
  // 保持打开的顶层浮层无法透过文档快照采样背景。
  expect(
    await page.evaluate(
      () => (window as unknown as { menuTransitions: number[] }).menuTransitions.length,
    ),
  ).toBe(0);
  await expect(panel).toBeVisible();
  expect(await panel.evaluate((element) => getComputedStyle(element).backdropFilter)).toBe(
    material,
  );
});

test("the compact menu trigger uses the shared ghost button", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/about", { waitUntil: "domcontentloaded" });

  const trigger = page.locator(".site-menu").getByRole("button");
  await expect(trigger).toHaveClass(/ui-button--ghost/);
  await expect(trigger).not.toHaveClass(/ui-button--secondary/);
});

test("intermediate widths keep primary links grouped beside the brand and settings in the menu", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1045, height: 850 });
  await page.goto("/");
  const toggle = page.locator(".site-menu").getByRole("button");
  const controls = page.locator(".site-controls");
  const navigation = page.locator(".site-navigation");

  for (const width of [610, 768, 900, 1045, 1120]) {
    await page.setViewportSize({ width, height: 850 });
    await expect(navigation).toBeVisible();
    await expect(controls).toBeHidden();
    const layout = await page.evaluate(() => {
      const brandElement = document.querySelector(".site-header__brand");
      if (!brandElement) throw new Error("The header brand is required to measure navigation");
      const brand = brandElement.getBoundingClientRect();
      const links = [...document.querySelectorAll(".site-navigation a")].map((link) =>
        link.getBoundingClientRect(),
      );
      return {
        aligned: links.every((link) => link.top >= brand.top && link.bottom <= brand.bottom),
        grouped: links.slice(1).every((link, index) => {
          const previous = links[index];
          if (!previous) throw new Error(`Navigation link ${index} is missing`);
          return link.left - previous.right < Math.min(link.width, previous.width);
        }),
      };
    });
    expect(layout).toEqual({ aligned: true, grouped: true });
  }

  await toggle.click();
  await expect(controls).toBeVisible();
  await page.getByRole("radio", { name: "English", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await page.getByRole("radio", { name: "Dark", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.keyboard.press("Escape");
  await expect(controls).toBeHidden();
  await expect(toggle).toBeFocused();
  await expect(navigation).toBeVisible();

  await toggle.click();
  await page.getByRole("link", { name: "Home", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(controls).toBeHidden();

  await toggle.click();
  await page.locator("#main-content").click({ position: { x: 10, y: 10 } });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(controls).toBeHidden();

  await toggle.click();
  await page.setViewportSize({ width: 1440, height: 850 });
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(controls).toBeVisible();
  await expect(page.getByRole("radio", { name: "Dark", exact: true })).toBeChecked();
  await page.setViewportSize({ width: 1045, height: 850 });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(controls).toBeHidden();
});

test("interacting with the terminal settles the heading while preserving commands", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".xca-terminal-hero--intro")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(".xca-terminal-hero--intro")).toHaveCount(0);

  const input = page.locator("#xca-command-input");
  await input.fill("echo hello");
  await input.press("Enter");
  await expect(page.locator(".xca-terminal-line").last()).toHaveText("hello");

  const heading = page.locator("#xca-terminal-title");
  await expect(heading).toHaveAttribute("data-title-phase", "settled", { timeout: 15000 });
  await expect(heading).toHaveAttribute("aria-label", "XCA Portal");
  await page.clock.fastForward(20000);
  await expect(
    page.locator(".xca-typewriter__letter:not(.xca-typewriter__letter--visible)"),
  ).toHaveCount(0);
});

test("laptop-height homepage keeps the immersive terminal above the footer", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [width, height] of [
    [1440, 900],
    [1600, 900],
    [1920, 1080],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.keyboard.press("Escape");
    await expect(page.locator(".xca-terminal-hero--intro")).toHaveCount(0);
    const footer = page.getByRole("contentinfo");
    await expect(footer).toHaveCount(1);
    const top = await page
      .locator(".site-footer")
      .evaluate((node) => node.getBoundingClientRect().top);
    expect(top, `footer visible above the fold at ${width}px`).toBeGreaterThanOrEqual(height - 1);
    await page.evaluate(() =>
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }),
    );
    await expect(footer).toBeInViewport();
  }
});
