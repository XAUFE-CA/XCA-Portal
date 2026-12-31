import { expect, test } from "@playwright/test";
import zh from "../../../app/i18n/locales/zh-CN.json" with { type: "json" };
import { useBriefEntry } from "../support/entry";

test.beforeEach(async ({ page }) => {
  await useBriefEntry(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
});

test("prompt follows output without an empty fixed-height gap", async ({ page }) => {
  const gap = await page.evaluate(() => {
    const lines = document.querySelectorAll(".xca-terminal-transcript .xca-terminal-line");
    const prompt = document.querySelector(".xca-terminal-prompt");
    const last = lines[lines.length - 1];
    if (!prompt || !last) throw new Error("Terminal prompt or last output line is missing");
    return prompt.getBoundingClientRect().top - last.getBoundingClientRect().bottom;
  });
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThanOrEqual(24);
});

test("scrolled output clips at the header without a fixed gap", async ({ page }) => {
  const layout = await page.evaluate(() => {
    const header = document.querySelector(".ui-terminal-surface__header");
    const body = document.querySelector(".ui-terminal-surface__body");
    const transcript = document.querySelector(".xca-terminal-transcript");
    if (!header || !body || !transcript) throw new Error("Terminal chrome is missing");
    return {
      gap: transcript.getBoundingClientRect().top - header.getBoundingClientRect().bottom,
      transcriptPadding: parseFloat(getComputedStyle(transcript).paddingTop),
      bodyPadding: parseFloat(getComputedStyle(body).paddingTop),
    };
  });
  expect(layout.gap).toBe(0);
  expect(layout.transcriptPadding).toBe(layout.bodyPadding);
});

test("output fades at both scroll edges", async ({ page }) => {
  const input = page.locator("#xca-command-input");
  await input.fill("help");
  await input.press("Enter");
  await expect(page.locator(".xca-terminal-line").last()).toContainText("站点导航");
  const transcript = page.locator(".xca-terminal-transcript");
  await expect(transcript).toHaveClass(/xca-terminal-transcript--scrolled/);
  await expect(transcript).not.toHaveClass(/xca-terminal-transcript--more-below/);
  const mask = () => transcript.evaluate((node) => getComputedStyle(node).maskImage);
  expect(await mask()).not.toContain("calc(100% - 32px)");
  await transcript.evaluate((node) => {
    node.scrollTop = (node.scrollHeight - node.clientHeight) / 2;
    node.dispatchEvent(new Event("scroll"));
  });
  await expect(transcript).toHaveClass(/xca-terminal-transcript--more-below/);
  expect(await mask()).toContain("calc(100% - 32px)");
  await transcript.evaluate((node) => {
    node.scrollTop = 0;
    node.dispatchEvent(new Event("scroll"));
  });
  await expect(transcript).not.toHaveClass(/xca-terminal-transcript--scrolled/);
  await expect(transcript).toHaveClass(/xca-terminal-transcript--more-below/);
  expect(await mask()).toContain("to top");
});

test("the reader scrolls wrapped text without a native gutter and restores the prompt", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 620 });
  const input = page.locator("#xca-command-input");
  await input.fill("less /community/handbook.txt");
  await input.press("Enter");
  const reader = page.getByRole("application");
  await expect(reader).toBeFocused();
  await expect(reader).toHaveCSS("scrollbar-width", "none");
  await expect(reader).toHaveCSS("scrollbar-gutter", "auto");
  expect(await reader.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await reader.hover();
  const pageTop = await page.evaluate(() => window.scrollY);
  await page.mouse.wheel(0, 400);
  await expect.poll(() => reader.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(pageTop);
  await page.keyboard.press("q");
  await expect(input).toBeFocused();
  await expect(input).toBeInViewport();
});

test("submitting preserves the prompt position when it becomes history", async ({ page }) => {
  const input = page.locator("#xca-command-input");
  const position = (selector: string) =>
    page
      .locator(selector)
      .last()
      .evaluate((element) => {
        const viewport = document.querySelector(".xca-terminal-transcript");
        if (!viewport) throw new Error("Terminal transcript is missing");
        return (
          element.getBoundingClientRect().top -
          viewport.getBoundingClientRect().top +
          viewport.scrollTop
        );
      });
  for (const command of ["test", "echo next"]) {
    await input.fill(command);
    const before = await position(".xca-terminal-prompt");
    const hint = await position(".xca-terminal-welcome-hint");
    await input.press("Enter");
    await expect(page.locator(".xca-terminal-command").last()).toContainText(command);
    expect(await position(".xca-terminal-command")).toBeCloseTo(before, 0);
    expect(await position(".xca-terminal-welcome-hint")).toBeCloseTo(hint, 0);
  }
});

test("command results scroll into the terminal while the page stays still", async ({ page }) => {
  const input = page.locator("#xca-command-input");
  const pageScroll = await page.evaluate(() => window.scrollY);
  for (let index = 0; index < 12; index++) {
    await input.fill(`echo result-${index}`);
    await input.press("Enter");
    await expect(page.locator(".xca-terminal-line").last()).toHaveText(`result-${index}`);
  }
  await page.locator(".xca-terminal-transcript").evaluate((element) => {
    element.scrollTop = 0;
    element.dispatchEvent(new Event("scroll"));
  });
  await input.fill("echo newest-result");
  await input.press("Enter");
  await expect(page.locator(".xca-terminal-line").last()).toHaveText("newest-result");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const transcript = document.querySelector(".xca-terminal-transcript");
        if (!transcript) throw new Error("Terminal transcript is missing");
        const result = transcript.querySelectorAll(".xca-terminal-line");
        const bounds = transcript.getBoundingClientRect();
        const lastLine = result[result.length - 1];
        if (!lastLine) throw new Error("Last terminal output line is missing");
        const last = lastLine.getBoundingClientRect();
        return transcript.scrollTop > 0 && last.top >= bounds.top && last.bottom <= bounds.bottom;
      }),
    )
    .toBe(true);
  expect(await page.evaluate(() => window.scrollY)).toBe(pageScroll);
  await expect(input).toBeFocused();
});

test("long output keeps the next prompt visible and clear resets its position", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const input = page.locator("#xca-command-input");
  await input.fill("help");
  await input.press("Enter");
  await expect(page.locator(".xca-terminal-history")).toContainText(zh["command.available"]);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const transcript = document.querySelector(".xca-terminal-transcript");
        const promptElement = document.querySelector(".xca-terminal-prompt");
        if (!transcript || !promptElement)
          throw new Error("Terminal transcript or prompt is missing");
        const viewport = transcript.getBoundingClientRect();
        const prompt = promptElement.getBoundingClientRect();
        return prompt.top >= viewport.top && prompt.bottom <= viewport.bottom + 1;
      }),
    )
    .toBe(true);
  await input.fill("clear");
  await input.press("Enter");
  await expect(page.locator(".xca-terminal-history")).toBeEmpty();
  await expect
    .poll(() => page.locator(".xca-terminal-transcript").evaluate((element) => element.scrollTop))
    .toBe(0);
  await expect(input).toBeFocused();
});

async function hoverTranscript(page: import("@playwright/test").Page) {
  const bounds = await page.locator(".xca-terminal-transcript").boundingBox();
  if (!bounds) throw new Error("Terminal transcript is missing");
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
}

test("wheel over the terminal scrolls the page until the visitor engages it", async ({ page }) => {
  const input = page.locator("#xca-command-input");
  const transcript = page.locator(".xca-terminal-transcript");
  const history = page.locator(".xca-terminal-history");
  await input.fill("help");
  await input.press("Enter");
  await expect(history).toContainText(zh["command.available"]);
  await transcript.evaluate((element) => {
    element.scrollTop = 0;
    element.dispatchEvent(new Event("scroll"));
  });
  // Clicking page content outside the terminal returns wheel scrolling to the page.
  // 点击终端外的页面内容，把滚轮滚动交还页面。
  await page.locator(".xca-terminal-hero__heading").click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await hoverTranscript(page);
  await page.mouse.wheel(0, 200);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  expect(await transcript.evaluate((element) => element.scrollTop)).toBe(0);
});

test("wheel over the engaged terminal scrolls its output while the page stays still", async ({
  page,
}) => {
  const input = page.locator("#xca-command-input");
  const transcript = page.locator(".xca-terminal-transcript");
  await input.fill("help");
  await input.press("Enter");
  await expect(page.locator(".xca-terminal-history")).toContainText(zh["command.available"]);
  await transcript.evaluate((element) => {
    element.scrollTop = 0;
    element.dispatchEvent(new Event("scroll"));
  });
  await page.evaluate(() => window.scrollTo(0, 0));
  await hoverTranscript(page);
  await page.mouse.wheel(0, 200);
  await expect.poll(() => transcript.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});
