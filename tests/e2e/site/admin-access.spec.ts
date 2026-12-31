import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import {
  alternate,
  directory,
  installAccountFixture,
  member,
  overview,
  profileLink,
} from "../support/account-center";
import { sampleRegionBrightness } from "../support/paint";
import { setThemePreference } from "../support/preferences";
import { fullRoles, roleSnapshot } from "../support/role-snapshot";

const pendingIdentity = "Private Pending Applicant · Private-Pending";

test("administration deep links stay private on SSR, distinguish guests and deny ordinary accounts", async ({
  page,
  context,
}) => {
  const fixture = await installAccountFixture(context);
  for (const section of ["members", "invitations", "audit", "gallery-audit", "roles"]) {
    const ssr = await page.request.get(`/admin/${section}`);
    expect(ssr.status()).toBe(200);
    expect(ssr.headers()["cache-control"]).toContain("no-store");
    expect(ssr.headers()["x-robots-tag"]).toContain("noindex");
    expect(ssr.headers()["referrer-policy"]).toBe("no-referrer");
    expect(await ssr.text()).not.toContain(member.account.id);
  }
  let reads = 0;
  await context.route("**/api/v1/admin/**", (route) => {
    reads++;
    return route.fulfill({ status: 403, json: { error: { code: "permission_denied" } } });
  });
  fixture.account = null;
  await page.goto("/admin/members");
  await expect(page.getByRole("main").getByRole("link")).toHaveAttribute("href", /^\/#/);
  fixture.account = member;
  await page.reload();
  await expect(page.getByRole("main")).toContainText(/访问被拒绝|Access denied/);
  expect(reads).toBe(0);
  await page.goto("/account");
  await expect(page.getByTestId("account-permissions")).toContainText(
    /没有管理角色|No management roles/,
  );
  await expect(page.getByTestId("account-admin-entry")).toHaveCount(0);
});

async function installMemberAdmin(context: BrowserContext) {
  await installAccountFixture(context);
  await context.route("**/api/v1/account/permissions", (route) =>
    route.fulfill({ json: roleSnapshot("membership_admin") }),
  );
}

async function invitationEditor(page: Page, url: string, full = false) {
  const context = page.context();
  await installMemberAdmin(context);
  if (full) {
    await page.route("**/api/v1/account/permissions", (route) =>
      route.fulfill({ json: roleSnapshot(...fullRoles) }),
    );
  }
  await context.addCookies([{ url, name: "xca-locale", value: "en" }]);
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await setThemePreference(page, "system");
  await page.route("**/api/v1/admin/invitations**", (route) => {
    expect(route.request().method()).toBe("GET");
    return route.fulfill({ json: { invitations: [], next_cursor: null } });
  });
  await page.goto("/admin/invitations");
  await page.getByTestId("invitation-batch-create").press("Enter");
}

test("editable invitations localize duplicate errors, isolate defaults and discard a cancelled review", async ({
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Missing test origin");
  await invitationEditor(page, baseURL);
  const add = page.getByTestId("invitation-add");
  const rows = page.getByTestId("invitation-editable-row");
  const review = page.getByTestId("invitation-review");
  const preset = page.getByTestId("invitation-preset");
  await expect(preset.getByRole("radio")).toHaveCount(2);
  await add.press("Enter");
  await expect(page.getByTestId("invitation-row-1-email")).toBeFocused();
  await page.getByTestId("invitation-row-1-email").fill("first@example.invalid");
  await page.getByTestId("invitation-row-1-login").fill("first");
  await page.getByTestId("invitation-row-1-display").fill("First");
  await page.getByTestId("invitation-reason").fill("Welcome new members");
  await expect(review).toBeEnabled();
  await add.click();
  await page.getByTestId("invitation-row-2-email").fill("FIRST@example.invalid");
  await page.getByTestId("invitation-row-2-login").fill("First");
  await page.getByTestId("invitation-row-2-display").fill("Second");
  await expect(rows.nth(1)).toContainText("This email appears earlier");
  await expect(rows.nth(1)).toContainText("This username appears earlier");
  await expect(review).toBeDisabled();
  await page.getByTestId("invitation-row-2-email").fill("second@example.invalid");
  await page.getByTestId("invitation-row-2-login").fill("second");
  await preset.getByRole("radio", { name: "Society member" }).press("Space");
  await preset.getByRole("checkbox", { name: "Events" }).press("Space");
  const custom = rows.nth(1).getByRole("checkbox", { name: "Customize this recipient" });
  await custom.press("Space");
  await expect(rows.nth(1).getByRole("radio")).toHaveCount(2);
  await rows.nth(1).getByRole("radio", { name: "Portal account" }).press("Space");
  await page.getByRole("radio", { name: "Single", exact: true }).click();
  await expect(preset.getByRole("radio", { name: "Portal account" })).toBeChecked();
  await expect(page.getByTestId("invitation-reason")).toHaveValue("");
  await preset.getByRole("radio", { name: "Society member" }).press("Space");
  await preset.getByRole("checkbox", { name: "AI", exact: true }).press("Space");
  await preset.getByRole("radio", { name: "Portal account" }).press("Space");
  await expect(preset.getByRole("checkbox")).toHaveCount(0);
  await preset.getByRole("radio", { name: "Society member" }).press("Space");
  await expect(preset.getByRole("checkbox", { name: "AI", exact: true })).not.toBeChecked();
  await page.getByRole("radio", { name: "Batch", exact: true }).click();
  await expect(custom).toBeChecked();
  await review.click();
  const preview = page.getByTestId("invitation-preview");
  await expect(preview.locator("tbody tr").first()).toContainText("Society member · Events");
  await expect(page.getByText("Operator", { exact: true }).locator("+ dd")).toHaveText(
    `${member.profile.real_name} · ${member.profile.login_name}`,
  );
  await expect(preview.locator("tbody tr").last()).toContainText("Portal account");
  await page.getByTestId("invitation-edit").press("Enter");
  await custom.press("Space");
  await rows.first().getByTestId("invitation-remove").press("Enter");
  await expect(page.getByTestId("invitation-row-1-login")).toHaveValue("second");
  await expect(rows).toHaveCount(1);
  await review.click();
  await expect(preview).not.toContainText("first@example.invalid");
  await expect(preview).toContainText("Society member · Events");
  await page.getByTestId("invitation-cancel").click();
  await page.getByTestId("invitation-batch-create").click();
  await expect(page.getByTestId("invitation-list")).toHaveValue("");
  await expect(preset.getByRole("radio", { name: "Portal account" })).toBeChecked();
});

test("a full administrator reviews roles per recipient", async ({ page, baseURL }) => {
  if (!baseURL) throw new Error("Missing test origin");
  await invitationEditor(page, baseURL, true);
  const preset = page.getByTestId("invitation-preset");
  const rows = page.getByTestId("invitation-editable-row");
  await expect(preset.getByRole("radio")).toHaveCount(7);
  for (const name of [
    "Membership administrator",
    "Activity administrator",
    "Content administrator",
  ])
    await expect(preset.getByRole("radio", { name, exact: true })).toBeVisible();
  await expect(preset.getByRole("radio", { name: "Role administrator" })).toHaveCount(0);
  await preset.getByRole("radio", { name: "Global administrator" }).press("Space");
  await preset.getByRole("checkbox", { name: "Events" }).press("Space");
  await page
    .getByTestId("invitation-list")
    .fill("a@example.invalid,a,Alex\nb@example.invalid,b,Bo");
  await page.getByTestId("invitation-convert").press("Enter");
  await rows.last().getByRole("checkbox", { name: "Customize this recipient" }).press("Space");
  await preset.getByRole("radio", { name: "Operations administrator" }).press("Space");
  await expect(rows.last().getByRole("radio", { name: "Global administrator" })).toBeChecked();
  await page.getByTestId("invitation-reason").fill("Approve volunteers");
  await page.getByTestId("invitation-review").click();
  const preview = page.getByTestId("invitation-preview").locator("tbody tr");
  const ops = "Activity administrator, Content administrator, Membership administrator";
  await expect(preview.first()).toContainText(`Events · Operations administrator (${ops})`);
  await expect(preview.last()).toContainText(`Global administrator (Role administrator, ${ops})`);
  const scope = page.getByTestId("invitation-full-scope");
  await expect(scope).toContainText("review Showcase submissions");
  await expect(scope).toContainText("grant global administrator access");
  await expect(page.getByTestId("invitation-otp")).toHaveCount(0);
  await page.getByRole("button", { name: "Use email OTP + TOTP" }).click();
  await expect(page.getByText(/at least 24 hours ago/)).toBeVisible();
  await page.getByLabel("6-digit authenticator code").fill("012345");
  await expect(page.getByRole("button", { name: "Confirm with TOTP" })).toBeEnabled();
  await page.getByTestId("invitation-edit").click();
  await preset.getByRole("radio", { name: "Content administrator" }).press("Space");
  await rows.last().getByRole("radio", { name: "Portal account" }).press("Space");
  await page.getByTestId("invitation-review").click();
  await expect(preview.first()).toContainText("Events · Content administrator");
  await expect(preview.first()).not.toContainText(
    /Membership administrator|Activity administrator/,
  );
  await expect(preview.last()).toContainText("Portal account");
  await expect(preview.last()).not.toContainText("administrator");
  await expect(page.getByTestId("invitation-full-scope")).toHaveCount(0);
  await expect(page.getByTestId("invitation-otp")).toBeVisible();
  await page.getByRole("button", { name: "Use TOTP" }).click();
  await expect(page.getByLabel("6-digit authenticator code")).toHaveValue("");
});

test("global invitation revocation requires full access and Passkey or dual verification", async ({
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Missing test origin");
  await invitationEditor(page, baseURL, true);
  const id = alternate.account.id;
  const json = {
    id,
    login_name: "volunteer",
    masked_email: "v…@example.invalid",
    account_type: "member",
    department_slugs: ["ai"],
    roles: [...fullRoles],
    status: "active",
    created_at: "2026-01-01T00:00:00Z",
    expires_at: "2027-01-01T00:00:00Z",
    creator_id: member.account.id,
    creator_login_name: "CurrentCreator",
    reason: "Approved",
    used_at: null,
    revoked_at: null,
    user_id: null,
    operator: null,
  };
  await page.route(`**/api/v1/admin/invitations/${id}`, (route) => route.fulfill({ json }));
  const detail = page.getByTestId("invitation-detail-preset");
  for (const access of [false, true]) {
    json.roles = fullRoles.filter(
      (role) => role !== "content_admin" && (access || role !== "access_admin"),
    );
    await page.goto(`/admin/invitations?id=${id}`);
    await expect(detail).toContainText("Membership administrator");
    await expect(detail).toContainText("Activity administrator");
    await expect(detail).not.toContainText(
      /Content administrator|Operations administrator|Global administrator/,
    );
    await page.getByTestId("invitation-revoke").click();
    await page.getByTestId("invitation-reason").fill("Replace historical grant");
    await page.getByTestId("invitation-review").click();
    const preview = page.getByTestId("invitation-preview-preset");
    await expect(preview).toContainText("Membership administrator");
    await expect(preview).not.toContainText("Content administrator");
    if (access) {
      await expect(preview).toContainText("Role administrator");
      await expect(page.getByTestId("invitation-otp")).toHaveCount(0);
    }
  }
  json.roles = [...fullRoles];
  await page.goto(`/admin/invitations?id=${id}`);
  await expect(detail).toContainText("Global administrator");
  await expect(page.getByTestId("invitation-summary")).toContainText("CurrentCreator");
  await page.getByTestId("invitation-revoke").click();
  await page.getByTestId("invitation-reason").fill("Composition changed");
  await page.getByTestId("invitation-review").click();
  await expect(page.getByTestId("invitation-preview-preset")).toContainText("Role administrator");
  await expect(page.getByTestId("invitation-otp")).toHaveCount(0);
  await expect(page.getByTestId("invitation-confirm")).toBeVisible();
  await expect(page.getByRole("button", { name: "Use email OTP + TOTP" })).toBeVisible();
  await page.unroute("**/api/v1/account/permissions");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(detail).toContainText("Global administrator");
  await expect(page.getByTestId("invitation-revoke")).toHaveCount(0);
  await expect(page.getByTestId("invitation-confirm")).toHaveCount(0);
});

async function prepareLongBatch(page: Page) {
  const list = page.getByTestId("invitation-list");
  const convert = page.getByTestId("invitation-convert");
  await list.fill("one@example.invalid,one,One,extra");
  await expect(convert).toBeDisabled();
  await list.fill(
    Array.from({ length: 21 }, (_, i) => `p${i}@example.invalid,p${i},Name`).join("\n"),
  );
  await expect(convert).toBeDisabled();
  await expect(page.getByTestId("invitation-errors")).toContainText("up to 20 recipients");
  const long = "a".repeat(120);
  await list.fill(`${long}@example.invalid\t${long}\tGuest, One\n\nmissing,guest,Two`);
  await expect(page.getByTestId("invitation-errors")).toContainText("Line 3");
  await convert.click();
  const rows = page.getByTestId("invitation-editable-row");
  await expect(rows.nth(1)).toContainText("Enter a valid email address");
  await page.getByTestId("invitation-row-2-email").fill("two@example.invalid");
  await expect(rows.nth(1)).toContainText("Reserved names are not allowed");
  await page.getByTestId("invitation-row-2-login").fill("guest-two");
  const preset = page.getByTestId("invitation-preset");
  await preset.getByRole("radio", { name: "Global administrator" }).press("Space");
  for (const name of ["Networks", "Hardware", "AI", "Events"])
    await preset.getByRole("checkbox", { name, exact: true }).press("Space");
  await page.getByTestId("invitation-reason").fill("Welcome new members");
  return rows;
}

async function expectInvitationFit(page: Page) {
  expect(
    await page.evaluate(() => {
      const root = document.documentElement;
      return (
        root.scrollWidth <= innerWidth &&
        Array.from(
          document.querySelectorAll('[data-testid="admin-invitations"] :is(input,button,td)'),
        ).every((el) => {
          const bounds = el.getBoundingClientRect();
          return bounds.left >= -1 && bounds.right <= innerWidth + 1;
        })
      );
    }),
  ).toBe(true);
}

test("invitation editor and long previews fit mobile and desktop in both color schemes", async ({
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Missing test origin");
  await invitationEditor(page, baseURL, true);
  const rows = await prepareLongBatch(page);
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 840 });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await expectInvitationFit(page);
      const heading = rows.first().getByRole("heading").first();
      await heading.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
      // Sample the blank space between the row label and its action, not anti-aliased glyphs.
      // 取行号与操作按钮之间的空白，避开文字抗锯齿像素。
      const clip = await rows
        .first()
        .locator("header")
        .evaluate((el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return {
            x: Math.floor(x + width / 2),
            y: Math.floor(y + height / 2),
            width: 8,
            height: 4,
          };
        });
      const painted = expect.poll(() => sampleRegionBrightness(page, clip));
      if (colorScheme === "light") await painted.toBeGreaterThan(175);
      else await painted.toBeLessThan(100);
      await test.info().attach(`invitation-editor-${width}-${colorScheme}`, {
        body: await page.screenshot({ animations: "disabled" }),
        contentType: "image/png",
      });
      const review = page.getByTestId("invitation-review");
      await expect(review).toBeEnabled();
      await review.click();
      const preview = page.getByTestId("invitation-preview");
      await expect(preview).toContainText("Guest, One");
      await expect(preview).toContainText("AI, Events, Hardware, Networks");
      await expect(preview).toContainText("Global administrator");
      await expect(page.getByTestId("invitation-otp")).toHaveCount(0);
      await expectInvitationFit(page);
      if (width === 1280) {
        const line = preview.getByRole("columnheader", { name: "Line", exact: true });
        expect(
          await line.evaluate((el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            return range.getClientRects().length;
          }),
        ).toBe(1);
      }
      await preview.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
      await test.info().attach(`invitation-preview-${width}-${colorScheme}`, {
        body: await page.screenshot({ animations: "disabled" }),
        contentType: "image/png",
      });
      await page.getByTestId("invitation-edit").click();
    }
  }
});

test("an invitation batch at capacity cannot add a row and loses its private preview on permission loss", async ({
  page,
  context,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Missing test origin");
  await invitationEditor(page, baseURL);
  const recipients = Array.from(
    { length: 20 },
    (_, i) => `private${i}@example.invalid,p${i},Person ${i}`,
  );
  await page.getByTestId("invitation-list").fill(recipients.join("\n"));
  const checked = page.waitForResponse("**/api/v1/account/permissions");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await checked;
  await expect(page.getByTestId("invitation-list")).toHaveValue(recipients.join("\n"));
  await page.getByTestId("invitation-convert").click();
  await expect(page.getByTestId("invitation-add")).toBeDisabled();
  await expect(page.getByTestId("invitation-row-20-email")).toHaveCSS("backdrop-filter", "none");
  await page.getByTestId("invitation-reason").fill("Approve intake");
  await page.getByTestId("invitation-review").click();
  await expect(page.getByTestId("invitation-preview").locator("tbody tr")).toHaveCount(20);
  await context.route("**/api/v1/account/permissions", (route) =>
    route.fulfill({ json: { user_id: member.account.id, roles: [], permissions: [] } }),
  );
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("main")).toContainText("Access denied");
  await expect(page.getByTestId("admin-invitations")).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      JSON.stringify([location.href, history.state, localStorage, sessionStorage]).includes(
        "private19@example.invalid",
      ),
    ),
  ).toBe(false);
});

test("account security keeps passkey and role details clear over a changing backdrop", async ({
  page,
  context,
}) => {
  await installMemberAdmin(context);
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.route("**/api/v1/auth/passkeys/capabilities", (route) =>
    route.fulfill({ json: { authentication: false, management: false } }),
  );
  await page.goto("/account");

  const status = page.getByTestId("account-passkey-status");
  await expect(status).toContainText(/本站未启用通行密钥管理|Passkey management is disabled/);
  const role = page.getByTestId("account-permissions").getByRole("status");
  await expect(role).toContainText(/成员管理员|Membership administrator/);
  const panel = page.getByTestId("account-overview").locator("section").filter({ has: status });
  await expect(panel).toHaveCSS("backdrop-filter", /blur\(/);
  await expect(role).toHaveCSS("backdrop-filter", "none");
  await status.scrollIntoViewIfNeeded();
  const gap = await status.evaluate((el) => {
    const { x, y } = el.getBoundingClientRect();
    return { x: Math.floor(x + 14), y: Math.floor(y) - 6, width: 12, height: 4 };
  });
  const brightness = () => sampleRegionBrightness(page, gap);
  const before = await brightness();
  const backdrop = await page.addStyleTag({
    content: "main { background: var(--neoverse-color-text-primary); }",
  });
  await expect.poll(brightness).toBeLessThan(before - 5);
  await backdrop.evaluate((style) => document.head.removeChild(style));
  await expect.poll(async () => Math.abs((await brightness()) - before)).toBeLessThan(5);
});

test("admin pages share one glass renderer without duplicate blur", async ({ page, context }) => {
  await installMemberAdmin(context);
  await page.emulateMedia({ colorScheme: "light" });
  const event = {
    id: "1103d37e-3b90-4b51-b279-29955df52d0b",
    domain: "membership",
    operation: "membership.created",
    target_type: "membership",
    target_user_id: member.account.id,
    actor_source: "web",
    occurred_at: "2026-04-05T04:00:00Z",
  };
  await page.route("**/api/v1/admin/audit*", (route) =>
    route.fulfill({ json: { events: [event], next_cursor: null } }),
  );
  await page.goto("/admin/audit");

  const panel = page.getByRole("region", { name: /^(审计记录|Audit records)$/ });
  const table = panel.getByRole("table");
  await expect(table.getByRole("link")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-neoverse-glass-renderer", "webgl");
  await expect(page.locator("canvas[data-neoverse-glass-renderer-canvas]")).toHaveCount(1);
  await expect(panel).toHaveCSS("backdrop-filter", /blur\(/);
  await expect(table).toHaveCSS("backdrop-filter", "none");
  await expect(panel.locator("[data-ui-table-region]:has(a)")).toHaveCSS("box-shadow", "none");
  const input = page.locator('.admin-panel input[name="operator"]');
  await expect(input).toHaveCSS("backdrop-filter", /blur\(/);
  const edgeSampling = await page
    .locator(".site-header, .workspace-sidebar, .admin-panel")
    .evaluateAll((els) =>
      els.some((el) => {
        const e = getComputedStyle(el, "::before");
        return e.display !== "none" && e.content !== "none" && e.backdropFilter !== "none";
      }),
    );
  expect(edgeSampling).toBe(false);

  const header = table.getByRole("columnheader").first();
  await expect(header).toHaveCSS("border-block-end-style", "solid");

  await page.locator('a[href="/account"]').first().click();
  await expect(page).toHaveURL(/\/account/);
  await expect(page.locator("canvas[data-neoverse-glass-renderer-canvas]")).toHaveCount(1);
  await expect(page.locator("html")).toHaveAttribute("data-neoverse-glass-renderer", "webgl");
});

test.describe("audit time filters", () => {
  test.use({ timezoneId: "Asia/Shanghai", reducedMotion: "reduce" });

  test("an open range crosses midnight in UTC and clearing its date removes the time", async ({
    page,
    context,
    baseURL,
  }) => {
    if (!baseURL) throw new Error("Missing test origin");
    await installMemberAdmin(context);
    await context.addCookies([{ url: baseURL, name: "xca-locale", value: "zh-CN" }]);
    await page.clock.install({ time: new Date("2026-04-05T12:00:00+08:00") });
    const audit = "**/api/v1/admin/audit*";
    await page.route(audit, (route) => route.fulfill({ json: { events: [], next_cursor: null } }));
    await page.goto("/admin/audit");
    await expect(page.getByText("没有符合条件的可见记录。")).toBeVisible();
    const from = page.getByRole("button", { name: "开始时间（本地时间）", exact: true });
    const time = page.getByRole("textbox", { name: "开始时间（本地时间）" });
    const apply = page.getByRole("button", { name: "应用筛选" });
    await from.click();
    await page.getByRole("button", { name: "今天", exact: true }).click();
    await time.fill("2400");
    await apply.click();
    await expect(page.getByRole("form").getByRole("alert")).toContainText("23:59");
    await time.fill("0129");
    const adjust = page.getByRole("button", { name: "调整开始时间（本地时间）", exact: true });
    const hour = page.getByRole("listbox", { name: "小时" });
    const minute = page.getByRole("listbox", { name: "分钟" });
    await adjust.click();
    await hour.getByRole("option", { name: "02", exact: true }).click();
    await expect(hour.getByRole("option", { selected: true })).toHaveText("02");
    await page.getByRole("button", { name: "取消", exact: true }).click();
    await expect(adjust).toBeFocused();
    await expect(time).toHaveValue("01:29");
    await adjust.click();
    await expect(hour.getByRole("option", { selected: true })).toHaveText("01");
    await minute.press("ArrowDown");
    await page.getByRole("button", { name: "完成", exact: true }).click();
    await expect(time).toHaveValue("01:30");
    const [filtered] = await Promise.all([page.waitForRequest(audit), apply.click()]);
    const params = new URL(filtered.url()).searchParams;
    expect(params.get("from")).toBe("2026-04-04T17:30:00.000Z");
    expect(params.has("to")).toBe(false);
    await from.click();
    await page.getByRole("button", { name: "清除日期" }).click();
    await expect(time).toBeDisabled();
    await expect(adjust).toBeDisabled();
    await expect(time).toHaveValue("");
    const [cleared] = await Promise.all([page.waitForRequest(audit), apply.click()]);
    expect(new URL(cleared.url()).searchParams.has("from")).toBe(false);
  });

  test("the floating year list scrolls without native scrollbar arrows", async ({
    context,
    page,
  }) => {
    await installMemberAdmin(context);
    await page.route("**/api/v1/admin/audit*", (route) =>
      route.fulfill({ json: { events: [], next_cursor: null } }),
    );
    await page.goto("/admin/audit");
    await page.getByRole("button", { name: /^(开始时间|From \(local time\))/ }).click();
    await page.getByRole("button", { name: /^(年份|Year)$/ }).click();
    const years = page.getByRole("region", { name: /^(年份|Year)$/ });
    await expect(years).toBeVisible();
    const before = await years.evaluate((el) => el.scrollTop);
    await years.hover();
    await page.mouse.wheel(0, before > 0 ? -160 : 160);
    await expect.poll(() => years.evaluate((el) => el.scrollTop)).not.toBe(before);
    await expect(years).toHaveCSS("scrollbar-width", "none");
    expect(await years.evaluate((el: HTMLElement) => el.offsetWidth - el.clientWidth)).toBe(0);
  });
});

test("the portal keeps administration inside the account sidebar and guards a draft on entry", async ({
  page,
  context,
}) => {
  await installMemberAdmin(context);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await context.route("**/api/v1/admin/overview", (route) => route.fulfill({ json: overview }));
  await page.goto("/about");
  const account = page.getByRole("tab", { name: /个人中心|Account/ });
  await expect(account).toBeVisible();
  await expect(page.locator('a[href^="/admin"]')).toHaveCount(0);
  await account.click();
  await profileLink(page).click();
  await page.getByTestId("profile-bio").fill("Unsaved changes");
  await page.getByTestId("account-admin-entry").click();
  await page.getByRole("button", { name: /继续编辑|Keep editing/ }).click();
  await expect(page.getByTestId("profile-bio")).toHaveValue("Unsaved changes");
  await page.getByTestId("account-admin-entry").click();
  await page.getByRole("button", { name: /放弃改动|Discard changes/ }).click();
  await expect(page.getByRole("link", { name: pendingIdentity, exact: true })).toBeVisible();
  await expect(account).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".site-header-wrap")).toHaveCount(1);
  await expect(page.locator(".site-controls")).toHaveCount(1);
  await expect(page.locator('.site-header-wrap a[href^="/admin"]')).toHaveCount(0);
  await expect(page.locator('a[href="/admin/roles"]')).toHaveCount(0);
  await profileLink(page).click();
  await expect(page.getByTestId("profile-bio")).toHaveValue(member.profile.bio);
  await page.goto("/admin/roles");
  await expect(page.getByRole("main")).toContainText(/访问被拒绝|Access denied/);
  await expect(page.getByRole("region", { name: /可授予角色的成员|Eligible members/ })).toHaveCount(
    0,
  );
});

test("switching account and admin sections keeps the live sidebar outside page transitions", async ({
  page,
  context,
}) => {
  await installMemberAdmin(context);
  await context.route("**/api/v1/admin/overview", (route) => route.fulfill({ json: overview }));
  await context.route("**/api/v1/admin/members?*", (route) => route.fulfill({ json: directory }));
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/account");
  const entry = page.getByTestId("account-admin-entry");
  const original = await entry.elementHandle();
  const captured = await page.evaluateHandle(() => {
    let occurred = false;
    const observer = new MutationObserver(() => {
      occurred = true;
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-xca-route-capture"],
    });
    return () => {
      observer.disconnect();
      return occurred;
    };
  });
  await entry.click();
  await expect(page.getByRole("link", { name: pendingIdentity, exact: true })).toBeVisible();
  await page.getByRole("link", { name: /^(成员管理|Members)$/ }).click();
  const members = page.getByTestId("admin-members");
  await expect(members.getByRole("link", { name: pendingIdentity, exact: true })).toBeVisible();
  await expect(members.getByText(/^(成员总数|Total members)$/).locator("+ dd")).toHaveText("1");
  await profileLink(page).click();
  await expect(page.getByTestId("profile-bio")).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId("admin-members")).toBeVisible();
  await page.goForward();
  await expect(page.getByTestId("profile-bio")).toBeVisible();
  expect(await original.evaluate((link) => link.isConnected)).toBe(true);
  expect(await captured.evaluate((read) => read())).toBe(false);
});

test("mobile admin navigation follows effective permissions and ignores a late response after an account switch", async ({
  page,
  context,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Missing test origin");
  const f = await installAccountFixture(context);
  await context.addCookies([{ url: baseURL, name: "xca-locale", value: "en" }]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await context.route("**/api/v1/account/permissions", (route) =>
    route.fulfill({
      json: {
        ...(f.account === member ? roleSnapshot("membership_admin") : roleSnapshot()),
        user_id: f.account?.account.id,
      },
    }),
  );
  f.account = member;
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const delivered = Promise.withResolvers<void>();
  await context.route("**/api/v1/admin/overview", async (route) => {
    expect(route.request().headers()["x-xca-expected-user"]).toBe(member.account.id);
    entered.resolve();
    await release.promise;
    try {
      await route.fulfill({ json: overview });
    } finally {
      delivered.resolve();
    }
  });
  await page.goto("/account");
  const entry = page.getByTestId("account-admin-entry");
  const nav = page.getByRole("navigation", { name: "Administration navigation" });
  await expect(entry).toBeVisible();
  await expect(nav.getByRole("link", { name: "Members" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Invitations" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Roles" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Review projects" })).toHaveCount(0);
  await entry.press("Enter");
  await entered.promise;
  try {
    await expect(nav).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Back to account" })).toBeInViewport();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("radiogroup")).toHaveCount(0);
    await expect(
      page.locator(".site-navigation").getByRole("link", { name: "Account" }),
    ).toHaveAttribute("aria-current", "page");
    await page.locator(".site-menu").getByRole("button").click();
    await expect(page.getByRole("radiogroup", { name: "Language" })).toHaveCount(1);
    await expect(page.getByRole("radiogroup", { name: "Theme" })).toHaveCount(1);
    await page.keyboard.press("Escape");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    f.account = alternate;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(page.getByRole("main")).toContainText("Access denied");
  } finally {
    release.resolve();
  }
  await delivered.promise;
  await expect(page.getByRole("main")).not.toContainText("Private Pending Applicant");
  await expect(page.locator(".site-header-wrap")).toHaveCount(1);
  await page.getByRole("button", { name: "Back to account" }).click();
  await expect(page.getByTestId("account-identity")).toContainText(alternate.profile.real_name);
  await expect(nav).toHaveCount(0);
});
