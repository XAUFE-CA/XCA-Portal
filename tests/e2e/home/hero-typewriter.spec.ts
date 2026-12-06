import { expect, type Page, test } from "@playwright/test";
import heroSubtitles from "../../../app/data/hero-subtitles.json" with { type: "json" };
import en from "../../../app/i18n/locales/en.json" with { type: "json" };
import zh from "../../../app/i18n/locales/zh-CN.json" with { type: "json" };

const wordmark = "XCA Portal";
const firstSubtitle = heroSubtitles["zh-CN"][0];
if (firstSubtitle === undefined) throw new Error("Hero subtitles must include a first line");
const firstSubtitleLength = Array.from(firstSubtitle).length;
const firstEnglishSubtitle = heroSubtitles.en[0];
if (firstEnglishSubtitle === undefined) throw new Error("English hero subtitles must exist");
const welcomeLength = Array.from(zh["home.heroWelcome"]).length;

async function openHero(page: Page, random = 0) {
  await page.addInitScript((value) => {
    Math.random = () => value;
  }, random);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".xca-terminal-hero")).toHaveCount(1);
  await page.waitForFunction(
    () =>
      document.documentElement.dataset.xcaIntro === "running" ||
      !document.querySelector(".xca-terminal-hero--intro"),
  );
  const intro = page.locator(".xca-terminal-hero--intro");
  if (await intro.count()) await page.keyboard.press("Escape");
  await expect(intro).toHaveCount(0, { timeout: 30000 });
}

async function settledHeading(page: Page) {
  const heading = page.locator("#xca-terminal-title");
  await expect(heading).toHaveAttribute("data-title-phase", "settled", { timeout: 15000 });
  await expect(heading).toHaveAttribute("aria-label", wordmark);
  return heading;
}

for (const width of [1440, 390]) {
  test(`welcome gives way to the particle wordmark at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openHero(page);
    const heading = page.locator("#xca-terminal-title");
    await expect(heading).toHaveAttribute("aria-label", zh["home.heroWelcome"]);
    await expect(page.locator(".xca-terminal-hero__subtitle")).toHaveClass(/--waiting/);
    const welcomeBox = await heading.boundingBox();
    await settledHeading(page);
    expect(await heading.boundingBox()).toEqual(welcomeBox);
    await expect(page.locator(".xca-terminal-title__particles")).toBeVisible();
    await expect(page.locator(".xca-terminal-hero__subtitle")).not.toHaveClass(/--waiting/);
  });
}

test("the welcome title only plays on the first home entry", async ({ page }) => {
  await openHero(page);
  await settledHeading(page);
  await page.getByRole("link", { name: "关于学社", exact: true }).click();
  await page.waitForURL(/\/about$/);
  await page.getByRole("link", { name: "首页", exact: true }).click();
  await page.waitForURL(/\/$/);
  const heading = page.locator("#xca-terminal-title");
  await expect(heading).toHaveAttribute("data-title-phase", "settled", { timeout: 10000 });
  await expect(heading).toHaveAttribute("aria-label", wordmark);
});

test("the subtitle types the page line, deletes it and advances @cinematic", async ({ page }) => {
  await openHero(page);
  await settledHeading(page);
  const visible = page.locator(".xca-terminal-subtitle .xca-typewriter__letter--visible");
  const accessible = page.locator(".xca-terminal-subtitle .xca-terminal-sr-only");
  await expect(accessible).toHaveText(firstSubtitle);
  await expect.poll(() => visible.count(), { timeout: 5000, intervals: [50] }).toBeGreaterThan(1);
  const glide = await page
    .locator(".xca-terminal-subtitle .xca-typewriter__caret")
    .evaluate((node) => Number.parseFloat(getComputedStyle(node).transitionDuration));
  expect(glide).toBeGreaterThan(0);
  await expect(visible).toHaveCount(firstSubtitleLength, { timeout: 20000 });
  await expect.poll(() => visible.count(), { timeout: 15000 }).toBeLessThan(firstSubtitleLength);
  await expect(accessible).not.toHaveText(firstSubtitle, { timeout: 25000 });
});

test("the subtitle caret follows its glyph onto a wrapped line", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await openHero(page);
  await settledHeading(page);
  await expect(page.locator(".xca-terminal-subtitle .xca-typewriter__letter--visible")).toHaveCount(
    firstSubtitleLength,
    {
      timeout: 20000,
    },
  );
  const geometry = await page.evaluate(() => {
    const letters = [
      ...document.querySelectorAll<HTMLElement>(".xca-terminal-subtitle .xca-typewriter__letter"),
    ];
    const cursor = document.querySelector<HTMLElement>(
      ".xca-terminal-subtitle .xca-typewriter__letter--cursor",
    );
    const caret = document.querySelector<HTMLElement>(
      ".xca-terminal-subtitle .xca-typewriter__caret",
    );
    const first = letters[0];
    if (!first || !cursor || !caret) throw new Error("A wrapped subtitle needs a cursor and caret");
    caret.style.transition = "none";
    const style = getComputedStyle(cursor);
    const context = document.createElement("canvas").getContext("2d");
    if (!context) throw new Error("A 2D canvas context is required to measure subtitle glyphs");
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const ink = context.measureText((cursor.previousElementSibling ?? cursor).textContent ?? "");
    const cursorBox = cursor.getBoundingClientRect();
    const caretBox = caret.getBoundingClientRect();
    const glyphCenter =
      cursorBox.top +
      ink.fontBoundingBoxAscent +
      (ink.actualBoundingBoxDescent - ink.actualBoundingBoxAscent) / 2;
    return {
      lines: new Set(letters.map((node) => Math.round(node.getBoundingClientRect().top))).size,
      firstTop: first.getBoundingClientRect().top,
      cursorTop: cursorBox.top,
      offset: Math.abs(caretBox.top + caretBox.height / 2 - glyphCenter),
      fontSize: Number.parseFloat(style.fontSize),
    };
  });
  expect(geometry.lines).toBeGreaterThan(1);
  expect(geometry.cursorTop).toBeGreaterThan(geometry.firstTop);
  expect(geometry.offset).toBeLessThanOrEqual(geometry.fontSize * 0.04);
});

test("reduced motion shows the complete subtitle without a caret", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openHero(page);
  await settledHeading(page);
  await expect(page.locator(".xca-terminal-subtitle .xca-typewriter__letter--visible")).toHaveCount(
    firstSubtitleLength,
  );
  await expect(page.locator(".xca-terminal-subtitle .xca-typewriter__caret")).toBeHidden();
});

test("terminal interaction finishes the subtitle and freezes its caret", async ({ page }) => {
  await openHero(page);
  await settledHeading(page);
  const visible = page.locator(".xca-terminal-subtitle .xca-typewriter__letter--visible");
  await expect.poll(() => visible.count(), { timeout: 20000 }).toBeGreaterThan(0);
  const before = await visible.count();
  expect(before).toBeLessThan(firstSubtitleLength);
  await page.locator(".xca-terminal-screen").click({ position: { x: 30, y: 140 } });
  await expect(visible).toHaveCount(firstSubtitleLength, { timeout: 10000 });
  await expect(page.locator(".xca-terminal-subtitle .xca-typewriter__caret")).toBeHidden();
  await page.waitForTimeout(4000);
  await expect(visible).toHaveCount(firstSubtitleLength);
});

test("the hero welcome and subtitle are localized", async ({ page, context, baseURL }) => {
  if (baseURL === undefined) throw new Error("A base URL is required to set the locale cookie");
  await context.addCookies([{ name: "xca-locale", value: "en", url: baseURL }]);
  await openHero(page);
  const heading = page.locator("#xca-terminal-title");
  await expect(heading).toHaveAttribute("aria-label", en["home.heroWelcome"]);
  await settledHeading(page);
  await expect(page.locator(".xca-terminal-subtitle .xca-terminal-sr-only")).toHaveText(
    firstEnglishSubtitle,
  );
});

test("hero copy no longer carries accent markers", () => {
  for (const lines of Object.values(heroSubtitles)) {
    for (const line of lines) expect(line).not.toContain("**");
  }
  expect(firstSubtitle).not.toContain("**");
});
