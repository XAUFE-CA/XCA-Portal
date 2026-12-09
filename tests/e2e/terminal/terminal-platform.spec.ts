import { expect, test } from "@playwright/test";
import { useBriefEntry } from "../support/entry";

test.beforeEach(async ({ page }) => {
  await useBriefEntry(page);
});

for (const profile of [
  {
    client: "macOS",
    legacy: "MacIntel",
    ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
    expected: "macos",
    expectedIcon: "macos",
  },
  {
    client: "Windows",
    legacy: "Win32",
    ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
    expected: "windows",
    expectedIcon: "windows",
  },
  {
    client: "Linux",
    legacy: "Linux x86_64",
    ua: "Mozilla/5.0 (X11; Linux x86_64)",
    expected: "linux",
    expectedIcon: "linux",
  },
  {
    client: "Android",
    legacy: "Linux armv8l",
    ua: "Mozilla/5.0 (Linux; Android 14)",
    expected: "default",
    expectedIcon: "android",
  },
  {
    client: "iOS",
    legacy: "iPhone",
    ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)",
    expected: "macos",
    expectedIcon: "macos",
  },
  {
    client: "iOS",
    legacy: "iPad",
    ua: "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)",
    expected: "macos",
    expectedIcon: "macos",
  },
  {
    client: "",
    legacy: "MacIntel",
    ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
    expected: "macos",
    expectedIcon: "macos",
  },
]) {
  test(`${profile.client || "iPadOS desktop"} / ${profile.legacy} window chrome preserves terminal commands and expansion`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    if (profile.legacy === "iPhone") await page.setViewportSize({ width: 390, height: 844 });
    else if (profile.legacy === "iPad" || !profile.client)
      await page.setViewportSize({ width: 820, height: 1180 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript((hints) => {
      sessionStorage.setItem("xca-intro-session", "1");
      Object.defineProperty(navigator, "userAgentData", {
        configurable: true,
        value: { platform: hints.client },
      });
      Object.defineProperty(navigator, "platform", {
        configurable: true,
        value: hints.legacy,
      });
      Object.defineProperty(navigator, "userAgent", {
        configurable: true,
        value: hints.ua,
      });
      Object.defineProperty(navigator, "maxTouchPoints", {
        configurable: true,
        value: hints.client === "iOS" || !hints.client ? 5 : 0,
      });
    }, profile);
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const terminal = page.locator(".xca-terminal-window");
    const chrome = terminal.locator(".ui-terminal-surface__header");
    const input = page.locator("#xca-command-input");
    await expect(terminal).toHaveAttribute("data-titlebar", profile.expected);
    await expect(
      page.locator(".xca-terminal-prompt .ui-terminal-prompt__segment[data-tone='host']"),
    ).toHaveAttribute("data-icon", profile.expectedIcon);
    await expect(chrome.locator(".ui-terminal-surface__window-controls")).toHaveCount(
      profile.expected === "macos" ? 1 : 0,
    );
    await expect(chrome.getByRole("button")).toHaveCount(1);
    await input.fill("cd /community");
    await input.press("Enter");
    await expect(chrome.locator(".xca-terminal-directory")).toHaveText("/community");
    // Recorded commands keep the same host icon as the live prompt.
    // 已记录命令与实时命令行保持相同的主机图标。
    await expect(
      terminal.locator(".xca-terminal-command .ui-terminal-prompt__segment[data-tone='host']"),
    ).toHaveAttribute("data-icon", profile.expectedIcon);
    await input.fill("echo platform-output");
    await input.press("Enter");
    await expect(terminal.locator(".xca-terminal-line").last()).toHaveText("platform-output");
    await input.fill("preserved draft");
    const expand = chrome.getByRole("button", { name: "展开终端", exact: true });
    await expand.focus();
    await page.keyboard.press("Enter");
    await expect(terminal).toHaveClass(/xca-terminal-window--expanded/);
    await expect(chrome.getByRole("button", { name: "还原终端大小", exact: true })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await page.keyboard.press("Escape");
    await expect(terminal).not.toHaveClass(/xca-terminal-window--expanded/);
    await expect(input).toHaveValue("preserved draft");
    await expect(terminal).toHaveAttribute("data-titlebar", profile.expected);
    expect(errors).toEqual([]);
  });
}
