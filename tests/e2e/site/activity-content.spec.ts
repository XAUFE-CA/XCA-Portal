import { expect, type Page, test } from "@playwright/test";
import { installAccountFixture, member } from "../support/account-center";
import { expectSingleBackdrop } from "../support/paint";
import { roleSnapshot } from "../support/role-snapshot";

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
  const snapshot = canReadMembers
    ? roleSnapshot("activity_admin", "membership_admin")
    : roleSnapshot("activity_admin");
  await page.route("**/api/v1/account/permissions", (route) => route.fulfill({ json: snapshot }));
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

test("pending activity images keep their slot, skip coverless rows and recover from failed reads", async ({
  page,
}) => {
  await setupAdmin(page);
  const src = `/api/v1/media/images/${id}`;
  const item = {
    ...base,
    cover_image: { image_id: id, url: src, width: 16, height: 9, content_type: "image/webp" },
  };
  const image = Promise.withResolvers<void>();
  const detail = Promise.withResolvers<void>();
  await page.route("**/api/v1/activities?*", (route) =>
    route.fulfill({
      json: {
        activities: [item, { ...base, id: memberA.user_id, slug: "text-only", title: "无图活动" }],
      },
    }),
  );
  await page.route(`**/api/v1/activities/${slug}`, async (route) => {
    await detail.promise;
    await route.fulfill({ json: item });
  });
  await page.route(
    `**${src}`,
    async (route) => {
      await image.promise;
      await route.fulfill({ status: 404 });
    },
    { times: 1 },
  );
  await page.goto("/activities", { waitUntil: "domcontentloaded" });
  const rows = page.getByTestId("activity-list-row");
  const first = rows.first();
  const frame = first.locator(".activity-cover");
  const second = rows.nth(1);
  try {
    await first.scrollIntoViewIfNeeded();
    await expect(first.locator(".cover-skeleton")).toBeVisible();
    await expect(first.getByRole("link", { name: title })).toBeVisible();
    await expect(second.locator(".activity-cover")).toHaveCount(0);
    await expect(second.locator(".activity-date")).toBeVisible();
    for (const width of [1440, 768, 375]) {
      await page.setViewportSize({ width, height: 900 });
      await expect
        .poll(() => frame.evaluate((el) => el.clientWidth / el.clientHeight))
        .toBeCloseTo(16 / 9, 1);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(1);
    }
    const size = await frame.boundingBox();
    image.resolve();
    await expect(frame.getByRole("status")).toHaveText("封面暂时无法显示");
    await expect(frame.locator(".cover-skeleton")).toHaveCount(0);
    const webp = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 16;
      canvas.height = 9;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("A 2D canvas is required to make the cover");
      ctx.fillStyle = "rgb(48 128 208 / 50%)";
      ctx.fillRect(0, 0, 16, 9);
      return canvas.toDataURL("image/webp").split(",")[1];
    });
    await page.route(`**${src}`, (route) =>
      route.fulfill({ contentType: "image/webp", body: Buffer.from(webp, "base64") }),
    );
    await frame.getByRole("button", { name: "重试" }).click();
    await expect(frame.getByRole("img")).toBeVisible();
    expect((await frame.boundingBox())?.height).toBe(size?.height);
    await expect(frame.locator(".cover-skeleton")).toHaveCount(0);
    await first.getByRole("link", { name: title }).click();
    const screen = page.getByTestId("activity-detail");
    await expect(screen.locator("[inert] .cover-skeleton")).toBeVisible();
    await expect(screen.getByRole("heading", { name: title })).toHaveCount(0);
    detail.resolve();
    await expect(screen.getByRole("heading", { name: title })).toBeVisible();
    await expect(screen.getByRole("img", { name: `《${title}》活动封面` })).toBeVisible();
    await expect(screen.locator(".cover-skeleton")).toHaveCount(0);
  } finally {
    detail.resolve();
    image.resolve();
  }
});

test("an open agenda follows the selected day and stays usable on a phone", async ({ page }) => {
  await setupAdmin(page);
  const next = {
    ...base,
    id: memberA.user_id,
    slug: "next",
    title: "答疑",
    capacity: null,
    registered_count: 18,
    starts_at: "2030-09-24T06:00:00Z",
    ends_at: "2030-09-24T09:00:00Z",
  };
  await page.route("**/api/v1/activities?*", (route) =>
    route.fulfill({ json: { activities: [base, next] } }),
  );
  await page.route(`**/api/v1/activities/${slug}`, (route) =>
    route.fulfill({
      json: { ...base, agenda: [{ time: "上午", title: "编译实践" }] },
    }),
  );
  await page.route("**/api/v1/activities/next", (route) => route.fulfill({ json: next }));
  await page.goto("/activities");
  await page.getByRole("button", { name: `展开快览 · ${title}` }).click();
  const preview = page.getByTestId("activity-preview");
  await expect(page.getByRole("complementary", { name: "活动快览" })).toContainText("编译实践");
  await page.getByRole("button", { name: "下一个活动日" }).click();
  await expect(preview).toContainText("暂未配置议程安排");
  await expect(preview).not.toContainText("编译实践");
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole("button", { name: "日历", exact: true }).click();
  await page.getByRole("button", { name: "下个月" }).press("Escape");
  await expect(page.getByRole("button", { name: "日历", exact: true })).toBeFocused();
  const row = page.getByTestId("activity-list-row");
  await expect(row.getByTestId("activity-preview")).toBeVisible();
  await expect(preview).toContainText("已报名 18 人 · 不限人数");
  await row.getByRole("button", { name: "收起快览", exact: true }).click();
  await expect(preview).toHaveCount(0);
  await page.getByRole("button", { name: "查看全部日期" }).click();
  await expect(row).toHaveCount(2);
});

test("draft covers stay in memory for their owner, never surviving cancellation or denied access", async ({
  page,
}) => {
  await setupAdmin(page, false);
  await page.route("**/api/v1/admin/activities", (route) =>
    route.fulfill({ json: { activities: [] } }),
  );
  await page.route("**/api/v1/media/capabilities", (route) =>
    route.fulfill({ json: { activity_cover: true, gallery_thumbnail: false } }),
  );
  const writes: string[] = [];
  page.on("request", (req) => {
    if (["PUT", "POST"].includes(req.method())) writes.push(req.url());
  });
  await page.goto("/admin/activities");
  await page.getByRole("link", { name: "概览", exact: true }).click();
  await expect(page.getByTestId("account-overview")).toBeVisible();
  await page.getByRole("link", { name: "活动管理", exact: true }).click();
  const create = page.getByTestId("admin-act-create");
  const save = page.getByTestId("admin-act-save");
  const file = page.getByRole("dialog").locator('input[type="file"]');
  const preview = page.getByRole("dialog").locator('img[src^="blob:"]');
  await create.click();
  await file.setInputFiles("tests/e2e/support/project-thumbnail.png");
  await expect(preview).toHaveJSProperty("naturalWidth", 16);
  const url = await preview.getAttribute("src");
  await page.getByTestId("admin-act-title").fill("封面草稿");
  await page.getByTestId("admin-act-slug").fill("invalid slug");
  await save.click();
  await expect(page.getByRole("alert")).toContainText("活动标识");
  await page.goBack();
  await expect(page.getByTestId("account-overview")).toBeVisible();
  await page.goForward();
  await expect(preview).toHaveJSProperty("naturalWidth", 16);
  expect(await preview.getAttribute("src")).not.toBe(url);
  await page.getByRole("button", { name: "取消", exact: true }).click();
  await create.click();
  await expect(file).toHaveCount(1);
  await expect(preview).toHaveCount(0);
  await file.setInputFiles("tests/e2e/support/project-thumbnail.png");
  await expect(preview).toHaveJSProperty("naturalWidth", 16);
  await page.route(
    "**/api/v1/account/permissions",
    (route) => route.fulfill({ json: { user_id: member.account.id, roles: [], permissions: [] } }),
    { times: 1 },
  );
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("main")).toContainText("访问被拒绝");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await create.click();
  await expect(file).toHaveCount(1);
  await expect(preview).toHaveCount(0);
  expect(writes).toEqual([]);
});

test("invalid replacement blocks saving instead of reverting to the original cover", async ({
  page,
}) => {
  await setupAdmin(page, false);
  const detail = { ...base, cover_url: "/activities/existing.png" };
  await page.route("**/api/v1/admin/activities", (route) =>
    route.fulfill({ json: { activities: [detail] } }),
  );
  const opening = Promise.withResolvers<void>();
  const capabilities = Promise.withResolvers<void>();
  await page.route(`**/api/v1/admin/activities/${id}`, async (route) => {
    await opening.promise;
    await route.fulfill({ json: detail });
  });
  await page.route("**/api/v1/media/capabilities", async (route) => {
    await capabilities.promise;
    await route.fulfill({ json: { activity_cover: true, gallery_thumbnail: false } });
  });
  await page.route("**/activities/existing.png", (route) =>
    route.fulfill({ path: "tests/e2e/support/project-thumbnail.png" }),
  );
  await page.goto("/admin/activities");
  const dialog = page.getByRole("dialog");
  try {
    await page.getByTestId("admin-act-select").click();
    await expect(
      page.getByTestId("admin-activities-screen").locator("[inert] .cover-skeleton"),
    ).toBeVisible();
    opening.resolve();
    await page.getByRole("button", { name: "编辑活动" }).click();
    await expect(dialog.locator(".cover-picker-skeleton .cover-skeleton")).toBeVisible();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await expect(dialog.locator('input[type="file"]')).toHaveCount(0);
  } finally {
    opening.resolve();
    capabilities.resolve();
  }
  const original = dialog.locator(`img[src="${detail.cover_url}"]`);
  await expect(original).toHaveJSProperty("naturalWidth", 16);
  await dialog.locator('input[type="file"]').setInputFiles({
    name: "not-an-image.png",
    mimeType: "image/png",
    buffer: Buffer.from("invalid"),
  });
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog.getByTestId("admin-act-save")).toBeDisabled();
  await dialog.getByRole("button", { name: "清除选择" }).click();
  await expect(original).toHaveJSProperty("naturalWidth", 16);
  await expect(dialog.getByTestId("admin-act-save")).toBeEnabled();
});

test("admins search members to add speakers, use clock controls for agenda slots and save inline", async ({
  page,
}) => {
  await setupAdmin(page, true);
  await setupMembersRoute(page);
  const uploads: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/media/uploads/")) uploads.push(req.url());
  });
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
  await expect(content.getByTestId("speaker-member-privacy-hint")).toBeVisible();
  await picker.getByRole("button", { name: "添加", exact: true }).click();
  await expect(picker.getByRole("button", { name: "已添加", exact: true })).toBeDisabled();
  await expect(content.locator("#act-speaker-name-0")).toHaveValue("林明");
  await expect(content.locator("#act-speaker-role-0")).toHaveValue("");
  await content.getByTestId("editor-agenda-add").click();
  const slot = content.getByTestId("editor-agenda-item").first();
  const end = slot.getByRole("textbox", { name: "议程结束时间" });
  await content.locator("#act-agenda-title-0").fill("开场与主题分享");
  await slot.getByRole("textbox", { name: "议程开始时间" }).fill("1400");
  await end.fill("2400");
  await content.getByTestId("admin-content-save").click();
  await expect(content.getByRole("alert")).toContainText("23:59");
  await end.fill("1330");
  await expect(slot).toContainText("结束时间须晚于开始时间");
  await end.fill("1430");
  await slot.getByRole("button", { name: "调整议程结束时间" }).click();
  await page.getByRole("listbox", { name: "分钟" }).press("ArrowDown");
  await page.getByRole("button", { name: "完成", exact: true }).click();
  await expect(end).toHaveValue("14:31");
  await slot.getByRole("button", { name: "林明", exact: true }).click();
  await expect(content.locator("#act-agenda-speaker-0")).toHaveValue("林明");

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
  const fields = content.locator(".activity-editor-item :is(input, textarea)");
  expect(
    await fields.evaluateAll((nodes) =>
      nodes.every((node) => getComputedStyle(node).backdropFilter === "none"),
    ),
  ).toBe(true);
  await content.locator("#act-resource-kind-0").click();
  await page.getByRole("option", { name: "演示文稿" }).click();
  await content.locator("#act-recap").fill("本次活动完成了端到端演练。");

  const save = page.waitForRequest((req) => req.method() === "PUT" && req.url().endsWith(`/${id}`));
  await content.getByTestId("admin-content-save").click();
  const payload = (await save).postDataJSON();
  expect(payload.speakers).toEqual([{ name: "林明", role: "", bio: "" }]);
  expect(payload.agenda).toEqual([
    { time: "14:00 – 14:31", title: "开场与主题分享", speaker: "林明", description: "" },
    { time: "14:31 – 15:01", title: "动手实验", speaker: "", description: "" },
  ]);
  expect(payload.resources).toEqual([
    { title: "课程讲义", url: "https://example.org/slides", kind: "slides" },
  ]);
  expect(payload.recap_md).toBe("本次活动完成了端到端演练。");
  await expect(content.getByRole("status").filter({ hasText: "已保存" })).toBeVisible();
  await expect(content.locator('input[type="file"]')).toHaveCount(0);
  expect(uploads).toEqual([]);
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

test("a pending activity save aligns its message and keeps both actions together", async ({
  page,
}) => {
  await setupAdmin(page);
  await page.route("**/api/v1/media/capabilities", (route) =>
    route.fulfill({ json: { activity_cover: false, gallery_thumbnail: false } }),
  );
  await page.route("**/api/v1/admin/activities", (route) =>
    route.fulfill({ json: { activities: [base] } }),
  );
  const release = Promise.withResolvers<void>();
  await page.route(`**/api/v1/admin/activities/${id}`, async (route) => {
    if (route.request().method() === "PUT") await release.promise;
    await route.fulfill({ json: base });
  });
  await page.goto("/admin/activities");
  await page.getByTestId("admin-act-select").click();
  await page.getByRole("button", { name: "编辑活动" }).click();
  await page.getByTestId("admin-act-title").fill("更新活动");
  await page.getByTestId("admin-act-save").click();
  const footer = page.getByRole("dialog").locator("footer");
  try {
    const status = footer.getByRole("status");
    await expect(status).toContainText("正在保存活动");
    const textCenter = await status.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const box = range.getBoundingClientRect();
      return box.y + box.height / 2;
    });
    const actions = footer.getByRole("button");
    const save = await actions.last().boundingBox();
    if (!save) throw new Error("Missing save action");
    expect(Math.abs(textCenter - save.y - save.height / 2)).toBeLessThanOrEqual(2);
    await page.setViewportSize({ width: 320, height: 844 });
    const centers = await actions.evaluateAll((buttons) =>
      buttons.map((button) => {
        const box = button.getBoundingClientRect();
        return box.y + box.height / 2;
      }),
    );
    expect(centers).toHaveLength(2);
    expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(1);
  } finally {
    release.resolve();
  }
});

test("basic edit overlay stays lightweight and keeps agenda, resources and recap intact", async ({
  page,
}) => {
  await setupAdmin(page, true);
  const existing = {
    ...base,
    cover_url: "https://example.org/untrusted.jpg",
    agenda: [{ time: "14:00 – 15:00", title: "开场", speaker: "", description: "" }],
    resources: [{ title: "讲义", url: "https://example.org/slides", kind: "slides" }],
    recap_md: "已有回顾。",
  };
  const external: string[] = [];
  page.on("request", (req) => {
    if (req.url() === existing.cover_url) external.push(req.url());
  });
  await page.route("**/api/v1/media/capabilities", (route) =>
    route.fulfill({ json: { activity_cover: false, gallery_thumbnail: false } }),
  );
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
  await expect(dialog.locator('input[type="file"]')).toHaveCount(0);
  await expect(dialog).toContainText("不会自动加载外部图片");
  await expect(dialog.getByRole("button", { name: "移除封面" })).toBeVisible();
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
  expect(saved.cover_url).toBe(existing.cover_url);
  expect(saved).not.toHaveProperty("cover_change");
  expect(external).toEqual([]);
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
        cover_url: "/activities/legacy.png",
        speakers: [
          { name: "Lin Ming", role: "Systems Lead", bio: "Builds developer tooling." },
          { name: "张晓明", role: "Lead", bio: "" },
        ],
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

  await page.route("**/activities/legacy.png", (route) => route.fulfill({ status: 404 }));
  await page.context().addCookies([{ name: "xca-locale", value: "en", url: baseURL }]);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/activities/${slug}`);

  await expect(page.getByTestId("activity-detail")).toContainText("Lin Ming");
  await expect(page.getByText("晓明", { exact: true })).toBeVisible();
  await expect(page.getByText("Cover temporarily unavailable")).toBeVisible();
  const tabs = page.getByRole("radiogroup", { name: "View" });
  await tabs.getByRole("radio", { name: "Agenda" }).click();
  await expect(page.getByTestId("activity-detail")).toContainText("14:00 – 15:00");
  await expect(page.getByTestId("activity-detail")).toContainText("Architecture Walkthrough");

  await tabs.getByRole("radio", { name: "Materials & Recap" }).click();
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
    speakers: [{ name: "欧阳小雨", role: "主讲人", bio: "" }],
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
  await expectSingleBackdrop(content);
  await expect(content.getByText("小雨", { exact: true })).toBeVisible();
  await expect(content.getByText("欧阳小雨", { exact: true })).toBeVisible();
  await expect(content).toContainText("归档资料");
  await expect(content).toContainText("文档");
  await expect(content).toContainText("example.org/archive");
  await expect(content.getByTestId("admin-content-save")).toHaveCount(0);
});

test("a legacy backend keeps an existing cover without receiving a change field", async ({
  page,
}) => {
  await setupAdmin(page, true);
  const existing = { ...base, cover_url: "/brand/old.png" };
  await page.route("**/api/v1/media/capabilities", (r) => r.fulfill({ status: 404 }));
  await page.route("**/api/v1/admin/activities", (r) =>
    r.fulfill({ json: { activities: [existing] } }),
  );
  await page.route(`**/api/v1/admin/activities/${id}`, (r) => r.fulfill({ json: existing }));
  await page.goto("/admin/activities");
  await page.getByTestId("admin-act-select").click();
  await page.getByRole("button", { name: "编辑活动" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator(".cover-picker-skeleton")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "移除封面" })).toHaveCount(0);
  await expect(dialog.locator('input[type="file"]')).toHaveCount(0);
  await dialog.getByTestId("admin-act-title").fill("系统工程实践营（更新）");
  const update = page.waitForRequest((r) => r.method() === "PUT" && r.url().endsWith(`/${id}`));
  await dialog.getByTestId("admin-act-save").click();
  const saved = (await update).postDataJSON();
  expect(saved.cover_url).toBe(existing.cover_url);
  expect(saved).not.toHaveProperty("cover_change");
});
