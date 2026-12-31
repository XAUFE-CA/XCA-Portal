import { expect, type Page, test } from "@playwright/test";
import {
  alternate,
  installAccountFixture,
  member,
  openAccount,
  securityLink,
} from "../support/account-center";
import { fullRoles, rolePermissions, roleSnapshot } from "../support/role-snapshot";

test("the account panel hides incomplete role-management grants and displays all four valid roles", async ({
  page,
  context,
}) => {
  await installAccountFixture(context);
  let complete = false;
  await context.route("**/api/v1/account/permissions", (route) =>
    route.fulfill({
      json: complete
        ? roleSnapshot(...fullRoles)
        : roleSnapshot("access_admin", "activity_admin", "membership_admin"),
    }),
  );
  await openAccount(page);
  const panel = page.getByTestId("account-permissions");
  await expect(panel.getByRole("status")).toHaveAttribute("data-state", "unavailable");
  await expect(page.getByTestId("account-admin-entry")).toHaveCount(0);
  complete = true;
  await panel.getByRole("button", { name: /重试|Try again/ }).click();
  await expect(panel).toContainText(/全局管理员|Global administrator/);
  await expect(panel).toContainText(/包含 4 个角色|Includes 4 roles/);
  await expect(panel).not.toContainText(/运营管理员|Operations administrator/);
  await expect(panel).not.toContainText(/管理角色分配|Manages role assignments/);
  await expect(page.getByTestId("account-admin-entry")).toHaveCount(1);
  await test.info().attach("global-permissions", {
    body: await panel.screenshot({ animations: "disabled" }),
    contentType: "image/png",
  });
  const details = panel.getByRole("button", { name: /查看详情|View details/ });
  const dialog = page.getByRole("dialog", { name: /我的管理权限|My management permissions/ });
  for (const label of [/全局管理员|Global administrator/, /包含 4 个角色|Includes 4 roles/]) {
    const summary = panel.getByText(label);
    await summary.hover();
    expect(await details.evaluate((button) => button.matches(":hover"))).toBe(false);
    await summary.click();
    await expect(dialog).not.toBeVisible();
  }
  await details.click();
  await expect(dialog.getByRole("listitem")).toHaveCount(4);
  await expect(dialog).toContainText(/成员管理员|Membership administrator/);
  await expect(dialog).toContainText(/角色管理员|Role administrator/);
  await expect(dialog).toContainText(/内容管理员|Content administrator/);
  await expect(dialog).toContainText(/活动管理员|Activity administrator/);
  complete = false;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(dialog).toHaveCount(0);
  await expect(panel.getByRole("status")).toHaveAttribute("data-state", "unavailable");
  await expect(page.getByTestId("account-admin-entry")).toHaveCount(0);
});

test("a deep-linked admin page returns to grouped settings and survives resize and history", async ({
  page,
  context,
}) => {
  await installAccountFixture(context);
  await context.route("**/api/v1/account/permissions", (route) =>
    route.fulfill({ json: roleSnapshot(...fullRoles) }),
  );
  await context.route("**/api/v1/admin/audit*", (route) =>
    route.fulfill({ json: { events: [], next_cursor: null } }),
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/admin/audit");
  const nav = page.getByRole("navigation", { name: /后台导航|Administration navigation/ });
  const audit = nav.getByRole("link", { name: /操作审计|Audit log/ });
  const back = page.getByRole("button", { name: /返回个人中心|Back to account/ });
  const title = page.getByRole("heading", { name: /^(操作审计|Audit log)$/, level: 1 });
  await expect(title).toBeVisible();
  await expect(nav).toHaveCount(0);
  await back.click();
  await expect(page).toHaveURL(/\/account$/);
  await expect(audit).toBeVisible();
  expect(
    await audit.evaluate((el) => el.getBoundingClientRect().width / innerWidth),
  ).toBeGreaterThan(0.8);
  await audit.click();
  await expect(title).toBeInViewport();
  await page.goBack();
  await expect(audit).toBeInViewport();
  await page.goForward();
  await expect(title).toBeVisible();
  await page.setViewportSize({ width: 1024, height: 640 });
  await expect(audit).toHaveAttribute("aria-current", "page");
  await expect(audit).toBeInViewport({ ratio: 1 });
  for (const width of [768, 375, 320]) {
    await page.setViewportSize({ width, height: 640 });
    await expect(back).toBeInViewport({ ratio: 1 });
    await expect(nav).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
});

test("effective roles form one summary regardless of grant order, separate from membership", async ({
  page,
  context,
}) => {
  await installAccountFixture(context);
  await context.route("**/api/v1/account/permissions", (route) =>
    route.fulfill({
      json: roleSnapshot("membership_admin", "activity_admin", "content_admin"),
    }),
  );
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ colorScheme: "dark" });
  await openAccount(page);
  const panel = page.getByTestId("account-permissions");
  await expect(page.getByTestId("account-identity")).toContainText("账号已启用");
  await page.getByRole("link", { name: "概览", exact: true }).click();
  await expect(page.getByTestId("account-overview")).toContainText("在籍成员");
  await expect(panel).toContainText("运营管理员");
  await expect(panel).not.toContainText(/全局管理员|角色管理员/);
  await expect(panel).toContainText("包含 3 个角色");
  const details = panel.getByRole("button", { name: "查看详情" });
  await details.click();
  const dialog = page.getByRole("dialog", { name: "我的管理权限" });
  await expect(dialog.getByRole("listitem")).toHaveCount(3);
  await expect(dialog.getByText(/管理活动、报名与签到/)).toBeVisible();
  await page.setViewportSize({ width: 375, height: 360 });
  const last = dialog.getByRole("listitem").last();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  const close = dialog.getByRole("button", { name: "关闭", exact: true });
  await expect(close).toBeInViewport();
  await close.click();
  await expect(dialog).not.toBeVisible();
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await test.info().attach("operations-permissions", {
    body: await panel.screenshot({ animations: "disabled" }),
    contentType: "image/png",
  });
  await context.addCookies([{ name: "xca-locale", value: "en", url: page.url() }]);
  await page.reload();
  await expect(page.getByTestId("account-identity")).toContainText("Account enabled");
  await expect(panel).toContainText("Operations administrator");
  await expect(panel).toContainText("Includes 3 roles");
});

test("membership and activity grants alone do not confer operations or gallery access", async ({
  page,
  context,
}) => {
  await installAccountFixture(context);
  await context.route("**/api/v1/account/permissions", (route) =>
    route.fulfill({ json: roleSnapshot("activity_admin", "membership_admin") }),
  );
  await openAccount(page);
  const panel = page.getByTestId("account-permissions");
  await expect(panel).toContainText("包含 2 个角色");
  await expect(panel).not.toContainText(/运营管理员|全局管理员/);
  await expect(page.getByRole("link", { name: "作品审核" })).toHaveCount(0);
  await panel.getByRole("button", { name: "查看详情" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("成员管理员");
  await expect(dialog).toContainText("活动管理员");
  await expect(dialog).not.toContainText("内容管理员");
});

test("the role catalog explains grant bundles without treating them as extra assignments", async ({
  page,
  context,
}) => {
  await installAccountFixture(context);
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  const permissions = roleSnapshot(...fullRoles);
  await context.route("**/api/v1/account/permissions", (route) =>
    route.fulfill({ json: permissions }),
  );
  const releaseOverview = Promise.withResolvers<void>();
  let catalogReads = 0;
  await context.route("**/api/v1/admin/overview", async (route) => {
    await releaseOverview.promise;
    await route.fulfill({ json: { rbac: { total: 4, effective: 4, revoked: 0, recent: [] } } });
  });
  await context.route("**/api/v1/rbac/roles", async (route) => {
    catalogReads++;
    await route.fulfill({
      json: {
        roles: Object.entries(rolePermissions).map(([role, permissions]) => ({
          role,
          permissions,
          scope: { type: "global" },
          web_delegable: role !== "access_admin",
          requires_active_member: true,
        })),
      },
    });
  });
  try {
    await page.goto("/admin");
    const loading = page.locator(".admin-overview[aria-busy=true]");
    await expect(loading.locator(".management-roles li")).toHaveCount(fullRoles.length);
    await expect(loading.locator(".role-bundles")).toBeVisible();
    await expect(loading.locator("button, a")).toHaveCount(0);
    expect(catalogReads).toBe(0);
  } finally {
    releaseOverview.resolve();
  }
  const catalog = page.getByRole("region", { name: "角色目录" });
  await expect(catalog.getByRole("listitem")).toHaveCount(4);
  expect(catalogReads).toBe(1);
  const combinations = catalog.getByRole("region", { name: "角色组合" });
  const operations = combinations.getByText("运营管理员", { exact: true }).locator("+ dd");
  await expect(operations).toContainText("活动管理员");
  await expect(operations).toContainText("成员管理员");
  await expect(operations).toContainText("内容管理员");
  await expect(operations).not.toContainText("角色管理员");
  await expect(combinations.getByText("全局管理员", { exact: true }).locator("+ dd")).toContainText(
    "角色管理员",
  );
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 812 });
    // The glass shadow extends to the border. Only the content must fit the inner box.
    // 玻璃阴影延伸到边框，检查标题和内容本身是否超出内框。
    const fits = await catalog.evaluate((el) => {
      const card = el.getBoundingClientRect();
      return Array.from(el.children).every((child) => {
        const box = child.getBoundingClientRect();
        return (
          box.left >= card.left && box.right <= card.right && child.scrollWidth <= child.clientWidth
        );
      });
    });
    expect(fits).toBe(true);
    await test.info().attach(`role-catalog-${width}`, {
      body: await catalog.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });
  }
});

test("role candidates expose only adjacent pages and return to the previous cursor", async ({
  page,
  context,
}) => {
  await installAccountFixture(context);
  await context.route("**/api/v1/account/permissions", (route) =>
    route.fulfill({ json: roleSnapshot(...fullRoles) }),
  );
  await context.route("**/api/v1/rbac/assignments?*", (route) =>
    route.fulfill({ json: { assignments: [], next_cursor: null } }),
  );
  await context.route("**/api/v1/rbac/candidates?*", (route) => {
    const cursor = new URL(route.request().url()).searchParams.get("cursor");
    const candidate = { user_id: alternate.account.id, login_name: "first", real_name: "" };
    return route.fulfill({
      json:
        cursor === candidate.user_id
          ? { candidates: [], next_cursor: null }
          : { candidates: [candidate], next_cursor: candidate.user_id },
    });
  });
  await page.goto("/admin/roles");
  const candidates = page.getByRole("region", { name: /可授予角色的成员|Eligible members/ });
  const pager = candidates.getByRole("navigation", { name: /切换记录页|Browse record pages/ });
  const previous = pager.getByRole("button", { name: /上一页|Previous page/ });
  const next = pager.getByRole("button", { name: /下一页|Next page/ });
  await expect(candidates.getByText("first", { exact: true })).toBeVisible();
  await expect(pager.getByRole("button")).toHaveCount(2);
  await expect(previous).toBeDisabled();
  await next.click();
  await expect(candidates).toContainText(/没有符合条件的候选人|No eligible members match/);
  await expect(pager.getByRole("status")).toHaveText(/第 2 页|Page 2/);
  await expect(next).toBeDisabled();
  await previous.click();
  await expect(candidates.getByText("first", { exact: true })).toBeVisible();
  await expect(pager.getByRole("status")).toHaveText(/第 1 页|Page 1/);
  await expect(previous).toBeDisabled();
});

async function verifyGrantEmail(page: Page, preset: "operations_admin" | "full_admin") {
  const dialog = page.getByRole("dialog");
  const confirm = dialog.getByRole("button", { name: "Confirm grant" });
  const highRisk = preset === "full_admin";
  const target = { user_id: alternate.account.id, bundle: preset, scope: "global" };
  const flow = "C".repeat(43);
  const proof = "A".repeat(43);
  const steps: string[] = [];
  await page.route("**/api/v1/rbac/step-up/options", (route) => {
    expect(route.request().postDataJSON()).toEqual({
      ...(highRisk ? { method: "totp", code: "012345" } : { method: "email_otp" }),
      purpose: "rbac_bundle",
      target,
    });
    steps.push("options");
    return steps.length === 1
      ? route.fulfill({ status: 403, json: { error: { code: "recent_otp_required" } } })
      : route.fulfill({ json: { step_up_id: proof } });
  });
  await page.route("**/api/v1/auth/admin/email/code", (route) => {
    expect(route.request().headers()["x-xca-expected-user"]).toBe(member.account.id);
    expect(route.request().postDataJSON()).toEqual({});
    steps.push("send");
    return route.fulfill({
      status: 202,
      headers: { "Retry-After": "30" },
      json: { flow_id: flow, expires_at: new Date(Date.now() + 240_000).toISOString() },
    });
  });
  await page.route("**/api/v1/auth/admin/email/verify", (route) => {
    expect(route.request().headers()["x-xca-expected-user"]).toBe(member.account.id);
    expect(route.request().postDataJSON()).toEqual({ flow_id: flow, code: "098765" });
    steps.push("verify");
    return route.fulfill({ status: 204 });
  });
  await page.route("**/api/v1/rbac/assignments/bundle", (route) => {
    expect(route.request().postDataJSON()).toEqual({
      ...target,
      reason: "Approve appointment",
      step_up_id: proof,
    });
    steps.push("write");
    return route.fulfill({ status: 400, json: { error: { code: "invalid_or_expired_step_up" } } });
  });
  await confirm.click();
  await expect(dialog.getByRole("link")).toHaveCount(0);
  await dialog.getByTestId("admin-email-send").click();
  await dialog.getByTestId("admin-email-code").fill("098765");
  await dialog.getByTestId("admin-email-verify").click();
  await expect(dialog.getByTestId("admin-email-code")).toHaveCount(0);
  await expect(dialog.getByLabel("Reason for change")).toHaveValue("Approve appointment");
  if (highRisk) {
    await expect(dialog.getByLabel("6-digit authenticator code")).toHaveValue("");
    await expect(confirm).toBeDisabled();
    await expect(dialog.getByRole("radio", { name: "Use a Passkey" })).toBeEnabled();
    expect(steps).toEqual(["options", "send", "verify"]);
  } else {
    await expect(dialog.getByRole("alert")).toContainText("Verification expired");
    expect(steps).toEqual(["options", "send", "verify", "options", "write"]);
  }
}

test("mobile grants offer three roles and two bundles, requiring dual verification or Passkey for global access", async ({
  page,
  context,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Missing browser origin");
  await installAccountFixture(context);
  await context.addCookies([{ name: "xca-locale", value: "en", url: baseURL }]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await context.route("**/api/v1/account/permissions", (route) =>
    route.fulfill({ json: roleSnapshot(...fullRoles) }),
  );
  await context.route("**/api/v1/rbac/assignments?*", (route) =>
    route.fulfill({ json: { assignments: [], next_cursor: null } }),
  );
  await context.route("**/api/v1/rbac/candidates?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    expect(query.has("role")).not.toBe(query.has("bundle"));
    const login = query.get("bundle") ?? query.get("role");
    const candidate = {
      user_id: alternate.account.id,
      login_name: login,
      real_name: "Candidate",
    };
    return route.fulfill({ json: { candidates: [candidate], next_cursor: null } });
  });
  await page.goto("/admin/roles");
  const candidates = page.getByRole("region", { name: "Eligible members" });
  await expect(candidates).toContainText("Candidate · membership_admin");
  await expect(page.getByRole("heading", { name: "Role catalog" })).toHaveCount(0);
  const selector = candidates.getByRole("combobox", { name: "Role or bundle" });
  for (const [label, preset] of [
    ["Operations administrator", "operations_admin"],
    ["Global administrator", "full_admin"],
  ] as const) {
    await selector.click();
    await expect(page.getByRole("option")).toHaveCount(5);
    await expect(page.getByRole("option", { name: "Membership administrator" })).toBeVisible();
    await expect(page.getByRole("option", { name: "Content administrator" })).toBeVisible();
    await expect(page.getByRole("option", { name: "Activity administrator" })).toBeVisible();
    await expect(page.getByRole("option", { name: "Role administrator" })).toHaveCount(0);
    await page.getByRole("option", { name: label }).click();
    await expect(candidates).toContainText(preset);
    await candidates.getByRole("button", { name: "Grant role" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(label);
    await expect(dialog).toContainText("Membership administrator");
    await expect(dialog).toContainText("Content administrator");
    await expect(dialog).toContainText("Activity administrator");
    const otp = dialog.getByRole("radio", { name: "Use a recent email OTP" });
    const passkey = dialog.getByRole("radio", { name: "Use a Passkey" });
    await expect(passkey).toBeChecked();
    await dialog.getByLabel("Reason for change").fill("Approve appointment");
    if (preset === "full_admin") {
      await expect(dialog).toContainText("Role administrator");
      await expect(dialog).toContainText("at least 24 hours ago");
      await expect(otp).toHaveCount(0);
      await dialog.getByRole("radio", { name: "Use email OTP + TOTP" }).press("Space");
    } else {
      await otp.press("Space");
      await expect(otp).toBeChecked();
      await dialog.getByRole("radio", { name: "Use TOTP" }).press("Space");
    }
    const code = dialog.getByLabel("6-digit authenticator code");
    const confirm = dialog.getByRole("button", { name: "Confirm grant" });
    await code.fill("12345");
    await expect(confirm).toBeDisabled();
    await code.fill("012345");
    await expect(confirm).toBeEnabled();
    if (preset !== "full_admin") await otp.press("Space");
    await verifyGrantEmail(page, preset);
    await expect(passkey).not.toBeChecked();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dialog).toHaveCount(0);
  }
});

test("account center reloads effective roles after an invalidation event without showing private data in HTML", async ({
  page,
  context,
}) => {
  await installAccountFixture(context);
  let role = true;
  let status = 200;
  const assigned = roleSnapshot("membership_admin");
  const empty = roleSnapshot();
  await context.route("**/api/v1/account/permissions", (route) =>
    route.fulfill({
      status,
      json:
        status === 200
          ? role
            ? assigned
            : empty
          : { error: { code: status === 403 ? "permission_denied" : "service_unavailable" } },
    }),
  );
  const ssr = await page.request.get("/account");
  expect(ssr.headers()["cache-control"]).toContain("no-store");
  expect(await ssr.text()).not.toContain("membership_admin");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  await openAccount(page);
  await page.getByRole("link", { name: /^(概览|Overview)$/ }).click();
  const panel = page.getByTestId("account-permissions");
  await expect(panel).toContainText(/成员管理员|Membership administrator/);
  await panel.getByRole("button", { name: /查看详情|View details/ }).press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(/成员审计记录|membership audit records/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(panel).not.toContainText(/内容管理员|Content administrator/);
  await expect(panel).not.toContainText(
    /运营管理员|全局管理员|Operations administrator|Global administrator/,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );

  const another = await context.newPage();
  await another.goto("/account");
  const admin = another.getByTestId("account-admin-entry");
  await expect(admin).toHaveCount(1);
  const signal = () =>
    another.evaluate(() => {
      const channel = new BroadcastChannel("xca-auth");
      channel.postMessage({ type: "permissions-invalidated" });
      channel.close();
    });
  role = false;
  await signal();
  await expect(panel).toContainText(/没有管理角色|No management roles/);
  await page.getByRole("button", { name: /返回个人中心|Back to account/ }).click();
  await expect(page.getByTestId("account-admin-entry")).toHaveCount(0);
  await page.getByRole("link", { name: /^(概览|Overview)$/ }).click();
  status = 403;
  await signal();
  await expect(panel.getByRole("status")).toHaveAttribute("data-state", "denied");
  status = 503;
  await signal();
  await expect(panel).toContainText(/暂时无法获取权限|Permissions could not be loaded/);
  status = 200;
  const retry = panel.getByRole("button", { name: /重试|Try again/ });
  await retry.focus();
  await page.keyboard.press("Enter");
  await expect(panel).toContainText(/没有管理角色|No management roles/);
  role = true;
  await signal();
  await expect(panel).toContainText(/成员管理员|Membership administrator/);
  await page.getByRole("button", { name: /返回个人中心|Back to account/ }).click();
  await expect(page.getByTestId("account-admin-entry")).toHaveCount(1);
  await securityLink(another).click();
  await another.getByTestId("qa-logout").click();
  await expect(page.getByTestId("account-center")).toHaveAttribute("data-status", "guest");
  await expect(panel).toHaveCount(0);
});

test("permissions follow the HttpOnly cookie when it changes without an owner notification", async ({
  page,
  context,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Missing browser origin");
  await installAccountFixture(context);
  const cookie = { name: "fixture-account", url: baseURL, httpOnly: true };
  const second = { ...alternate, membership: member.membership };
  const account = async () => {
    const cookies = await context.cookies(baseURL);
    const value = cookies.find((entry) => entry.name === cookie.name)?.value;
    if (value === "first") return member;
    if (value === "second") return second;
    throw new Error("Missing fixture session");
  };
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await context.addCookies([
    { ...cookie, value: "first" },
    { name: "xca-locale", url: baseURL, value: "en" },
  ]);
  await context.route("**/api/v1/auth/session", async (route) => {
    const { account: subject, profile } = await account();
    await route.fulfill({
      json: {
        identity: { user_id: subject.id, user: profile.login_name, label: profile.login_name },
      },
    });
  });
  const profileRead = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await context.route("**/api/v1/account/me", async (route) => {
    const current = await account();
    profileRead.resolve();
    await release.promise;
    await route.fulfill({ json: current });
  });
  await context.route("**/api/v1/account/permissions", async (route) => {
    const current = await account();
    const manages = current === second;
    await route.fulfill({
      json: {
        ...(manages ? roleSnapshot("content_admin") : roleSnapshot()),
        user_id: current.account.id,
      },
    });
  });
  try {
    await page.goto("/account", { waitUntil: "domcontentloaded" });
    await profileRead.promise;
    await context.addCookies([{ ...cookie, value: "second" }]);
  } finally {
    release.resolve();
  }
  const panel = page.getByTestId("account-permissions");
  const subjectName = page.getByTestId("account-identity").getByRole("heading");
  await expect(subjectName).toHaveText(member.profile.real_name);
  await expect(panel.getByRole("status")).toHaveAttribute("data-state", "unavailable");
  await expect(panel).not.toContainText(/内容管理员|Content administrator/);
  await panel.getByRole("button", { name: /重试|Try again/ }).click();
  await expect(subjectName).toHaveText(alternate.profile.real_name);
  await expect(panel).toContainText("Content administrator");

  const checking = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  let sessions = 0;
  await context.route("**/api/v1/auth/session", async (route) => {
    sessions++;
    checking.resolve();
    await resume.promise;
    await route.fallback();
  });
  try {
    await page.evaluate(() => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await checking.promise;
    const status = panel.getByRole("status");
    await expect(status).toHaveAttribute("aria-busy", "false");
    await expect(status).toContainText("Content administrator");
    await page.evaluate(() => {
      const channel = new BroadcastChannel("xca-auth");
      channel.postMessage({ type: "permissions-invalidated" });
      channel.close();
    });
    await expect(status).toHaveAttribute("aria-busy", "true");
    await expect(status.locator(".skeleton-reveal__skeleton")).toBeVisible();
    await expect(panel).not.toContainText("Content administrator");
  } finally {
    resume.resolve();
  }
  await expect(panel).toContainText("Content administrator");
  expect(sessions).toBe(1);
});
