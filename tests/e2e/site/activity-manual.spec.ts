import { expect, type Page, test } from "@playwright/test";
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
  await page.route("**/registrations", (route) => route.fulfill({ json: { registrations: [] } }));
  await page.route("**/participant-candidates*", (route) =>
    route.fulfill({ json: { candidates, next_cursor: null } }),
  );
  await page.goto("/admin/activities");
  await page.getByTestId("admin-act-select").click();
  await expect(page.getByTestId("admin-activity-detail")).toBeVisible();
}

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

test("enhanced check-in keeps the live code separate from TOTP without WebAuthn", async ({
  page,
}) => {
  await installAccountFixture(page.context());
  await page.addInitScript(() => {
    Object.defineProperty(window, "PublicKeyCredential", { value: undefined });
  });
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
        require_passkey: true,
        challenge_valid: route.request().postDataJSON().code === target.code,
      },
    }),
  );
  const proofs: unknown[] = [];
  const submissions: unknown[] = [];
  await page.route("**/api/v1/activities/step-up/options", (route) => {
    expect(route.request().headers()["x-xca-expected-user"]).toBe(member.account.id);
    proofs.push(route.request().postDataJSON());
    if (proofs.length === 1) {
      return route.fulfill({ status: 403, json: { error: { code: "recent_otp_required" } } });
    }
    return route.fulfill({ json: { step_up_id: "checkin-proof" } });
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
            verification_method: "code_totp",
          },
        ],
      },
    });
  });
  await page.goto(`/activities/${slug}/checkin`);
  await page.getByTestId("pulse-code-input").fill(target.code);
  await page.getByTestId("pulse-verify-code-btn").click();
  await page.getByTestId("pulse-confirm-passkey-btn").click();
  await expect(page.getByTestId("pulse-checkin-error")).toContainText("不支持 Passkey");
  await expect(page.getByTestId("pulse-confirm-btn")).toHaveCount(0);
  await expect(page.getByTestId("pulse-checkin-page")).toContainText("24 小时");
  await page.getByRole("button", { name: "使用近期邮箱 OTP + TOTP" }).click();
  const code = page.getByLabel("验证器中的 6 位 TOTP");
  const submit = page.getByTestId("pulse-confirm-totp-btn");
  await code.fill("12345A");
  await expect(submit).toBeDisabled();
  await code.fill("012345");
  await submit.click();
  await expect(page.getByTestId("pulse-checkin-error")).toContainText("邮箱 OTP 重新登录");
  await expect(code).toHaveValue("");
  expect(submissions).toEqual([]);
  const proof = { purpose: "activity_checkin", method: "totp", target };
  expect(proofs).toEqual([{ ...proof, code: "012345" }]);
  await code.fill("123456");
  await submit.click();
  await expect(page.getByTestId("activity-pass-card")).toContainText("口令 + 邮箱 OTP + TOTP");
  expect(proofs).toEqual([
    { ...proof, code: "012345" },
    { ...proof, code: "123456" },
  ]);
  expect(submissions).toEqual([{ ...target, step_up_id: "checkin-proof" }]);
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

test("manual registration and check-in support select-all and batch submission", async ({
  page,
}) => {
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

  await page.getByRole("radio", { name: "使用近期邮箱 OTP" }).click();
  let stepUpBody: Record<string, unknown> | undefined;
  let batchBody: Record<string, unknown> | undefined;
  await page.route("**/api/v1/activities/step-up/options", async (route) => {
    stepUpBody = route.request().postDataJSON();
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
  await expect.poll(() => batchBody).not.toBeUndefined();
  expect(stepUpBody).toMatchObject({
    purpose: "activity_attendance_override",
    method: "email_otp",
    target: {
      activity_id: id,
      checkpoint_id: checkpoint.id,
      action: "manual_batch",
      user_ids: [walkin.user_id, walkinTwo.user_id],
      is_late: false,
      register: true,
      reason: "现场人工补签",
    },
  });
  expect(batchBody).toMatchObject({
    checkpoint_id: checkpoint.id,
    user_ids: [walkin.user_id, walkinTwo.user_id],
    is_late: false,
    register: true,
    reason: "现场人工补签",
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
