import { expect, type Page, test } from "@playwright/test";
import type { components } from "../../../backend/api/openapi.generated";
import { alternate, installAccountFixture, member, returnFocus } from "../support/account-center";
import { roleSnapshot } from "../support/role-snapshot";

test.use({ reducedMotion: "reduce" });

const candidate: components["schemas"]["GalleryPurgeCandidate"] = {
  id: "933abd29-af0a-45e5-880f-3c59c8f140b2",
  author: "Portal Author",
  name: "My  Demo",
  version: "r2",
  submittedAt: "2026-12-01T13:30:00Z",
};
const other = {
  ...candidate,
  id: "03d81f81-7123-4fd4-a70e-3e4218951b12",
  author: "Another Author",
};
const target = {
  projectId: candidate.id,
  confirmationName: candidate.name,
  reason: "Confirmed duplicate",
};
const proof = "A".repeat(43);
const path = "**/api/v1/gallery/purge";
const options = `${path}/step-up/options`;
const verify = `${path}/step-up/verify`;

async function setup(page: Page) {
  const account = await installAccountFixture(page.context());
  const state = {
    account,
    allowed: true as boolean | undefined,
    list: [other, candidate],
    listDown: false,
    reads: 0,
    writes: [] as unknown[],
  };
  await page.route("**/api/v1/account/permissions", (route) => {
    const user_id = account.account?.account.id;
    const grants = roleSnapshot("content_admin");
    if (state.allowed === undefined) grants.permissions = ["gallery.review"];
    return route.fulfill({
      json:
        user_id === member.account.id && state.allowed !== false
          ? grants
          : { ...roleSnapshot(), user_id },
    });
  });
  for (const resource of ["reviews", "projects"]) {
    await page.route(`**/api/v1/gallery/${resource}`, (route) => route.fulfill({ json: [] }));
  }
  await page.route(path, (route) => {
    const request = route.request();
    expect(request.headers()["x-xca-expected-user"]).toBe(member.account.id);
    if (request.method() === "GET") {
      state.reads++;
      if (state.listDown) return route.fulfill({ status: 503, json: {} });
      return route.fulfill({ json: state.list });
    }
    const body = request.postDataJSON();
    state.writes.push(body);
    state.list = state.list.filter((item) => item.id !== body.target.projectId);
    return route.fulfill({ status: 204 });
  });
  return state;
}

async function openReviews(page: Page) {
  await page.goto("/admin/gallery-reviews");
  await page.getByRole("tab", { name: /已下架|Withdrawn/ }).click();
}

function controls(page: Page) {
  const dialog = page.getByRole("dialog");
  const record = page.getByRole("row").filter({ hasText: candidate.author });
  return {
    dialog,
    record,
    remove: record.getByRole("button", { name: /永久删除|Delete permanently/ }),
    reason: dialog.getByRole("textbox", { name: /永久删除原因|Reason for permanent deletion/ }),
    name: dialog.getByRole("textbox", { name: /完整作品名称|full project name/ }),
    totp: dialog.getByRole("radio", { name: /OTP \+ TOTP/ }),
    code: dialog.getByRole("textbox", { name: /动态码|authenticator code/ }),
    confirm: dialog.getByRole("button", { name: /确认永久删除|Confirm permanent deletion/ }),
  };
}

test("review permission alone never fetches withdrawn projects; losing purge access clears a draft", async ({
  page,
}) => {
  const state = await setup(page);
  state.allowed = undefined;
  await page.goto("/admin/gallery-reviews");
  const withdrawn = page.getByRole("tab", { name: "已下架" });
  await expect(page.getByRole("main")).toContainText("无法确认会话或权限");
  await expect(withdrawn).toHaveCount(0);
  expect(state.reads).toBe(0);
  state.allowed = true;
  state.listDown = true;
  await returnFocus(page);
  await expect(page.getByText("暂无待审核的作品")).toBeVisible();
  expect(state.reads).toBe(0);
  await withdrawn.click();
  await expect(page.getByText(/无法读取作品列表/)).toBeVisible();
  state.listDown = false;
  await page.getByRole("button", { name: "刷新", exact: true }).click();
  const { dialog, remove, reason, name, totp, code } = controls(page);
  await remove.click();
  await reason.fill(target.reason);
  await name.fill(candidate.name);
  await totp.press("Space");
  await code.fill("123456");
  state.allowed = false;
  await returnFocus(page);
  await expect(dialog).toHaveCount(0);
  await expect(withdrawn).toHaveCount(0);
  await expect(page.getByRole("main")).toContainText("访问被拒绝");
  expect(state.reads).toBe(2);
  state.allowed = true;
  await returnFocus(page);
  await withdrawn.click();
  await remove.click();
  await expect(reason).toHaveValue("");
  await expect(name).toHaveValue("");
  await totp.press("Space");
  await expect(code).toHaveValue("");
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.writes).toEqual([]);
});

test("permanent deletion binds one exact project and trimmed reason to a fresh high-risk TOTP", async ({
  page,
}) => {
  const state = await setup(page);
  const attempts: unknown[] = [];
  await page.route(options, (route) => {
    expect(route.request().headers()["x-xca-expected-user"]).toBe(member.account.id);
    attempts.push(route.request().postDataJSON());
    const failure = ["recent_otp_required", "totp_not_ready", "invalid_or_expired_code"][
      attempts.length - 1
    ];
    if (failure)
      return route.fulfill({
        status: attempts.length === 3 ? 400 : 403,
        json: { error: { code: failure } },
      });
    return route.fulfill({ json: { step_up_id: proof } });
  });
  await openReviews(page);
  const { dialog, record, remove, reason, name, totp, code, confirm } = controls(page);
  await expect(record).toContainText(candidate.version);
  await expect(record.locator("time")).toHaveAttribute("datetime", candidate.submittedAt);
  await remove.click();
  await expect(dialog).toContainText("已替换的历史版本");
  await expect(dialog).toContainText("操作与审核记录仍会保留");
  await expect(dialog).toContainText(candidate.author);
  await expect(dialog.getByRole("radio")).toHaveCount(2);
  await expect(dialog.getByRole("radio", { name: "使用 Passkey" })).toBeChecked();
  await name.fill(candidate.name);
  for (const input of ["  ", "名".repeat(241), "OTP 123456"]) {
    await reason.fill(input);
    await expect(confirm).toBeDisabled();
  }
  await reason.fill(`  ${target.reason}  `);
  for (const wrong of ["My Demo", "my  Demo", `${candidate.name} `]) {
    await name.fill(wrong);
    await expect(confirm).toBeDisabled();
  }
  await name.fill(candidate.name);
  await expect(confirm).toBeEnabled();
  await totp.press("Space");
  await code.fill("01234");
  await expect(confirm).toBeDisabled();
  const errors = [/请在此处验证邮箱/, /绑定 TOTP 满 24 小时/, /动态码不正确/];
  for (const [index, error] of errors.entries()) {
    await code.fill(`01234${index}`);
    await confirm.click();
    await expect(dialog.getByRole("alert")).toContainText(error);
    if (index === 0) {
      await expect(confirm).toBeDisabled();
      await dialog.getByTestId("admin-email-cancel").click();
      await expect(reason).toHaveValue(`  ${target.reason}  `);
    }
    await expect(code).toHaveValue("");
    await expect(name).toHaveValue(candidate.name);
    await expect(totp).toBeChecked();
    expect(state.writes).toEqual([]);
  }
  await code.fill("012343");
  await confirm.click();
  await expect(page.getByText("作品已永久删除，无法恢复。")).toBeVisible();
  await expect(record).toHaveCount(0);
  await expect(page.getByText(other.author)).toBeVisible();
  expect(attempts).toEqual(
    [0, 1, 2, 3].map((digit) => ({ target, method: "totp", code: `01234${digit}` })),
  );
  expect(state.writes).toEqual([{ target, step_up_id: proof }]);
});

test("Passkey verification binds the same target on mobile and a conflict refreshes without retry", async ({
  page,
  context,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Missing browser origin");
  const state = await setup(page);
  await context.addCookies([{ name: "xca-locale", value: "en", url: baseURL }]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator.credentials, "get", {
      value: async () => ({
        id: "YQ",
        rawId: new Uint8Array([97]),
        type: "public-key",
        getClientExtensionResults: () => ({}),
        response: {
          clientDataJSON: new Uint8Array([98]),
          authenticatorData: new Uint8Array([99]),
          signature: new Uint8Array([100]),
        },
      }),
    });
  });
  const requests: unknown[] = [];
  await page.route(options, (route) => {
    requests.push(route.request().postDataJSON());
    expect(route.request().headers()["x-xca-expected-user"]).toBe(member.account.id);
    const publicKey = { challenge: "YWJj", rpId: "localhost", userVerification: "required" };
    return route.fulfill({ json: { flow_id: proof, publicKey } });
  });
  await page.route(verify, (route) => {
    requests.push(route.request().postDataJSON());
    expect(route.request().headers()["x-xca-expected-user"]).toBe(member.account.id);
    return route.fulfill({ status: 204 });
  });
  await page.route(path, (route) => {
    if (route.request().method() === "GET") return route.fallback();
    requests.push(route.request().postDataJSON());
    expect(route.request().headers()["x-xca-expected-user"]).toBe(member.account.id);
    state.list = [];
    return route.fulfill({ status: 409, json: { error: { code: "conflict" } } });
  });
  await openReviews(page);
  const { dialog, remove, reason, name, confirm } = controls(page);
  await remove.press("Enter");
  await expect(dialog).toContainText("at least 24 hours ago");
  await reason.fill(target.reason);
  await name.fill(candidate.name);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await test.info().attach("mobile-purge-confirmation", {
    body: await page.screenshot({ animations: "disabled" }),
    contentType: "image/png",
  });
  await confirm.click();
  await expect(page.getByText(/The project name or status has changed/)).toBeVisible();
  await expect(page.getByText(/No withdrawn projects/)).toBeVisible();
  await expect(dialog).toHaveCount(0);
  expect(requests).toEqual([
    { method: "passkey", target },
    { flow_id: proof, target, credential: expect.objectContaining({ id: "YQ" }) },
    { target, step_up_id: proof },
  ]);
});

test("an expired proof requires new verification and a lost response triggers only a read", async ({
  page,
}) => {
  const state = await setup(page);
  const nextProof = `${"B".repeat(42)}A`;
  const codes: string[] = [];
  await page.route(options, (route) => {
    codes.push(route.request().postDataJSON().code);
    return route.fulfill({ json: { step_up_id: codes.length === 1 ? proof : nextProof } });
  });
  await page.route(path, (route) => {
    if (route.request().method() === "GET") return route.fallback();
    state.writes.push(route.request().postDataJSON());
    if (state.writes.length === 1) {
      return route.fulfill({
        status: 400,
        json: { error: { code: "invalid_or_expired_step_up" } },
      });
    }
    state.list = [other];
    return route.abort("connectionreset");
  });
  await openReviews(page);
  const { dialog, remove, reason, name, totp, code, confirm } = controls(page);
  await remove.click();
  await reason.fill(target.reason);
  await name.fill(candidate.name);
  await totp.press("Space");
  await code.fill("012345");
  await confirm.click();
  await expect(dialog.getByRole("alert")).toContainText("本次确认已失效");
  await expect(code).toHaveValue("");
  await expect(confirm).toBeDisabled();
  await code.fill("654321");
  await confirm.click();
  await expect(page.getByText(/无法确认永久删除结果/)).toBeVisible();
  await expect(page.getByText(other.author)).toBeVisible();
  await expect(remove).toHaveCount(0);
  expect(codes).toEqual(["012345", "654321"]);
  expect(state.writes).toEqual([
    { target, step_up_id: proof },
    { target, step_up_id: nextProof },
  ]);
});

test("switching the session before a TOTP proof returns cannot send the deletion", async ({
  page,
}) => {
  const state = await setup(page);
  await openReviews(page);
  const { dialog, remove, reason, name, totp, code, confirm } = controls(page);
  await remove.click();
  await reason.fill(target.reason);
  await name.fill(candidate.name);
  await totp.press("Space");
  await code.fill("012345");
  // The first session check refreshes the original profile in parallel with the TOTP request.
  // 首次会话检查会与 TOTP 请求并行刷新原账号资料，等资料返回后再切换账号。
  const originalProfile = page.waitForResponse("**/api/v1/account/me");
  await page.route(options, async (route) => {
    await originalProfile;
    state.account.account = alternate;
    return route.fulfill({ json: { step_up_id: proof } });
  });
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("main")).toContainText("访问被拒绝");
  await expect(page.getByRole("tab", { name: "已下架" })).toHaveCount(0);
  expect(state.account.account).toBe(alternate);
  expect(state.writes).toEqual([]);
});
