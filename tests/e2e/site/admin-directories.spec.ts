import { expect, type Locator, test } from "@playwright/test";
import { directory, installAccountFixture, member } from "../support/account-center";
import { fullRoles, roleSnapshot } from "../support/role-snapshot";

test.beforeEach(async ({ context }) => {
  await installAccountFixture(context);
  await context.route("**/api/v1/account/permissions", (route) =>
    route.fulfill({ json: roleSnapshot("membership_admin") }),
  );
});

for (const status of [401, 403]) {
  test(`member directory waits for manual retry after a ${status} despite a valid grant`, async ({
    page,
  }) => {
    let checks = 0;
    await page.route("**/api/v1/account/permissions", (route) =>
      route.fulfill({
        json: ++checks === 1 ? roleSnapshot("membership_admin") : roleSnapshot(...fullRoles),
      }),
    );
    let reads = 0;
    await page.route("**/api/v1/admin/members?*", (route) => {
      if (++reads > 1) return route.fulfill({ json: directory });
      const code = status === 401 ? "authentication_required" : "permission_denied";
      return route.fulfill({ status, json: { error: { code } } });
    });
    await page.goto("/admin/members");
    const members = page.getByTestId("admin-members");
    await expect(page.locator('a[href="/admin/roles"]')).toBeVisible();
    await expect(members).toContainText(/当前会话无法读取成员信息|This session cannot read/);
    expect(reads).toBe(1);
    await members.getByRole("button", { name: /重新读取|Read latest information/ }).click();
    const name = "Private Pending Applicant · Private-Pending";
    await expect(members.getByRole("link", { name })).toBeVisible();
    expect(reads).toBe(2);
  });
}

test("a revoked membership grant closes the directory after a denied read", async ({ page }) => {
  await page.route("**/api/v1/admin/members?*", async (route) => {
    await page.route("**/api/v1/account/permissions", (request) =>
      request.fulfill({ json: roleSnapshot() }),
    );
    await route.fulfill({ status: 403, json: { error: { code: "permission_denied" } } });
  });
  await page.goto("/admin/members");
  await expect(page.getByRole("main")).toContainText(/访问被拒绝|Access denied/);
  await expect(page.getByTestId("admin-members")).toHaveCount(0);
});

// DOM visibility alone cannot detect missing compositor tiles in a long list.
// 长列表出现合成图块漏绘时，DOM 仍可能报告元素可见。
async function expectFlatRows(rows: Locator, count: number) {
  await expect(rows).toHaveCount(count);
  await rows.last().scrollIntoViewIfNeeded();
  await expect(rows.last()).toBeInViewport();
  const descendants = rows.locator("*");
  const hasBlur = await descendants.evaluateAll((nodes) =>
    nodes.some((node) => getComputedStyle(node).backdropFilter !== "none"),
  );
  expect(hasBlur).toBe(false);
}

function id(index: number) {
  return `77bff44f-62f4-4e4f-aa94-${String(index).padStart(12, "0")}`;
}

test("a full member directory and status history share their panels' blur", async ({ page }) => {
  const members = Array.from({ length: 25 }, (_, index) => ({
    ...directory.members[0],
    user_id: id(index),
    login_name: `applicant-${index}`,
  }));
  await page.route("**/api/v1/admin/members?*", (route) =>
    route.fulfill({
      json: {
        ...directory,
        members,
        matched_accounts: members.length,
        statuses: { ...directory.statuses, pending: members.length, active: 0 },
      },
    }),
  );
  await page.goto("/admin/members");
  const results = page.getByTestId("admin-members").locator(".admin-panel").last();
  const links = results.getByRole("link");
  await expect(links).toHaveCount(members.length);
  await expect(results).toHaveCSS("backdrop-filter", /blur\(/);
  const moving = await results.evaluate(async (panel) => {
    const tint = getComputedStyle(panel).backgroundColor;
    const scrolled = Promise.withResolvers<void>();
    window.addEventListener("scroll", () => scrolled.resolve(), { once: true });
    window.scrollBy({ top: innerHeight / 2, behavior: "instant" });
    await scrolled.promise;
    const style = getComputedStyle(panel);
    return { filter: style.backdropFilter, sameTint: style.backgroundColor === tint };
  });
  expect(moving).toEqual({ filter: "none", sameTint: true });
  await expectFlatRows(results.locator("tbody tr"), members.length);
  await expect(links.last()).toBeInViewport();
  await expect(results).toHaveCSS("backdrop-filter", /blur\(/);
  const history = Array.from({ length: 50 }, (_, i) => ({
    previous_status: i % 2 ? "active" : "suspended",
    status: i % 2 ? "suspended" : "active",
    changed_at: new Date(Date.UTC(2026, 10, 1, 0, 59 - i)).toISOString(),
  }));
  await page.route(`**/api/v1/admin/members/${id(24)}`, (route) =>
    route.fulfill({
      json: {
        ...members[24],
        membership_status: "active",
        status_history: history,
        department_history: [],
      },
    }),
  );
  await links.last().click();
  const detail = page.getByTestId("admin-member-detail");
  await expectFlatRows(detail.locator("tbody tr"), history.length);
});

test("invitation recipients, statuses and creator badges do not sample separate backdrops", async ({
  page,
}) => {
  const invitations = Array.from({ length: 25 }, (_, i) => ({
    id: id(i),
    login_name: `guest-${i}`,
    masked_email: "g…@example.invalid",
    account_type: "portal",
    department_slugs: [],
    roles: [],
    status: "active",
    created_at: "2026-01-01T00:00:00Z",
    expires_at: "2027-01-01T00:00:00Z",
    creator_id: member.account.id,
    creator_login_name: member.profile.login_name,
    reason: null,
    used_at: null,
    revoked_at: null,
    user_id: null,
    operator: null,
  }));
  await page.route("**/api/v1/admin/invitations?*", (route) =>
    route.fulfill({ json: { invitations, next_cursor: null } }),
  );
  await page.goto("/admin/invitations");
  await expectFlatRows(page.getByTestId("invitation-row"), invitations.length);
  await expect(page.getByTestId("invitation-detail").last()).toHaveText("guest-24");
});

test("role candidates and current grants can share a long page without per-row blur", async ({
  page,
}) => {
  await page.route("**/api/v1/account/permissions", (route) =>
    route.fulfill({ json: roleSnapshot(...fullRoles) }),
  );
  const candidates = Array.from({ length: 25 }, (_, i) => ({
    user_id: id(i),
    login_name: `candidate-${i}`,
    real_name: "",
  }));
  const assignments = Array.from({ length: 25 }, (_, i) => ({
    id: id(50 + i),
    user_id: id(25 + i),
    role: "membership_admin",
    scope: { type: "global" },
    effective: true,
    granted_at: "2026-01-01T00:00:00Z",
    granted_by: member.account.id,
    grant_operator: null,
    grant_reason: "Membership review",
    grant_source: "web",
    revoked_at: null,
    revoked_by: null,
    revoke_operator: null,
    revoke_reason: null,
    revoke_source: null,
  }));
  await page.route("**/api/v1/rbac/candidates?*", (route) =>
    route.fulfill({ json: { candidates, next_cursor: null } }),
  );
  await page.route("**/api/v1/rbac/assignments?*", (route) =>
    route.fulfill({ json: { assignments, next_cursor: null } }),
  );
  await page.goto("/admin/roles");
  const rows = page.locator(".admin-table tbody tr");
  await expectFlatRows(rows, candidates.length + assignments.length);
});
