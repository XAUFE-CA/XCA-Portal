import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import type { components } from "../../../backend/api/openapi.generated";
import { dbExec, dbScalar } from "./support";

// Membership history cannot be deleted, so never enroll the shared login fixtures.
// 成员历史不可删除，使用独立账户，不改变其他用例共用的账户。
export function galleryMember(role?: "content_admin") {
  const id = randomUUID();
  const login = `gallery-${id}`;
  const email = `${login}@example.invalid`;
  dbExec(`INSERT INTO users(id,login_name,email,display_name)
      VALUES ('${id}','${login}','${email}','Gallery member');
    INSERT INTO memberships(user_id,status,joined_at) VALUES ('${id}','active',now());
    ${
      role
        ? `INSERT INTO role_assignments(user_id,role_id,scope,grant_source,grant_operator,grant_reason)
           VALUES ('${id}','${role}','global','cli','gallery browser','review submissions');`
        : ""
    }`);
  return { id, login, email };
}

export function cleanup(title: string, reviewer: string, author: string) {
  dbExec(`DELETE FROM gallery.reviews WHERE project_id IN
      (SELECT id FROM gallery.projects WHERE content->>'name'='${title}');
    DELETE FROM gallery.projects WHERE content->>'name'='${title}';
    UPDATE memberships SET status='left' WHERE user_id IN ('${reviewer}','${author}')`);
}

export async function openReview(page: Page, title: string) {
  await page.goto("/admin/gallery-reviews");
  await page.getByRole("link", { name: `审核 ${title}`, exact: true }).click();
  await expect(page.getByRole("article", { name: title })).toBeVisible();
}

export async function withdrawPublished(page: Page, title: string) {
  await page.getByRole("tab", { name: "已发布" }).click();
  await page.getByRole("link", { name: `查看 ${title}`, exact: true }).click();
  await page.getByRole("button", { name: "下架", exact: true }).click();
  await page.getByRole("textbox", { name: "下架原因" }).fill("Remove from public view");
  await page.getByRole("button", { name: "确认下架" }).click();
  await expect(page.getByText("作品已下架。", { exact: true })).toBeVisible();
}

type AuditPage = components["schemas"]["GalleryAuditPage"];

function expectPrivateAudit(audit: AuditPage, title: string, src: string) {
  const body = JSON.stringify(audit);
  expect(body).not.toContain(title);
  expect(body).not.toContain("Unpublished submission");
  expect(body).not.toContain("https://example.test/");
  expect(body).not.toContain(src.slice(src.lastIndexOf("/") + 1));
}

export async function purgeWithdrawn(page: Page, title: string, reviewer: string, src: string) {
  const id = dbScalar(`SELECT id FROM gallery.projects WHERE content->>'name'='${title}'`);
  const response = await page.request.get(`/api/v1/gallery/audit?project_id=${id}`, {
    headers: { "X-XCA-Expected-User": reviewer },
  });
  expect(response.status()).toBe(200);
  const before: AuditPage = await response.json();
  const event = {
    id: expect.stringMatching(/^[0-9a-f-]{36}$/),
    occurred_at: expect.any(String),
    project_id: id,
    root_id: id,
    actor_id: reviewer,
  };
  expect(before).toEqual({
    events: [
      { ...event, operation: "withdrawn", reason: "Remove from public view" },
      { ...event, operation: "approved", reason: null },
    ],
    next_cursor: null,
  });
  expectPrivateAudit(before, title, src);
  await page.getByRole("tab", { name: "已下架" }).click();
  const record = page.getByRole("row").filter({ hasText: title });
  await record.getByRole("button", { name: "永久删除" }).click();
  const dialog = page.getByRole("dialog");
  const confirm = dialog.getByRole("button", { name: "确认永久删除" });
  await dialog.getByRole("textbox", { name: "永久删除原因" }).fill("Retire obsolete cover");
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("textbox", { name: "完整作品名称" }).fill(title);
  const [verified, deleted] = await Promise.all([
    page.waitForResponse("**/api/v1/gallery/purge/step-up/verify"),
    page.waitForResponse(
      (r) => r.url().endsWith("/gallery/purge") && r.request().method() === "POST",
    ),
    confirm.click(),
  ]);
  expect(verified.status()).toBe(204);
  expect(deleted.status()).toBe(204);
  await expect(page.getByText("作品已永久删除，无法恢复。")).toBeVisible();
  await expect(record).toHaveCount(0);
  expect(
    dbScalar(`SELECT count(*) FROM gallery.admin_purges a JOIN gallery.projects p ON p.id=a.project_id
      WHERE a.actor_id='${reviewer}' AND p.id='${id}'
        AND a.reason='Retire obsolete cover' AND p.purged_at IS NOT NULL`),
  ).toBe("1");

  const screen = await page.goto("/admin/gallery-audit");
  expect(screen?.headers()["cache-control"]).toBe("private, no-store");
  const records = page.getByRole("table", { name: "审计记录" });
  await expect(records).toBeVisible();
  await page.getByRole("textbox", { name: "作品 ID" }).fill(id);
  const [filtered] = await Promise.all([
    page.waitForResponse((reply) => {
      const url = new URL(reply.url());
      return url.pathname === "/api/v1/gallery/audit" && url.searchParams.get("project_id") === id;
    }),
    page.getByRole("button", { name: "应用筛选" }).click(),
  ]);
  expect(filtered.status()).toBe(200);
  expect(filtered.request().headers()["x-xca-expected-user"]).toBe(reviewer);
  expect(filtered.headers()["cache-control"]).toBe("no-store");
  const after: AuditPage = await filtered.json();
  expect(after).toEqual({
    events: [
      { ...event, operation: "admin_purge", reason: "Retire obsolete cover" },
      ...before.events,
    ],
    next_cursor: null,
  });
  expectPrivateAudit(after, title, src);
  const rows = records.locator("tbody tr");
  await expect(rows).toHaveCount(3);
  await expect(rows).toContainText(["管理员永久删除", "管理员下架", "审核通过"]);
  await expect(rows.first()).toContainText("Retire obsolete cover");
  await expect(rows.nth(1)).toContainText("Remove from public view");
  await expect(records).not.toContainText(title);
  await expect(records.locator("img")).toHaveCount(0);
}
