import { expect, type Page, test } from "@playwright/test";
import type { components } from "../../../backend/api/openapi.generated";
import {
  alternate,
  installAccountFixture,
  member,
  openAccount,
  returnFocus,
} from "../support/account-center";
import { roleSnapshot } from "../support/role-snapshot";

test.use({ reducedMotion: "reduce", timezoneId: "Asia/Shanghai" });

const path = "/admin/gallery-audit";
const audit = "**/api/v1/gallery/audit*";
const cursor = "Q3Vyc29yXzI";
const root = "f9f2a658-a528-4ba1-9b4f-03c505d83756";
const reason = `<b>需要补充说明</b> ${"a".repeat(120)}`;
type AuditEvent = components["schemas"]["GalleryAuditEvent"];
type AuditPage = components["schemas"]["GalleryAuditPage"];
const recent: AuditEvent = {
  id: "a6954867-e0d4-4614-b356-32dd48a5fa72",
  operation: "rejected",
  project_id: "29079579-a1aa-4322-9a88-7f02ad7d4ff8",
  root_id: root,
  actor_id: member.account.id,
  occurred_at: "2026-04-05T03:45:00Z",
  reason,
};
const older: AuditEvent = {
  ...recent,
  id: "32cc4340-4fbe-4014-8b36-fe221bc72d83",
  project_id: "99d93c30-a7b1-4cf2-b956-d2ac21842fe4",
  occurred_at: "2026-04-04T17:30:00Z",
  reason: "请更换预览链接",
};
const automatic: AuditEvent = {
  id: "e825c80b-174b-4f93-a09a-e97cd67ad56d",
  operation: "auto_purge",
  project_id: "5e7c924c-b59d-4071-ab86-044cadd94185",
  root_id: "5e7c924c-b59d-4071-ab86-044cadd94185",
  actor_id: null,
  reason: null,
  occurred_at: "2026-04-05T04:00:00Z",
};

function result(event: AuditEvent, next: string | null = null): AuditPage {
  return { events: [event], next_cursor: next };
}

async function asContentAdmin(page: Page) {
  const fixture = await installAccountFixture(page.context());
  await page.route("**/api/v1/account/permissions", (route) =>
    route.fulfill({
      json: { ...roleSnapshot("content_admin"), user_id: fixture.account?.account.id },
    }),
  );
  return fixture;
}

function records(page: Page) {
  return page.getByRole("table", { name: "审计记录" });
}

test("a standalone content administrator can reach only project reviews and content audit", async ({
  page,
}) => {
  await asContentAdmin(page);
  const response = await page.request.get("/admin/gallery-reviews");
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("no-store");
  expect(response.headers()["x-robots-tag"]).toContain("noindex");
  expect(response.headers()["referrer-policy"]).toBe("no-referrer");
  expect(await response.text()).not.toContain(member.account.id);
  const unrelated: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (/^\/api\/v1\/(admin|rbac)\//.test(url.pathname)) unrelated.push(url.pathname);
  });
  await page.route(audit, (route) => {
    expect(route.request().method()).toBe("GET");
    expect(route.request().headers()["x-xca-expected-user"]).toBe(member.account.id);
    return route.fulfill({ json: result(automatic) });
  });
  await openAccount(page);
  const nav = page.getByRole("navigation", { name: "后台导航" });
  await expect(nav.getByRole("link")).toHaveCount(2);
  const reviews = nav.getByRole("link", { name: "作品审核" });
  await expect(reviews).toHaveAttribute("href", "/admin/gallery-reviews");
  await page.route("**/api/v1/gallery/reviews", (route) => route.fulfill({ json: [] }));
  await reviews.press("Enter");
  await expect(reviews).toHaveAttribute("aria-current", "page");
  await expect(page.getByText("暂无待审核的作品")).toBeVisible();
  await expect(page.getByRole("form", { name: "作品信息" })).toHaveCount(0);
  const link = nav.getByRole("link", { name: "内容审计" });
  await expect(link).toHaveAttribute("href", path);
  await link.press("Enter");
  await expect(link).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "内容审计", exact: true })).toBeVisible();
  const table = records(page);
  await expect(table).toContainText("系统到期清理");
  await expect(table.getByText("系统", { exact: true })).toBeVisible();
  await expect(table).toContainText(automatic.project_id);
  await expect(table.getByRole("link")).toHaveCount(0);
  for (const denied of ["/admin/audit", "/admin/activities", "/admin/roles"]) {
    await page.goto(denied);
    await expect(page.getByRole("main")).toContainText("访问被拒绝");
  }
  expect(unrelated).toEqual([]);
});

test("content audit keeps withdrawal labels on one line without crowding the project ID", async ({
  page,
}) => {
  await asContentAdmin(page);
  const events: AuditEvent[] = [
    { ...recent, operation: "withdrawn" },
    { ...older, operation: "publication_withdrawn" },
  ];
  await page.route(audit, (route) => route.fulfill({ json: { events, next_cursor: null } }));
  await page.goto(path);
  const table = records(page);
  for (const width of [1170, 375]) {
    await page.setViewportSize({ width, height: 840 });
    for (const name of ["管理员下架", "因下架退回修改稿"]) {
      const label = table.getByText(name, { exact: true });
      await expect(label).toBeVisible();
      const layout = await label.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const cell = el.closest("td")?.getBoundingClientRect();
        const text = range.getBoundingClientRect();
        return {
          lines: new Set(Array.from(range.getClientRects(), (rect) => rect.top)).size,
          fits: cell && text.left >= cell.left && text.right <= cell.right,
        };
      });
      expect(layout).toEqual({ lines: 1, fits: true });
    }
  }
});

test("audit IDs fit on one line and copy the complete UUID", async ({ page, context }) => {
  await asContentAdmin(page);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.route(audit, (route) => route.fulfill({ json: result(recent) }));
  await page.goto(path);
  const table = records(page);
  for (const width of [1170, 320]) {
    await page.setViewportSize({ width, height: 840 });
    for (const id of [recent.project_id, root, member.account.id]) {
      const button = table.getByRole("button", { name: `复制 ID：${id}` });
      await expect(button).toBeVisible();
      const fits = await button.getByText(id, { exact: true }).evaluate((el) => {
        const bounds = el.getBoundingClientRect();
        const cell = el.closest("td")?.getBoundingClientRect();
        return cell && el.getClientRects().length === 1 && bounds.right <= cell.right;
      });
      expect(fits).toBe(true);
      await button.click();
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(id);
    }
    expect(await table.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await expect(page.getByRole("status").filter({ hasText: "已复制到剪贴板" })).toBeVisible();
});

test("membership and activity audit grants never trigger a content audit read", async ({
  page,
  context,
}) => {
  await installAccountFixture(context);
  await page.route("**/api/v1/account/permissions", (route) =>
    route.fulfill({ json: roleSnapshot("membership_admin", "activity_admin") }),
  );
  let reads = 0;
  await page.route("**/api/v1/gallery/**", (route) => {
    reads++;
    return route.fulfill({ status: 403 });
  });
  await page.goto("/admin/gallery-reviews");
  await expect(page.getByRole("main")).toContainText("访问被拒绝");
  await expect(page.getByRole("link", { name: "作品审核" })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "待审核" })).toHaveCount(0);
  await page.goto(path);
  await expect(page.getByRole("main")).toContainText("访问被拒绝");
  await expect(page.getByRole("link", { name: "操作审计" })).toBeVisible();
  await expect(page.getByRole("link", { name: "内容审计" })).toHaveCount(0);
  await expect(records(page)).toHaveCount(0);
  expect(reads).toBe(0);
});

async function applyFilters(page: Page) {
  const project = page.getByRole("textbox", { name: "作品 ID" });
  const apply = page.getByRole("button", { name: "应用筛选" });
  await project.fill("invalid");
  await apply.click();
  await expect(page.getByRole("form").getByRole("alert")).toContainText("UUID");
  await project.fill(root);
  await page.getByRole("textbox", { name: "操作者账号 ID" }).fill(member.account.id);
  await page.getByRole("combobox", { name: "操作", exact: true }).click();
  await page.getByRole("option", { name: "退回", exact: true }).click();
  for (const [name, time] of [
    ["开始时间（本地时间）", "0130"],
    ["结束时间（本地时间）", "1145"],
  ] as const) {
    await page.getByRole("button", { name, exact: true }).click();
    await page.getByRole("button", { name: "今天", exact: true }).click();
    await page.getByRole("textbox", { name }).fill(time);
  }
  await apply.click();
  await expect(records(page)).toContainText(reason);
}

async function captureNarrowResults(page: Page) {
  await page.setViewportSize({ width: 375, height: 812 });
  const table = records(page);
  await expect(table).toContainText("退回");
  await expect(table).toContainText(recent.project_id);
  await expect(table).toContainText(root);
  await expect(table).toContainText(member.account.id);
  await expect(table.locator("time")).toHaveAttribute("datetime", recent.occurred_at);
  await expect(table.locator("b")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(await table.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await test.info().attach("gallery-audit-narrow", {
    body: await table.screenshot({ animations: "disabled" }),
    contentType: "image/png",
  });
}

test("content audit pages keep the applied project, actor, operation and local time range", async ({
  page,
}) => {
  await asContentAdmin(page);
  await page.clock.install({ time: new Date("2026-04-05T12:00:00+08:00") });
  const queries: Record<string, string>[] = [];
  await page.route(audit, (route) => {
    const params = new URL(route.request().url()).searchParams;
    params.delete("limit");
    queries.push(Object.fromEntries(params));
    if (!params.has("project_id")) return route.fulfill({ json: result(automatic) });
    return route.fulfill({ json: params.has("cursor") ? result(older) : result(recent, cursor) });
  });
  await page.goto(path);
  const table = records(page);
  await expect(table).toContainText("系统到期清理");
  await applyFilters(page);
  const filters = {
    project_id: root,
    actor_id: member.account.id,
    operation: "rejected",
    from: "2026-04-04T17:30:00.000Z",
    to: "2026-04-05T03:45:00.000Z",
  };
  expect(queries).toEqual([{}, filters]);
  await captureNarrowResults(page);
  const project = page.getByRole("textbox", { name: "作品 ID" });
  await project.fill(older.project_id);
  const next = page.getByRole("button", { name: "下一页", exact: true });
  const previous = page.getByRole("button", { name: "上一页", exact: true });
  await expect(previous).toBeDisabled();
  await next.click();
  await expect(table).toContainText(older.project_id);
  await expect(table).not.toContainText(reason);
  await expect(next).toBeDisabled();
  expect(queries.at(-1)).toEqual({ ...filters, cursor });
  await previous.click();
  await expect(table).toContainText(reason);
  expect(queries.at(-1)).toEqual(filters);
  await next.click();
  await expect(table).toContainText(older.project_id);
  await page.getByRole("button", { name: "清除筛选" }).click();
  await expect(table).toContainText("系统到期清理");
  await expect(previous).toBeDisabled();
  await expect(project).toHaveValue("");
  expect(queries.at(-1)).toEqual({});
});

test("a new content administrator cannot inherit pending pages, filters or reasons", async ({
  page,
}) => {
  const fixture = await asContentAdmin(page);
  const pending = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const delivered = Promise.withResolvers<void>();
  await page.route(audit, async (route) => {
    const request = route.request();
    const params = new URL(request.url()).searchParams;
    const owner = request.headers()["x-xca-expected-user"];
    if (owner === alternate.account.id) {
      expect(params.has("project_id")).toBe(false);
      expect(params.has("cursor")).toBe(false);
      return route.fulfill({ json: result(automatic) });
    }
    expect(owner).toBe(member.account.id);
    if (!params.has("cursor")) return route.fulfill({ json: result(recent, cursor) });
    expect(params.get("project_id")).toBe(root);
    pending.resolve();
    await release.promise;
    try {
      await route.fulfill({ json: result(older) });
    } finally {
      delivered.resolve();
    }
  });
  await page.goto(path);
  const table = records(page);
  await expect(table).toContainText(reason);
  const project = page.getByRole("textbox", { name: "作品 ID" });
  await project.fill(root);
  await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).searchParams.get("project_id") === root),
    page.getByRole("button", { name: "应用筛选" }).click(),
  ]);
  await page.getByRole("button", { name: "下一页", exact: true }).click();
  await pending.promise;
  try {
    fixture.account = { ...alternate, membership: member.membership };
    await returnFocus(page);
    await expect(table).toContainText("系统到期清理");
    await expect(project).toHaveValue("");
    await expect(page.getByRole("button", { name: "上一页", exact: true })).toBeDisabled();
  } finally {
    release.resolve();
  }
  await delivered.promise;
  await expect(table).toContainText(automatic.project_id);
  await expect(table).not.toContainText(reason);
  await expect(table).not.toContainText(older.project_id);
  await page.route("**/api/v1/account/permissions", (route) =>
    route.fulfill({ json: { ...roleSnapshot(), user_id: alternate.account.id } }),
  );
  await returnFocus(page);
  await expect(page.getByRole("main")).toContainText("访问被拒绝");
  await expect(page.getByRole("link", { name: "内容审计" })).toHaveCount(0);
  await expect(table).toHaveCount(0);
});
