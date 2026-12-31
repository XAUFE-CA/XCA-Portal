import { expect, type Page, test } from "@playwright/test";
import type { ActivityInput } from "../../../app/features/activity/types";
import { installAccountFixture, member } from "../support/account-center";
import { expectSingleBackdrop } from "../support/paint";

const id = "5ae801a1-43a1-4905-b8f2-e9df83a03f20";
const custom = "cat_ef573245d2";
const slug = "source-meetup";
const title = "校园开源交流";
const categories = [
  { code: "tech_talk", name_zh: "专题讲座", name_en: "Lecture" },
  { code: custom, name_zh: "开源交流", name_en: "Open Source" },
];
const base = {
  id,
  slug,
  title,
  starts_at: "2030-09-23T13:00:00Z",
  ends_at: "2030-09-23T15:00:00Z",
  categories: ["tech_talk", custom],
  format: "offline",
  visibility: "public",
  eligibility: "active_member",
  status: "published",
  version: 1,
  registered_count: 0,
  checkpoints: [],
  my_checkpoints: [],
  speakers: [],
  agenda: [],
  resources: [],
};

async function asAdmin(page: Page) {
  await page.route("**/api/v1/account/permissions", (route) =>
    route.fulfill({
      json: {
        user_id: member.account.id,
        roles: [{ role: "activity_admin", scope: { type: "global" } }],
        permissions: [
          "activity.manage",
          "activity.publish",
          "activity.registration.manage",
          "activity.attendance.manage",
          "activity.audit.read",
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

async function editablePresets(page: Page) {
  const talk = { code: "tech_talk", name_zh: "技术分享", name_en: "Tech Talk" };
  const presets = [talk, { code: "workshop", name_zh: "工作坊", name_en: "Workshop" }];
  await page.route("**/api/v1/activity-categories", (route) =>
    route.fulfill({ json: { categories: presets } }),
  );
  await page.route("**/api/v1/admin/activity-categories", (route) => {
    const names = route.request().postDataJSON();
    if (names.name_en === "Workshop") {
      return route.fulfill({ status: 409, json: { error: { code: "activity_conflict" } } });
    }
    const preset = { code: custom, ...names };
    presets.push(preset);
    return route.fulfill({ status: 201, json: preset });
  });
  await page.route("**/api/v1/admin/activity-categories/tech_talk", (route) => {
    Object.assign(talk, route.request().postDataJSON());
    return route.fulfill({ json: talk });
  });
}

test("managers add, select and globally rename categories without changing their activity codes", async ({
  page,
}) => {
  await asAdmin(page);
  await editablePresets(page);
  let saved: ActivityInput | undefined;
  const detail = () => ({ ...base, ...saved, status: "draft" });
  await page.route("**/api/v1/admin/activities", (route) => {
    if (route.request().method() === "GET") {
      return route.fulfill({ json: { activities: saved ? [detail()] : [] } });
    }
    saved = route.request().postDataJSON();
    return route.fulfill({ status: 201, json: detail() });
  });
  await page.route(`**/api/v1/admin/activities/${id}`, (route) => {
    if (route.request().method() === "PUT") saved = route.request().postDataJSON();
    return route.fulfill({ json: detail() });
  });

  await page.goto("/admin/activities");
  await page.getByTestId("admin-act-create").click();
  await page.getByTestId("admin-act-title").fill(title);
  await page.getByTestId("admin-act-slug").fill(slug);
  const select = page.getByRole("combobox", { name: "活动分类" });
  await page.getByRole("button", { name: "清空已选分类" }).click();
  await page.getByTestId("admin-act-save").click();
  await expect(page.getByRole("alert")).toContainText("1 至 12 个不同的分类");
  await select.fill("Workshop");
  await select.press("Enter");
  await page.getByRole("option", { name: "技术分享" }).click();
  await select.press("Tab");
  await page.getByRole("button", { name: "新增分类" }).click();
  const add = page.getByRole("dialog", { name: "新增分类" });
  await add.getByLabel("中文名称").fill("  开源交流  ");
  const submit = add.getByRole("button", { name: "新增并选中" });
  await expect(submit).toBeDisabled();
  await add.getByLabel("英文名称").fill("𠮷".repeat(49));
  await expect(add.getByRole("alert")).toContainText("48 个字符");
  await expect(submit).toBeDisabled();
  await add.getByLabel("英文名称").fill("𠮷".repeat(48));
  await expect(submit).toBeEnabled();
  await add.getByLabel("英文名称").fill("Workshop");
  await submit.click();
  await expect(add.getByRole("alert")).toContainText("已被其他分类使用");
  await add.getByLabel("英文名称").fill("  Open Source  ");
  const create = page.waitForRequest("**/api/v1/admin/activity-categories");
  await submit.click();
  const request = await create;
  expect(request.method()).toBe("POST");
  expect(request.headers()["x-xca-expected-user"]).toBe(member.account.id);
  expect(request.postDataJSON()).toEqual({ name_zh: "开源交流", name_en: "Open Source" });
  await expect(add).toBeHidden();
  await expect(page.getByTestId("admin-act-title")).toHaveValue(title);
  await page.getByTestId("admin-act-save").click();
  const panel = page.getByTestId("admin-activity-detail");
  await expect(panel).toContainText("工作坊 · 技术分享 · 开源交流");
  expect(saved?.categories).toEqual(["workshop", "tech_talk", custom]);
  expect(saved).not.toHaveProperty("category");

  await page.reload();
  await page.getByTestId("admin-act-select").click();
  await page.getByRole("button", { name: "编辑活动" }).click();
  await page.getByRole("button", { name: "移除分类: 工作坊" }).click();
  await page.getByRole("button", { name: "编辑分类预设" }).click();
  const edit = page.getByRole("dialog", { name: "编辑分类预设" });
  await edit.getByRole("combobox", { name: "要改名的分类" }).click();
  await page.getByRole("option", { name: "技术分享" }).click();
  await expect(edit).toContainText("所有使用此分类的活动");
  await expect(edit.getByLabel("英文名称")).toHaveValue("Tech Talk");
  const rename = edit.getByRole("button", { name: "确认全局改名" });
  await expect(rename).toBeDisabled();
  await edit.getByLabel("中文名称").fill("专题讲座");
  await edit.getByLabel("英文名称").fill("Lecture");
  const update = page.waitForRequest("**/api/v1/admin/activity-categories/tech_talk");
  await rename.click();
  const changed = await update;
  expect(changed.method()).toBe("PUT");
  expect(changed.headers()["x-xca-expected-user"]).toBe(member.account.id);
  expect(changed.postDataJSON()).toEqual({ name_zh: "专题讲座", name_en: "Lecture" });
  await expect(page.getByRole("button", { name: "移除分类: 专题讲座" })).toBeVisible();
  await page.getByTestId("admin-act-save").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(panel).toContainText("专题讲座 · 开源交流");
  await expect(panel).not.toContainText("工作坊");
  expect(saved?.categories).toEqual(["tech_talk", custom]);
});

test("the public filter sends a secondary category code and localized names survive navigation", async ({
  page,
  baseURL,
}) => {
  await page.context().addCookies([{ name: "xca-locale", value: "en", url: baseURL }]);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.route("**/api/v1/activity-categories", (route) =>
    route.fulfill({ json: { categories } }),
  );
  await page.route("**/api/v1/activities?*", (route) => {
    const code = new URL(route.request().url()).searchParams.get("category");
    const activities =
      code === custom
        ? [base]
        : [base, { ...base, id: "other", title: "Other", categories: ["tech_talk"] }];
    return route.fulfill({ json: { activities } });
  });
  await page.route(`**/api/v1/activities/${slug}`, (route) =>
    route.fulfill({ json: { ...base, my_registration_status: "registered" } }),
  );
  await page.route(`**/api/v1/account/activities/${id}/pass`, (route) =>
    route.fulfill({
      json: { ...base, activity_title: title, display_name: member.profile.login_name },
    }),
  );
  await page.goto("/activities");
  const rows = page.getByTestId("activity-list-row");
  await expect(rows).toHaveCount(2);
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await page.getByRole("combobox", { name: "Category", exact: true }).click();
  await page.getByRole("option", { name: "Open Source" }).click();
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Lecture · Open Source");
  await rows.getByRole("link", { name: title }).click();
  await expect(page.getByTestId("activity-detail")).toContainText("Lecture · Open Source");
  await page.getByTestId("activity-view-pass-btn").click();
  await expect(page.getByTestId("activity-pass-card")).toContainText("Lecture · Open Source");
});

test("a custom-category pass stays readable when the activity cover is no longer available", async ({
  page,
}) => {
  const url = `/api/v1/media/images/${id}`;
  const item = {
    ...base,
    categories: [custom],
    my_registration_status: "registered",
    cover_image: { image_id: id, url, width: 16, height: 9, content_type: "image/png" },
  };
  await page.route("**/api/v1/activity-categories", (route) =>
    route.fulfill({ json: { categories } }),
  );
  await page.route(`**/api/v1/activities/${slug}`, (route) => route.fulfill({ json: item }));
  const passRead = Promise.withResolvers<void>();
  await page.route(`**/api/v1/account/activities/${id}/pass`, async (route) => {
    await passRead.promise;
    await route.fulfill({
      json: {
        ...base,
        activity_id: id,
        activity_title: title,
        categories: item.categories,
        display_name: member.profile.login_name,
        login_name: member.profile.login_name,
      },
    });
  });
  await page.route(`**${url}`, (route) =>
    route.fulfill({ path: "tests/e2e/support/project-thumbnail.png" }),
  );
  await page.goto(`/activities/${slug}`);
  const open = page.getByTestId("activity-view-pass-btn");
  const card = page.getByTestId("activity-pass-card");
  await open.click();
  try {
    const loading = page.getByRole("dialog").locator(".activity-pass");
    await expect(loading).toHaveCSS("overflow", "visible");
    await expect(loading.locator(".pass-sheet")).toHaveCSS("overflow", "clip");
  } finally {
    passRead.resolve();
  }
  await expect(card.locator("img")).toHaveJSProperty("naturalWidth", 16);
  await expect(card).toHaveCSS("overflow", "visible");
  expect(await card.evaluate((el) => getComputedStyle(el, "::after").boxShadow)).not.toBe("none");
  const sheet = card.locator(".pass-sheet");
  await expect(sheet).toHaveCSS("overflow", "clip");
  await expect(sheet).toHaveCSS(
    "border-radius",
    await card.evaluate((el) => getComputedStyle(el).borderRadius),
  );
  await page.keyboard.press("Escape");
  await expect(card).toBeHidden();

  await page.route(`**${url}`, (route) => route.fulfill({ status: 404 }));
  await page.setViewportSize({ width: 320, height: 740 });
  await page.reload();
  await open.click();
  await expect(card.getByRole("heading", { name: title })).toBeVisible();
  await expect(card).toContainText("开源交流");
  await expect(card.locator("img")).toHaveCount(0);
  expect(await card.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

test("the passport and check-in context use the same ordered bilingual directory", async ({
  page,
}) => {
  const item = {
    ...base,
    activity_title: title,
    activity_id: id,
    activity_slug: slug,
    activity_status: "published",
    registration_status: "registered",
    required_count: 2,
    completed_count: 1,
    categories: [custom, "tech_talk"],
  };
  await page.route("**/api/v1/activity-categories", (route) =>
    route.fulfill({ json: { categories } }),
  );
  await page.route("**/api/v1/account/activities/passport", (route) =>
    route.fulfill({
      json: {
        items: [item],
        total_registered: 1,
        upcoming_count: 1,
        total_attended: 0,
        total_completed: 0,
      },
    }),
  );
  await page.route("**/api/v1/activities/pulse/context", (route) =>
    route.fulfill({
      json: {
        ...item,
        authenticated: true,
        eligible: true,
        checkpoint_title: "入场",
        session_status: "open",
      },
    }),
  );
  await page.goto("/account?section=activities");
  const card = page.getByTestId("passport-activity-item");
  await expect(card).toContainText("开源交流 · 专题讲座");
  await expect(card.getByRole("progressbar")).toBeVisible();
  await expectSingleBackdrop(card);
  await page.goto(`/activities/${slug}/checkin`);
  await expect(page.getByTestId("pulse-checkin-page")).toContainText("开源交流 · 专题讲座");
});
