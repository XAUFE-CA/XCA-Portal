import { expect, type Locator, type Page, test } from "@playwright/test";
import { installAccountFixture, member } from "../support/account-center";

const slug = "campus-workshop";
const id = "fcaa5388-329b-41eb-896f-e74a8e264781";
const checkpoint = {
  id: "4fe18efc-9765-4def-a9a9-ca6a6f016c85",
  title: "入场",
  kind: "check_in",
  session_status: "open",
  rotation_seconds: 30,
  allow_qr: true,
  allow_code: true,
  require_registration: true,
};
const activity = {
  id,
  slug,
  title: "开源工作坊",
  status: "published",
  categories: ["workshop"],
  format: "offline",
  version: 2,
  starts_at: "2030-06-01T01:00:00Z",
  ends_at: "2030-06-01T03:00:00Z",
  location: "A201",
  summary: "从第一次贡献开始",
  organizer_label: "XCA",
  visibility: "public",
  eligibility: "active_member",
  capacity: 20,
  registered_count: 18,
  waitlisted_count: 0,
  registration_open: true,
  eligible_for_register: true,
  my_registration_status: "registered",
  pulse_open: true,
  featured: true,
  my_checkpoints: [],
  checkpoints: [checkpoint],
  speakers: [],
  agenda: [],
  resources: [],
};
const walkin = {
  user_id: "11111111-1111-4111-8111-111111111111",
  login_name: "walkin-lin",
  real_name: "林明",
  is_active_member: true,
  eligible: true,
  registration_status: null,
  checked_in: false,
};
const walkinTwo = {
  user_id: "33333333-3333-4333-8333-333333333333",
  login_name: "walkin-zhao",
  real_name: "赵岚",
  is_active_member: true,
  eligible: true,
  registration_status: null,
  checked_in: false,
};
const accountOnly = {
  user_id: "22222222-2222-4222-8222-222222222222",
  login_name: "account-chen",
  real_name: "陈非",
  is_active_member: false,
  eligible: false,
  registration_status: null,
  checked_in: false,
};

async function openAdminActivity(page: Page, candidates = [walkin, walkinTwo, accountOnly]) {
  await installAccountFixture(page.context());
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.context().route("**/api/v1/account/permissions", (route) =>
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
  await page.route("**/api/v1/activity-categories", (route) =>
    route.fulfill({
      json: { categories: [{ code: "workshop", name_zh: "工作坊", name_en: "Workshop" }] },
    }),
  );
  await page.route("**/api/v1/admin/activities", (route) =>
    route.fulfill({ json: { activities: [activity] } }),
  );
  await page.route(`**/api/v1/admin/activities/${id}`, (route) =>
    route.fulfill({ json: activity }),
  );
  await page
    .context()
    .route("**/registrations", (route) => route.fulfill({ json: { registrations: [] } }));
  await page.route("**/participant-candidates*", (route) =>
    route.fulfill({ json: { candidates, next_cursor: null } }),
  );
  await page.goto("/admin/activities");
  await page.getByTestId("admin-act-select").click();
  await expect(page.getByTestId("admin-activity-detail")).toBeVisible();
}

test("a full registration roster keeps the glass panel without blurring each attendee", async ({
  page,
}) => {
  const registrations = Array.from({ length: 60 }, (_, index) => ({
    id: `reg-${index}`,
    user_id: `11111111-1111-4111-8111-${String(index).padStart(12, "0")}`,
    login_name: `attendee-${index}`,
    real_name: "",
    status: "registered",
  }));
  await page.route(`**/api/v1/admin/activities/${id}/registrations`, (route) =>
    route.fulfill({ json: { registrations } }),
  );
  await openAdminActivity(page);
  const rows = page.getByTestId("admin-activity-detail").locator("tbody tr");
  await expect(rows).toHaveCount(registrations.length);
  await rows.last().scrollIntoViewIfNeeded();
  await expect(rows.last().getByRole("button")).toBeInViewport();
  await expect(rows.last()).toContainText("attendee-59");
  const content = rows.locator("*");
  expect(
    await content.evaluateAll((nodes) =>
      nodes.some((node) => getComputedStyle(node).backdropFilter !== "none"),
    ),
  ).toBe(false);
});

const fullPage = Array.from({ length: 8 }, (_, index) => ({
  ...walkin,
  user_id: `11111111-1111-4111-8111-${String(index).padStart(12, "0")}`,
  login_name: `workshop-member-${index}`,
}));

async function scrollRoster(list: Locator) {
  await expect(list).toHaveCSS("scrollbar-width", "none");
  expect(await list.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await list.hover();
  await list.page().mouse.wheel(0, 240);
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
}

test("narrow management tabs scroll to the organizer picker without moving the page sideways", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openAdminActivity(page, fullPage);
  const tabs = page.locator(".activity-tabs");
  await expect(tabs).toHaveCSS("scrollbar-width", "none");
  const organizers = tabs.getByRole("radio", { name: "负责人配置" });
  await tabs.hover();
  await page.mouse.wheel(600, 0);
  await expect.poll(() => tabs.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  await expect(organizers).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => window.scrollX)).toBe(0);
  await organizers.click();
  await scrollRoster(page.getByTestId("participant-picker").getByRole("list"));
});

test("long candidate and selected lists scroll independently in both manual dialogs", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openAdminActivity(page, fullPage);
  await page.route(
    (url) => url.pathname === `/api/v1/admin/activities/${id}/attendance`,
    (route) => route.fulfill({ json: { attendance: [], next_cursor: null } }),
  );
  for (const mode of ["register", "checkin"]) {
    if (mode === "checkin") await page.getByRole("radio", { name: "签到名单" }).click();
    await page.getByTestId(`admin-manual-${mode}-btn`).click();
    const dialog = page.getByRole("dialog");
    const candidates = dialog.getByTestId("participant-picker").getByRole("list");
    await scrollRoster(candidates);
    await dialog.getByTestId("participant-select-all").click();
    const selected = dialog.getByTestId("manual-selected-list");
    await scrollRoster(selected.getByRole("list"));
    expect(await candidates.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await selected.getByTestId("manual-remove-workshop-member-7").click();
    await expect(selected).toContainText("已选 7 人");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  }
});

test("admin activity management supports picker-based manual registration without UUID input", async ({
  page,
}) => {
  await openAdminActivity(page);
  await expect(page.locator("#org-uid")).toHaveCount(0);

  await page.getByTestId("admin-manual-register-btn").click();
  const dialog = page.getByRole("dialog", { name: "人工补报名" });
  await expect(dialog).toBeVisible();
  await expect(page.locator("#manual-user-id")).toHaveCount(0);
  await expect(dialog.getByTestId(`participant-select-${accountOnly.login_name}`)).toBeDisabled();

  await dialog.locator("#manual-register-candidate-search").fill("林明");
  await dialog.getByTestId("participant-search-btn").click();
  await dialog.getByTestId(`participant-select-${walkin.login_name}`).click();
  await expect(dialog.locator("#manual-register-reason")).toHaveValue("现场人工补报名");

  await page.route(`**/registrations/${walkin.user_id}`, (route) =>
    route.fulfill({
      json: { id: "reg-manual-1", user_id: walkin.user_id, status: "registered" },
    }),
  );
  const adjust = page.waitForRequest(
    (req) => req.method() === "PUT" && req.url().endsWith(`/registrations/${walkin.user_id}`),
  );
  await dialog.getByTestId("manual-register-submit").click();
  expect((await adjust).postDataJSON()).toEqual({
    status: "registered",
    reason: "现场人工补报名",
  });
  await expect(dialog).toBeHidden();
});

test("a verified live code is submitted only after confirmation, without step-up", async ({
  page,
}) => {
  await installAccountFixture(page.context());
  const target = { activity_id: id, checkpoint_id: checkpoint.id, code: "2AB-3CD" };
  await page.route("**/api/v1/activity-categories", (route) =>
    route.fulfill({ json: { categories: [] } }),
  );
  await page.route("**/pulse/context", (route) =>
    route.fulfill({
      json: {
        ...checkpoint,
        activity_id: id,
        activity_title: activity.title,
        activity_status: activity.status,
        checkpoint_id: checkpoint.id,
        checkpoint_title: checkpoint.title,
        categories: activity.categories,
        starts_at: activity.starts_at,
        ends_at: activity.ends_at,
        authenticated: true,
        eligible: true,
        my_registration_status: "registered",
        user_login_name: member.profile.login_name,
        challenge_valid: route.request().postDataJSON().code === target.code,
      },
    }),
  );
  const submissions: unknown[] = [];
  const proofs: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/activities/step-up/")) proofs.push(request.url());
  });
  await page.route("**/pulse/checkin", (route) => {
    expect(route.request().headers()["x-xca-expected-user"]).toBe(member.account.id);
    submissions.push(route.request().postDataJSON());
    return route.fulfill({
      json: {
        ...activity,
        activity_title: activity.title,
        checkpoints: [
          {
            ...checkpoint,
            checkpoint_id: checkpoint.id,
            status: "valid",
            verification_method: "code",
          },
        ],
      },
    });
  });
  await page.goto(`/activities/${slug}/checkin`);
  await page.getByTestId("pulse-code-input").fill(target.code);
  await page.getByTestId("pulse-verify-code-btn").click();
  const checkIn = page.getByTestId("pulse-checkin-page");
  const confirm = checkIn.getByRole("button", { name: "确认签到", exact: true });
  await expect(confirm).toBeVisible();
  await expect(checkIn).toContainText(member.profile.login_name);
  await expect(checkIn.getByRole("button", { name: /Passkey|TOTP/ })).toHaveCount(0);
  expect(submissions).toEqual([]);
  await confirm.click();
  await expect(page.getByTestId("activity-pass-checkpoint")).toContainText("签到口令");
  expect(submissions).toEqual([target]);
  expect(proofs).toEqual([]);
});

test("admin attendance manual check-in binds register flag into step-up and submit", async ({
  page,
}) => {
  await openAdminActivity(page);
  await page.route(
    (url) => url.pathname === `/api/v1/admin/activities/${id}/attendance`,
    (route) => route.fulfill({ json: { attendance: [], next_cursor: null } }),
  );
  await page.getByRole("radio", { name: "签到名单" }).click();

  await page.getByTestId("admin-manual-checkin-btn").click();
  const dialog = page.getByRole("dialog", { name: "人工补签" });
  await expect(dialog).toBeVisible();
  await dialog.getByTestId(`participant-select-${walkin.login_name}`).click();
  await expect(
    dialog.getByText("该签到节点要求参与者已报名，补签时将同时为其完成补报名。"),
  ).toBeVisible();
  await dialog.getByTestId("manual-checkin-confirm").click();

  await expect(page.locator("#activity-stepup-reason")).toHaveValue("现场人工补签");
  await page.getByRole("radio", { name: "使用验证器 TOTP" }).click();
  const code = page.getByLabel("验证器中的 6 位 TOTP");
  await code.fill("12345");
  await expect(page.getByTestId("activity-stepup-submit")).toBeDisabled();
  await code.fill("012345");

  let stepUpBody: Record<string, unknown> | undefined;
  let manualBody: Record<string, unknown> | undefined;
  await page.route("**/api/v1/activities/step-up/options", async (route) => {
    stepUpBody = route.request().postDataJSON();
    await route.fulfill({ json: { step_up_id: "step-up-proof-manual-1" } });
  });
  await page.route("**/attendance/manual", async (route) => {
    manualBody = route.request().postDataJSON();
    await route.fulfill({
      json: {
        id: "att-manual-1",
        checkpoint_id: checkpoint.id,
        checkpoint_title: checkpoint.title,
        user_id: walkin.user_id,
        login_name: walkin.login_name,
        real_name: walkin.real_name,
        status: "valid",
        verification_method: "manual",
        is_late: false,
        checked_in_at: activity.starts_at,
      },
    });
  });
  await page.getByTestId("activity-stepup-submit").click();
  await expect.poll(() => manualBody).not.toBeUndefined();
  expect(stepUpBody).toMatchObject({
    purpose: "activity_attendance_override",
    method: "totp",
    code: "012345",
    target: {
      activity_id: id,
      checkpoint_id: checkpoint.id,
      action: "manual",
      user_id: walkin.user_id,
      is_late: false,
      register: true,
      reason: "现场人工补签",
    },
  });
  expect(manualBody).toEqual({
    checkpoint_id: checkpoint.id,
    user_id: walkin.user_id,
    is_late: false,
    register: true,
    reason: "现场人工补签",
    step_up_id: "step-up-proof-manual-1",
  });
});

test("batch check-in preserves users and reason through email verification", async ({ page }) => {
  await openAdminActivity(page);
  await page.getByTestId("admin-manual-register-btn").click();
  const regDialog = page.getByRole("dialog", { name: "人工补报名" });
  await expect(regDialog).toBeVisible();
  await regDialog.getByTestId("participant-select-all").click();
  await expect(regDialog.getByTestId("manual-selected-list")).toContainText("已选 2 人");
  await expect(regDialog.getByTestId("manual-register-submit")).toContainText("确认补报名（2）");

  const registeredIds: string[] = [];
  await page.route(`**/registrations/*`, async (route) => {
    const uid = route.request().url().split("/").at(-1) ?? "";
    registeredIds.push(uid);
    await route.fulfill({ json: { id: `reg-${uid}`, user_id: uid, status: "registered" } });
  });
  await regDialog.getByTestId("manual-register-submit").click();
  await expect.poll(() => registeredIds.sort()).toEqual([walkin.user_id, walkinTwo.user_id]);
  await expect(regDialog).toBeHidden();

  await page.route(
    (url) => url.pathname === `/api/v1/admin/activities/${id}/attendance`,
    (route) => route.fulfill({ json: { attendance: [], next_cursor: null } }),
  );
  await page.getByRole("radio", { name: "签到名单" }).click();
  await page.getByTestId("admin-manual-checkin-btn").click();
  const checkDialog = page.getByRole("dialog", { name: "人工补签" });
  await checkDialog.getByTestId("participant-select-all").click();
  await expect(checkDialog.getByTestId("manual-selected-list")).toContainText("已选 2 人");
  await expect(
    checkDialog.getByText(
      "该签到节点要求参与者已报名，补签时将同时为其中 2 名未报名用户完成补报名。",
    ),
  ).toBeVisible();
  await checkDialog.getByTestId("manual-checkin-confirm").click();

  const reason = "核对现场签到表后补签";
  await page.getByTestId("activity-stepup-reason").fill(reason);
  await page.getByRole("radio", { name: /邮箱 OTP/ }).click();
  const flow = "a".repeat(43);
  let verified = false;
  const attempts: unknown[] = [];
  let batchBody: Record<string, unknown> | undefined;
  await page.route("**/api/v1/auth/admin/email/code", (route) => {
    expect(route.request().headers()["x-xca-expected-user"]).toBe(member.account.id);
    expect(route.request().postDataJSON()).toEqual({});
    return route.fulfill({
      status: 202,
      headers: { "Retry-After": "60" },
      json: { flow_id: flow, expires_at: new Date(Date.now() + 300_000).toISOString() },
    });
  });
  await page.route("**/api/v1/auth/admin/email/verify", (route) => {
    expect(route.request().headers()["x-xca-expected-user"]).toBe(member.account.id);
    expect(route.request().postDataJSON()).toEqual({ flow_id: flow, code: "012345" });
    verified = true;
    return route.fulfill({ status: 204 });
  });
  await page.route("**/api/v1/activities/step-up/options", async (route) => {
    attempts.push(route.request().postDataJSON());
    if (!verified)
      return route.fulfill({ status: 403, json: { error: { code: "recent_otp_required" } } });
    await route.fulfill({ json: { step_up_id: "step-up-proof-batch-1" } });
  });
  await page.route("**/attendance/manual-batch", async (route) => {
    batchBody = route.request().postDataJSON();
    await route.fulfill({
      status: 201,
      json: { records: [walkin, walkinTwo].map(({ user_id }) => ({ user_id })) },
    });
  });
  await page.getByTestId("activity-stepup-submit").click();
  await page.getByTestId("admin-email-send").click();
  await page.getByTestId("admin-email-code").fill("012345");
  await expect(page.getByTestId("activity-stepup-reason")).toHaveValue(reason);
  expect(batchBody).toBeUndefined();
  await page.getByTestId("admin-email-verify").click();
  await expect.poll(() => batchBody).not.toBeUndefined();
  const expectedStepUp = {
    purpose: "activity_attendance_override",
    method: "email_otp",
    target: {
      activity_id: id,
      checkpoint_id: checkpoint.id,
      action: "manual_batch",
      user_ids: [walkin.user_id, walkinTwo.user_id],
      is_late: false,
      register: true,
      reason,
    },
  };
  expect(attempts).toEqual([expectedStepUp, expectedStepUp]);
  expect(batchBody).toMatchObject({
    checkpoint_id: checkpoint.id,
    user_ids: [walkin.user_id, walkinTwo.user_id],
    is_late: false,
    register: true,
    reason,
    step_up_id: "step-up-proof-batch-1",
  });
});

test("rate limiting stops manual registration and keeps unsent accounts selected", async ({
  page,
}) => {
  const third = { ...accountOnly, eligible: true, is_active_member: true };
  await openAdminActivity(page, [walkin, walkinTwo, third]);
  const submitted: string[] = [];
  await page.route("**/registrations/*", async (route) => {
    const uid = route.request().url().split("/").at(-1) ?? "";
    submitted.push(uid);
    if (uid === walkin.user_id) {
      await route.fulfill({ json: { user_id: uid, status: "registered" } });
      return;
    }
    await route.fulfill({ status: 429, json: { error: { code: "rate_limited" } } });
  });
  await page.getByTestId("admin-manual-register-btn").click();
  const dialog = page.getByRole("dialog", { name: "人工补报名" });
  await dialog.getByTestId("participant-select-all").click();
  await expect(dialog.getByTestId("manual-selected-list")).toContainText("已选 3 人");
  await dialog.getByTestId("manual-register-submit").click();
  await expect(dialog.getByText("请求过于频繁，请稍后再试。")).toBeVisible();
  const selection = dialog.getByTestId("manual-selected-list");
  await expect(selection).toContainText(walkinTwo.real_name);
  await expect(selection).toContainText(third.real_name);
  await expect(selection).not.toContainText(walkin.real_name);
  expect(submitted).toEqual([walkin.user_id, walkinTwo.user_id]);
});
