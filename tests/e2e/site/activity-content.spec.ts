import { expect, type Page, test } from "@playwright/test";
import { installAccountFixture, member } from "../support/account-center";

const id = "9dc801a1-43a1-4905-b8f2-e9df83a03f21";
const slug = "systems-camp";
const title = "系统工程实践营";
const memberA = {
  user_id: "11111111-1111-4111-8111-111111111111",
  login_name: "LinMing",
  real_name: "林明",
  account_status: "active",
  membership_status: "active",
  joined_at: "2026-01-01T00:00:00Z",
  department_slugs: ["ai", "hardware"],
  version: 2,
};
const memberB = {
  user_id: "22222222-2222-4222-8222-222222222222",
  login_name: "ChenYu",
  real_name: "陈宇",
  account_status: "active",
  membership_status: "active",
  joined_at: "2026-02-01T00:00:00Z",
  department_slugs: ["networks"],
  version: 1,
};
const counts = { active: 2, suspended: 0, pending: 0, left: 0, none: 0 };
const base = {
  id,
  slug,
  title,
  summary: "面向新成员的工程实践活动",
  organizer_label: "XCA",
  starts_at: "2030-09-23T06:00:00Z",
  ends_at: "2030-09-23T09:00:00Z",
  categories: ["workshop"],
  format: "offline",
  location: "B302",
  online_url: null,
  online_access_policy: "registered",
  visibility: "public",
  eligibility: "active_member",
  featured: false,
  capacity: 40,
  waitlist_enabled: false,
  status: "published",
  version: 1,
  registered_count: 0,
  waitlisted_count: 0,
  registration_open: true,
  ongoing: false,
  eligible_for_register: true,
  my_registration_status: null,
  my_registration: null,
  pulse_open: false,
  description_md: "系统工程基础介绍。",
  speakers: [],
  agenda: [],
  resources: [],
  recap_md: "",
  checkpoints: [],
  my_checkpoints: [],
};

async function setupAdmin(page: Page, canReadMembers = true) {
  const roles = [{ role: "activity_admin", scope: { type: "global" } }];
  const permissions = [
    "activity.manage",
    "activity.publish",
    "activity.registration.manage",
    "activity.attendance.manage",
    "activity.audit.read",
  ];
  if (canReadMembers) {
    roles.push({ role: "membership_admin", scope: { type: "global" } });
    permissions.push(
      "membership.read",
      "membership.status.manage",
      "department.assignment.manage",
      "invitation.read",
      "invitation.create",
      "invitation.revoke",
      "audit.membership.read",
      "gallery.review",
    );
  }
  await page.route("**/api/v1/account/permissions", (route) =>
    route.fulfill({
      json: {
        user_id: member.account.id,
        roles,
        permissions,
      },
    }),
  );
  await page.route("**/api/v1/activity-categories", (route) =>
    route.fulfill({
      json: {
        categories: [
          { code: "tech_talk", name_zh: "技术分享", name_en: "Tech Talk" },
          { code: "workshop", name_zh: "工作坊", name_en: "Workshop" },
        ],
      },
    }),
  );
  await page.route("**/registrations", (route) => route.fulfill({ json: { registrations: [] } }));
}

test.beforeEach(async ({ context, page }) => {
  await installAccountFixture(context);
  await page.emulateMedia({ reducedMotion: "reduce" });
});

async function setupMembersRoute(page: Page) {
  await page.route("**/api/v1/admin/members*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    expect(query.get("status")).toBe("active");
    expect(query.get("account_status")).toBe("active");
    expect(query.get("limit")).toBe("8");
    const q = query.get("q") ?? "";
    const dept = query.get("department") ?? "";
    const all = [memberA, memberB].filter(
      (m) =>
        (!q || m.real_name.includes(q) || m.login_name.includes(q)) &&
        (!dept || m.department_slugs.includes(dept)),
    );
    return route.fulfill({
      json: { members: all, next_cursor: null, statuses: counts, matched_accounts: all.length },
    });
  });
}

test("admins search members to add speakers, use clock controls for agenda slots and save inline", async ({
  page,
}) => {
  await setupAdmin(page, true);
  await setupMembersRoute(page);
  let record = { ...base };
  await page.route("**/api/v1/admin/activities", (route) =>
    route.fulfill({ json: { activities: [record] } }),
  );
  await page.route(`**/api/v1/admin/activities/${id}`, (route) => {
    if (route.request().method() === "PUT") {
      record = { ...record, ...route.request().postDataJSON(), version: record.version + 1 };
    }
    return route.fulfill({ json: record });
  });

  await page.goto("/admin/activities");
  await page.getByTestId("admin-act-select").click();
  await page.getByRole("radio", { name: "议程与资料" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const content = page.getByTestId("admin-activity-content");

  // Search active members inline instead of using a long dropdown.
  // 通过内联成员搜索选择主讲人，而不是长下拉框。
  await content.getByTestId("editor-speaker-pick-toggle").click();
  const picker = content.getByTestId("speaker-member-picker");
  await picker.locator("#speaker-member-search").fill("林明");
  await picker.getByTestId("speaker-member-search-btn").click();
  await expect(picker.getByTestId("speaker-member-row")).toHaveCount(1);
  await picker.getByRole("button", { name: "添加", exact: true }).click();
  await expect(picker.getByRole("button", { name: "已添加", exact: true })).toBeDisabled();
  await expect(content.locator("#act-speaker-name-0")).toHaveValue("林明");
  await expect(content.locator("#act-speaker-role-0")).toHaveValue("AI 组、硬件组");

  // Configure agenda time slot using the reused AuditClock control and quick-pick speaker chip.
  // 复用 AuditClock 时间控件配置议程时间段，并一键选用已添加主讲人。
  await content.getByTestId("editor-agenda-add").click();
  const slot = content.getByTestId("editor-agenda-item").first();
  await slot.getByRole("textbox", { name: "议程开始时间" }).fill("1400");
  await slot.getByRole("textbox", { name: "议程结束时间" }).fill("1330");
  await expect(slot).toContainText("结束时间须晚于开始时间");
  await slot.getByRole("textbox", { name: "议程结束时间" }).fill("1430");
  await slot.getByRole("button", { name: "调整议程结束时间" }).click();
  await page.getByRole("listbox", { name: "分钟" }).press("ArrowDown");
  await page.getByRole("button", { name: "完成", exact: true }).click();
  await expect(slot.getByRole("textbox", { name: "议程结束时间" })).toHaveValue("14:31");
  await content.locator("#act-agenda-title-0").fill("开场与主题分享");
  await slot.getByRole("button", { name: "林明", exact: true }).click();
  await expect(content.locator("#act-agenda-speaker-0")).toHaveValue("林明");

  // Adding a second agenda item advances sequentially from the previous end time.
  // 新增第二项议程自动承接上一项结束时间。
  await content.getByTestId("editor-agenda-add").click();
  const second = content.getByTestId("editor-agenda-item").nth(1);
  await expect(second.getByRole("textbox", { name: "议程开始时间" })).toHaveValue("14:31");
  await expect(second.getByRole("textbox", { name: "议程结束时间" })).toHaveValue("15:01");
  await content.locator("#act-agenda-title-1").fill("动手实验");

  // Add resource link with HTTPS validation and recap markdown.
  // 添加资料链接（含 HTTPS 校验）与活动回顾。
  await content.getByTestId("editor-resource-add").click();
  await content.locator("#act-resource-title-0").fill("课程讲义");
  await content.locator("#act-resource-url-0").fill("http://insecure.example.org/slides");
  await content.getByTestId("admin-content-save").click();
  await expect(content.getByRole("alert")).toContainText("HTTPS");

  await content.locator("#act-resource-url-0").fill("https://example.org/slides");
  await content.locator("#act-resource-kind-0").click();
  await page.getByRole("option", { name: "演示文稿" }).click();
  await content.locator("#act-recap").fill("本次活动完成了端到端演练。");

  const save = page.waitForRequest((req) => req.method() === "PUT" && req.url().endsWith(`/${id}`));
  await content.getByTestId("admin-content-save").click();
  const payload = (await save).postDataJSON();
  expect(payload.speakers).toEqual([{ name: "林明", role: "AI 组、硬件组", bio: "" }]);
  expect(payload.agenda).toEqual([
    { time: "14:00 – 14:31", title: "开场与主题分享", speaker: "林明", description: "" },
    { time: "14:31 – 15:01", title: "动手实验", speaker: "", description: "" },
  ]);
  expect(payload.resources).toEqual([
    { title: "课程讲义", url: "https://example.org/slides", kind: "slides" },
  ]);
  expect(payload.recap_md).toBe("本次活动完成了端到端演练。");
  await expect(content.getByRole("status").filter({ hasText: "已保存" })).toBeVisible();
});

test("inline edits survive tab switches, preserve legacy agenda text and fall back without member read", async ({
  page,
}) => {
  await setupAdmin(page, false);
  let record = {
    ...base,
    agenda: [{ time: "Day 1 下午", title: "主题分享", speaker: "", description: "" }],
    resources: [{ title: "课程讲义", url: "https://example.org/slides", kind: "handout" }],
    recap_md: "初版回顾。",
  };

  await page.route("**/api/v1/admin/activities", (route) =>
    route.fulfill({ json: { activities: [record] } }),
  );
  await page.route(`**/api/v1/admin/activities/${id}`, (route) => {
    if (route.request().method() === "PUT") {
      record = { ...record, ...route.request().postDataJSON(), version: record.version + 1 };
    }
    return route.fulfill({ json: record });
  });

  await page.goto("/admin/activities");
  await page.getByTestId("admin-act-select").click();
  await page.getByRole("radio", { name: "议程与资料" }).click();
  const content = page.getByTestId("admin-activity-content");

  await expect(content.getByTestId("editor-speaker-pick-toggle")).toHaveCount(0);
  await expect(content).toContainText("无成员名录读取权限");
  await expect(content.locator("#act-agenda-time-0")).toHaveValue("Day 1 下午");

  await content.getByTestId("editor-resource-add").click();
  await content.locator("#act-resource-title-1").fill("临时链接");
  await page.getByRole("radio", { name: "报名名单" }).click();
  await page.getByRole("radio", { name: "议程与资料" }).click();
  await expect(content.locator("#act-resource-title-1")).toHaveValue("临时链接");

  await content.getByTestId("admin-content-discard").click();
  await expect(content.getByTestId("editor-resource-item")).toHaveCount(1);

  await content.getByRole("button", { name: "改用时间控件" }).click();
  await expect(
    content
      .getByTestId("editor-agenda-item")
      .first()
      .getByRole("textbox", { name: "议程开始时间" }),
  ).toBeVisible();
});

test("basic edit overlay stays lightweight and keeps agenda, resources and recap intact", async ({
  page,
}) => {
  await setupAdmin(page, true);
  const existing = {
    ...base,
    agenda: [{ time: "14:00 – 15:00", title: "开场", speaker: "", description: "" }],
    resources: [{ title: "讲义", url: "https://example.org/slides", kind: "slides" }],
    recap_md: "已有回顾。",
  };
  await page.route("**/api/v1/admin/activities", (route) =>
    route.fulfill({ json: { activities: [existing] } }),
  );
  await page.route(`**/api/v1/admin/activities/${id}`, (route) =>
    route.fulfill({ json: { ...existing, ...route.request().postDataJSON() } }),
  );

  await page.goto("/admin/activities");
  await page.getByTestId("admin-act-select").click();
  await page.getByRole("button", { name: "编辑活动" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("editor-agenda")).toHaveCount(0);
  await expect(dialog.getByTestId("editor-resources")).toHaveCount(0);
  await expect(dialog.getByTestId("editor-speakers")).toHaveCount(0);
  await expect(dialog.locator("#act-recap")).toHaveCount(0);
  await dialog.getByTestId("admin-act-title").fill("系统工程实践营（更新）");
  const update = page.waitForRequest(
    (req) => req.method() === "PUT" && req.url().endsWith(`/${id}`),
  );
  await dialog.getByTestId("admin-act-save").click();
  const saved = (await update).postDataJSON();
  expect(saved.agenda).toEqual(existing.agenda);
  expect(saved.resources).toEqual(existing.resources);
  expect(saved.recap_md).toBe(existing.recap_md);
});

test("public detail renders speakers, agenda, typed resources and recap without overflow", async ({
  page,
  baseURL,
}) => {
  await page.route("**/api/v1/activity-categories", (route) =>
    route.fulfill({
      json: { categories: [{ code: "workshop", name_zh: "工作坊", name_en: "Workshop" }] },
    }),
  );
  await page.route(`**/api/v1/activities/${slug}`, (route) =>
    route.fulfill({
      json: {
        ...base,
        speakers: [{ name: "Lin Ming", role: "Systems Lead", bio: "Builds developer tooling." }],
        agenda: [
          {
            time: "14:00 – 15:00",
            title: "Architecture Walkthrough",
            speaker: "Lin Ming",
            description: "Reviewing service boundaries.",
          },
        ],
        resources: [
          { title: "Slide Deck", url: "https://example.org/slides", kind: "slides" },
          { title: "Lab Notes", url: "https://example.org/notes", kind: "handout" },
        ],
        recap_md: "## Highlights\n\nAll participants completed the lab.",
      },
    }),
  );

  await page.context().addCookies([{ name: "xca-locale", value: "en", url: baseURL }]);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/activities/${slug}`);

  await expect(page.getByTestId("activity-detail")).toContainText("Lin Ming");
  await page.getByRole("combobox", { name: "View" }).click();
  await page.getByRole("option", { name: "Agenda" }).click();
  await expect(page.getByTestId("activity-detail")).toContainText("14:00 – 15:00");
  await expect(page.getByTestId("activity-detail")).toContainText("Architecture Walkthrough");

  await page.getByRole("combobox", { name: "View" }).click();
  await page.getByRole("option", { name: "Materials & Recap" }).click();
  await expect(page.getByTestId("activity-resource-card")).toHaveCount(2);
  await expect(page.getByRole("link", { name: /Slide Deck/ })).toHaveAttribute(
    "href",
    "https://example.org/slides",
  );
  await expect(page.getByTestId("activity-detail")).toContainText("Slides");
  await expect(page.getByTestId("activity-detail")).toContainText("example.org/slides");
  await expect(page.getByTestId("activity-detail")).toContainText("handout");
  await expect(page.getByTestId("activity-detail")).toContainText(
    "All participants completed the lab.",
  );
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(1);
});

test("archived activities keep agenda and materials readable while disabling inline edits", async ({
  page,
}) => {
  await setupAdmin(page, true);
  const archived = {
    ...base,
    status: "archived",
    agenda: [{ time: "14:00 – 15:00", title: "结营总结", speaker: "", description: "" }],
    resources: [{ title: "归档资料", url: "https://example.org/archive", kind: "doc" }],
    recap_md: "活动已归档。",
  };
  await page.route("**/api/v1/admin/activities", (route) =>
    route.fulfill({ json: { activities: [archived] } }),
  );
  await page.route(`**/api/v1/admin/activities/${id}`, (route) =>
    route.fulfill({ json: archived }),
  );

  await page.goto("/admin/activities");
  await page.getByTestId("admin-act-select").click();
  await page.getByRole("radio", { name: "议程与资料" }).click();
  const content = page.getByTestId("admin-activity-content");
  await expect(content).toContainText("14:00 – 15:00");
  await expect(content).toContainText("结营总结");
  await expect(content).toContainText("归档资料");
  await expect(content).toContainText("文档");
  await expect(content).toContainText("example.org/archive");
  await expect(content.getByTestId("admin-content-save")).toHaveCount(0);
});
