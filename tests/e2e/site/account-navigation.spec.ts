import { expect, type Page, test } from "@playwright/test";
import { SITE } from "../../../app/config/site";
import { directory, installAccountFixture, overview } from "../support/account-center";
import { roleSnapshot } from "../support/role-snapshot";

const tabs = (page: Page) => page.locator(".site-navigation [role=tab]");

test("a guest keeps the account out of the navigation tabs and the header controls", async ({
  page,
  context,
}) => {
  const fixture = await installAccountFixture(context);
  fixture.account = null;
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/about");
  await expect(tabs(page)).toHaveCount(SITE.navigation.length);
  await expect(page.locator(".site-header-wrap")).toHaveAttribute("data-xca-account", "guest");
  // The preferences cluster only carries language and theme; no sign-in action remains.
  // 偏好控件只保留语言与主题，不再有登录入口。
  await expect(page.locator(".site-controls a")).toHaveCount(0);
});

test("a signed-in visitor gains the account tab and loses it after signing out", async ({
  page,
  context,
}) => {
  const fixture = await installAccountFixture(context);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/about");
  const account = tabs(page).last();
  await expect(tabs(page)).toHaveCount(SITE.navigation.length + 1);
  await expect(account).toHaveText(/个人中心|Account/);
  // The joining tab arrives through the shared presence entrance, not as a hard insert.
  // 新加入的标签经由共享出现动效入场，而不是硬插入。
  await expect(account).toHaveClass(/nv-appear/);
  await expect(page.locator(".site-header-wrap")).toHaveAttribute("data-xca-account", "member");

  await account.click();
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByTestId("account-center")).toHaveAttribute("data-status", "ready");

  fixture.account = null;
  await page.reload();
  await expect(tabs(page)).toHaveCount(SITE.navigation.length);
});

test("the admin header morphs to the active sidebar icon and respects reduced motion", async ({
  page,
  context,
}) => {
  await installAccountFixture(context);
  await context.route("**/api/v1/account/permissions", (route) =>
    route.fulfill({ json: roleSnapshot("membership_admin") }),
  );
  await context.route("**/api/v1/admin/overview", (route) => route.fulfill({ json: overview }));
  await context.route("**/api/v1/admin/members?*", (route) => route.fulfill({ json: directory }));
  await context.route("**/api/v1/admin/invitations**", (route) =>
    route.fulfill({ json: { invitations: [], next_cursor: null } }),
  );
  await page.goto("/admin");

  const icon = page.locator(".admin-circuit [data-icon] path");
  const members = page.locator('.workspace-sidebar a[href="/admin/members"]');
  const invitations = page.locator('.workspace-sidebar a[href="/admin/invitations"]');
  await expect(icon).toBeVisible();
  const overviewMark = await icon.evaluate((path) => {
    const { width, height } = path.getBoundingClientRect();
    return { width, height, ink: getComputedStyle(path).stroke };
  });
  expect(overviewMark.width).toBeGreaterThan(overviewMark.height);
  for (const [link, reducedMotion] of [
    [members, "no-preference"],
    [invitations, "reduce"],
  ] as const) {
    await page.emulateMedia({ reducedMotion });
    const target = await link.locator("[data-icon] path").getAttribute("d");
    if (!target) throw new Error("Missing sidebar icon");
    await expect(icon).not.toHaveAttribute("d", target);
    const sample = await icon.evaluateHandle((path, end) => {
      const start = path.getAttribute("d");
      let interpolated = false;
      const observer = new MutationObserver(() => {
        const current = path.getAttribute("d");
        if (current && current !== start && current !== end) interpolated = true;
      });
      observer.observe(path, { attributes: true, attributeFilter: ["d"] });
      return () => {
        observer.disconnect();
        return { connected: path.isConnected, interpolated };
      };
    }, target);
    await link.click();
    await expect(icon).toHaveAttribute("d", target);
    expect(await sample.evaluate((read) => read())).toEqual({
      connected: true,
      interpolated: reducedMotion === "no-preference",
    });
  }
  await expect(icon).not.toHaveCSS("stroke", overviewMark.ink);
});
