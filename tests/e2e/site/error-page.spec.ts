import { expect, test } from "@playwright/test";
import { useBriefEntry } from "../support/entry";

const missing = "/unlisted-page?detail=private-marker";

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("a missing page keeps the HTTP error and recovery links", async ({ page }) => {
    const response = await page.goto(missing, { waitUntil: "domcontentloaded" });
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "404 找不到这个页面" })).toBeVisible();
    await expect(page.getByRole("main")).not.toContainText("private-marker");
    await expect(page.getByRole("link", { name: "返回首页" })).toHaveAttribute("href", "/");
    await page.getByRole("link", { name: "活动中心" }).click();
    await expect(page).toHaveURL("/activities");
  });
});

test("an error page keeps preferences on reload and lets the keyboard return home", async ({
  page,
}) => {
  await useBriefEntry(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(missing);
  await page.getByRole("radio", { name: "English" }).click();
  await expect(page).toHaveTitle("404 Page not found · XCA Portal");
  await page.getByRole("radio", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const response = await page.reload();
  expect(response?.status()).toBe(404);
  const html = await response?.text();
  expect(html).toContain('lang="en"');
  expect(html).toContain('data-theme="dark"');
  expect(html).toContain("<title>404 Page not found · XCA Portal</title>");
  await expect(page.getByRole("heading", { name: "404 Page not found" })).toBeVisible();
  const home = page.getByRole("link", { name: "Go home" });
  await expect(home).toBeInViewport();
  const size = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    height: document.documentElement.scrollHeight,
  }));
  expect(size).toEqual(page.viewportSize());
  await home.press("Enter");
  await expect(page).toHaveURL("/");
  await expect(page.locator("#xca-command-input")).toBeVisible();
});
