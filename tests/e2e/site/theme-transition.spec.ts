import { expect, type Page, test } from "@playwright/test";
import zh from "../../../app/i18n/locales/zh-CN.json" with { type: "json" };
import { setThemePreference } from "../support/preferences";

/**
 * Record every theme capture together with the snapshot scope it chose.
 * 记录每次主题截取以及它选用的快照范围。
 */
function recordThemeTransitions(page: Page) {
  return page.addInitScript(() => {
    const native = document.startViewTransition.bind(document);
    const observations: {
      appearanceMotion: string | null;
      duration: string;
      opacity: number[];
      maskImages: string[];
      revealCenter: string;
      finished: boolean;
      rootName: string;
      contentName: string;
      clip: string;
    }[] = [];
    Object.assign(window, { themeTransitions: observations });
    document.startViewTransition = (update) => {
      const transition = native(update);
      const record = {
        appearanceMotion: null as string | null,
        live: false,
        duration: "",
        opacity: [] as number[],
        maskImages: [] as string[],
        revealCenter: "",
        finished: false,
        rootName: "",
        contentName: "",
        clip: "",
      };
      observations.push(record);
      void transition.ready.then(
        () => {
          record.appearanceMotion = document.documentElement.getAttribute(
            "data-neoverse-appearance-motion",
          );
          record.live = document.documentElement.hasAttribute("data-neoverse-appearance-live");
          record.duration = getComputedStyle(
            document.documentElement,
            "::view-transition-old(root)",
          ).animationDuration;
          record.revealCenter = document.documentElement.style.getPropertyValue(
            "--neoverse-appearance-reveal-center",
          );
          // Appearance changes capture the whole document and switch :root to live view once ready,
          // so the real page updates underneath while ::view-transition-old(root) reveals or fades it.
          // 外观切换截取整页并在就绪后切为实时视图，让真实页面在旧快照下方直接更新。
          record.rootName = getComputedStyle(document.documentElement).viewTransitionName;
          const content = document.querySelector(".site-main");
          record.contentName = content ? getComputedStyle(content).viewTransitionName : "";
          record.clip = getComputedStyle(document.documentElement, "::view-transition").clipPath;
          const sample = () => {
            if (record.finished) return;
            const oldStyle = getComputedStyle(
              document.documentElement,
              "::view-transition-old(root)",
            );
            record.opacity.push(Number(oldStyle.opacity));
            record.maskImages.push(oldStyle.maskImage);
            requestAnimationFrame(sample);
          };
          sample();
        },
        () => undefined,
      );
      void transition.finished.then(
        () => {
          record.finished = true;
        },
        () => {
          record.finished = true;
        },
      );
      return transition;
    };
  });
}

/** How many theme captures the page has started since it loaded. */
function transitionCount(page: Page) {
  return page.evaluate(
    () => (window as unknown as { themeTransitions: unknown[] }).themeTransitions.length,
  );
}

/** The most recent capture, recorded by the init script on the page's window. */
async function latestTransition(page: Page) {
  const latest = await page.evaluate(() => {
    const observedWindow = window as unknown as {
      themeTransitions: {
        appearanceMotion: string | null;
        live: boolean;
        duration: string;
        opacity: number[];
        maskImages: string[];
        revealCenter: string;
        rootName: string;
        contentName: string;
        clip: string;
      }[];
    };
    return observedWindow.themeTransitions.at(-1) ?? null;
  });
  if (latest === null) throw new Error("Theme transition observation is missing");
  return latest;
}

async function openLightPage(page: Page, path = "/") {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
  await setThemePreference(page, "light");
  await recordThemeTransitions(page);
  await page.goto(path);
  await expect(page.locator(".site-theme-control .ui-segmented-control__slider")).toHaveAttribute(
    "data-ready",
    "true",
  );
  if (path === "/") {
    await page.keyboard.press("Escape");
    await expect(page.locator(".xca-terminal-hero--intro")).toHaveCount(0);
  }
  await expect(page.getByRole("radio", { name: "浅色", exact: true })).toBeChecked();
}

async function settled(page: Page, theme: string) {
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  await expect(page.locator("html")).not.toHaveAttribute("data-neoverse-appearance-motion");
  await expect(page.locator("html")).not.toHaveAttribute("data-neoverse-theme-view-transitioning");
  await expect(page.locator("html")).not.toHaveAttribute("data-neoverse-theme-transitioning");
  expect(
    (await page.context().cookies()).find((cookie) => cookie.name === "xca-theme")?.value,
  ).toBe(theme);
}

test("header theme changes crossfade the whole page using shared motion", async ({ page }) => {
  await openLightPage(page);
  expect(await transitionCount(page)).toBe(0);
  for (const [label, theme] of [
    ["深色", "dark"],
    ["浅色", "light"],
  ] as const) {
    await page.getByRole("radio", { name: label, exact: true }).click();
    await settled(page, theme);
    const transition = await latestTransition(page);
    expect(transition.appearanceMotion).toBe("theme-reveal");
    expect(transition.live).toBe(true);
    expect(parseFloat(transition.duration)).toBeGreaterThan(0);
    expect(transition.maskImages.some((mask) => mask.includes("radial-gradient"))).toBe(true);
    expect(transition.rootName).toBe("none");
    expect(transition.contentName).toBe("none");
    expect(transition.clip).toBe("none");
  }
});

test("theme chosen from the context menu reveals from the header segment after its panel closes", async ({
  page,
}) => {
  await openLightPage(page);
  await page.locator(".xca-terminal-hero__heading").click({ button: "right" });
  const panel = page.locator(".ui-context-menu:visible");
  await expect(panel).toBeVisible();
  await panel.getByRole("menuitem", { name: "切换主题" }).click();
  const submenu = page.locator(".ui-context-menu__submenu");
  await expect(submenu).toBeVisible();
  await submenu.getByRole("menuitemradio", { name: "深色" }).click();
  await settled(page, "dark");
  // The row closes its own panel before the palette changes. With no row origin, the shared
  // appearance call falls back to the header's selected theme segment and still reveals softly.
  // 该行先关闭自身面板再更换配色。未传行原点时，共享外观调用改用页头当前主题选项，
  // 因此仍按柔边径向揭示展开。
  expect(await transitionCount(page)).toBe(1);
  const transition = await latestTransition(page);
  expect(transition.appearanceMotion).toBe("theme-reveal");
  expect(parseFloat(transition.duration)).toBeGreaterThan(0);
  expect(transition.maskImages.some((mask) => mask.includes("radial-gradient"))).toBe(true);
  const [centerX, centerY] = transition.revealCenter
    .split(" ")
    .map((value) => Number.parseFloat(value));
  const themeCenter = await page
    .getByRole("radio", { name: "深色", exact: true })
    .evaluate((element) => {
      const box = element.getBoundingClientRect();
      return [box.left + box.width / 2, box.top + box.height / 2];
    });
  expect(centerX ?? 0).toBeCloseTo(themeCenter[0] ?? 0, 0);
  expect(centerY ?? 0).toBeCloseTo(themeCenter[1] ?? 0, 0);
});

test("rapid switches settle on the latest choice and preserve terminal input", async ({ page }) => {
  await openLightPage(page, "/");
  const input = page.locator("#xca-command-input");
  await input.fill("echo keep this draft");
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.evaluate(async () => {
    for (const label of ["深色", "浅色", "深色"]) {
      const control = [
        ...document.querySelectorAll<HTMLElement>(".site-theme-control [role=radio]"),
      ].find((el) => (el.getAttribute("aria-label") ?? el.textContent)?.trim() === label);
      if (!control) throw new Error(`Theme control is missing: ${label}`);
      control.click();
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    }
  });
  await settled(page, "dark");
  await expect(page.getByRole("radio", { name: "深色", exact: true })).toBeChecked();
  await expect(input).toHaveValue("echo keep this draft");
  await input.fill("xca theme light");
  await input.press("Enter");
  await settled(page, "light");
  await expect(page.locator(".xca-terminal-line").last()).toHaveText(
    zh["command.themeChanged"].replace("{theme}", zh["theme.light"]),
  );
  expect(errors).toEqual([]);
});

test("reduced motion switches immediately without a view transition", async ({ page }) => {
  await openLightPage(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("radio", { name: "深色", exact: true }).click();
  await settled(page, "dark");
  expect(await transitionCount(page)).toBe(0);
});

test("without View Transitions the shared semantic colors interpolate", async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(document, "startViewTransition", {
      value: undefined,
      configurable: true,
    }),
  );
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
  await setThemePreference(page, "light");
  await page.goto("/");
  await expect(page.locator(".site-theme-control .ui-segmented-control__slider")).toHaveAttribute(
    "data-ready",
    "true",
  );
  await page.keyboard.press("Escape");
  await expect(page.locator(".xca-terminal-hero--intro")).toHaveCount(0);
  await expect(page.getByRole("radio", { name: "浅色", exact: true })).toBeChecked();
  // Step the shared color transitions by time instead of sampling frames: a software-rendered
  // runner delivers too few frames to observe the interpolation window. The transition runs on
  // the semantic tokens, so measure the token the page canvas resolves.
  // 按时间推进共享颜色过渡，而不是逐帧采样：软件渲染运行器给出的帧不足以观察插值窗口。
  // 过渡发生在语义 token 上，因此测量页面画布所使用的那个 token。
  const colors = await page.evaluate(async () => {
    const canvas = () =>
      getComputedStyle(document.documentElement)
        .getPropertyValue("--neoverse-color-surface-canvas")
        .trim();
    const result = [canvas()];
    const dark = [
      ...document.querySelectorAll<HTMLElement>(".site-theme-control [role=radio]"),
    ].find((el) => (el.getAttribute("aria-label") ?? el.textContent)?.trim() === "深色");
    if (!dark) throw new Error("Dark theme control is missing");
    dark.click();
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    // Only token transitions take part in the stepping: ambient animations such as the
    // shared caret breathe would otherwise stretch the span past the colour window.
    // 只有 token 过渡参与步进：否则共享光标呼吸等环境动画会把采样式跨度拉长到颜色窗口之外。
    const animations = document
      .getAnimations()
      .filter((animation): animation is CSSTransition => animation instanceof CSSTransition);
    if (!animations.length) throw new Error("The theme change must animate its colors");
    const span = Math.max(
      ...animations.map((animation) => Number(animation.effect?.getComputedTiming().duration ?? 0)),
    );
    if (!(span > 0)) throw new Error("Theme color transitions need a finite duration");
    for (const animation of animations) animation.pause();
    for (const share of [0.2, 0.4, 0.6, 0.8, 1]) {
      for (const animation of animations) animation.currentTime = span * share;
      result.push(canvas());
    }
    for (const animation of animations) animation.play();
    return result;
  });
  expect(colors.at(-1)).not.toBe(colors[0]);
  expect(new Set(colors).size).toBeGreaterThan(3);
  await settled(page, "dark");
});

test("system mode resolves correctly and restoration does not animate", async ({ page }) => {
  await openLightPage(page);
  await page.getByRole("radio", { name: "深色", exact: true }).click();
  await settled(page, "dark");
  await page.getByRole("radio", { name: "系统", exact: true }).click();
  await settled(page, "system");
  const background = await page
    .locator(".site-shell")
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "system");
  expect(await transitionCount(page)).toBe(0);
  expect(
    await page.locator(".site-shell").evaluate((el) => getComputedStyle(el).backgroundColor),
  ).toBe(background);
});
