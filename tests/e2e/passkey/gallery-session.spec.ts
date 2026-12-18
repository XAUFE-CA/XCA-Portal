import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { returnFocus } from "../support/account-center";
import {
  account,
  dbExec,
  dbScalar,
  logout,
  openQa,
  origin,
  otpLogin,
  resetPasskeyState,
} from "./support";

test.use({ reducedMotion: "reduce", trace: "off", video: "off" });

test.beforeEach(() => resetPasskeyState());

function grantAccess() {
  const reviewer = account("primary");
  const author = account("alternate");
  dbExec(`INSERT INTO gallery.access(user_id,is_member,can_review)
    SELECT id,login_name='${author.login}',login_name='${reviewer.login}' FROM users
    WHERE login_name IN ('${reviewer.login}','${author.login}')`);
}

function cleanup(title: string) {
  dbExec(`DELETE FROM gallery.reviews WHERE project_id IN
      (SELECT id FROM gallery.projects WHERE content->>'name'='${title}');
    DELETE FROM gallery.projects WHERE content->>'name'='${title}';
    DELETE FROM gallery.access WHERE user_id IN
      (SELECT id FROM users WHERE login_name IN ('${account("primary").login}','${account("alternate").login}'))`);
}

async function fillSubmission(page: Page, title: string) {
  const form = page.getByRole("form", { name: "作品信息" });
  await form.getByRole("textbox", { name: "作品名称" }).fill(title);
  await form.getByRole("textbox", { name: "作者" }).fill("Reviewer");
  await form.getByRole("combobox", { name: "主分类" }).click();
  await page.getByRole("option", { name: "创意实验" }).click();
  await form.getByRole("textbox", { name: "作品简介" }).fill("Unpublished submission");
  await form.getByRole("combobox", { name: "预览途径" }).click();
  await page.getByRole("option", { name: "作者站点" }).click();
  await form.getByRole("textbox", { name: "预览链接" }).fill("https://example.test/");
  await form.getByRole("button", { name: "发布日期" }).click();
  await page.getByRole("button", { name: "今天" }).click();
  await form.getByRole("textbox", { name: "当前版本" }).fill("1");
  return form.getByRole("button", { name: "提交作品" });
}

async function submitAndReopen(page: Page, title: string) {
  await page.goto("/showcase/submit");
  const submit = await fillSubmission(page, title);
  await submit.click();
  await expect(page.getByText("作品已提交，等待审核。")).toBeVisible();
  await page.reload();
  await page.getByText(/^我的投稿/).click();
  await expect(page.getByRole("heading", { name: `${title} · 1` })).toBeVisible();
  await page.getByText("作品审核").click();
  await expect(page.getByText(title, { exact: true })).toBeVisible();
}

test("@live-passkey a peer logout clears gallery records, reviews and an outstanding refresh", async ({
  context,
  page,
  request,
}) => {
  const peer = await context.newPage();
  const author = account("alternate");
  await openQa(peer);
  await otpLogin(peer, request, author, true);
  await logout(peer);
  await otpLogin(peer, request, account("primary"), true);
  grantAccess();
  const title = `Private ${randomUUID()}`;
  const release = Promise.withResolvers<void>();
  try {
    await submitAndReopen(page, title);
    const draft = page.getByRole("textbox", { name: "作品名称" });
    await draft.fill("Private draft");
    const checked = page.waitForResponse("**/api/v1/auth/session");
    await returnFocus(page);
    await checked;
    await expect(draft).toHaveValue("Private draft");

    const held = Promise.withResolvers<void>();
    await page.route(
      "**/api/v1/gallery/mine",
      async (route) => {
        const response = await route.fetch();
        held.resolve();
        await release.promise;
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    await page.getByRole("button", { name: "刷新", exact: true }).first().click();
    await held.promise;
    await logout(peer);
    await expect(page.getByText(/请先在首页终端输入 login/)).toBeVisible();
    await expect(page.getByText(title)).toHaveCount(0);
    await expect(page.getByText("作品审核")).toHaveCount(0);
    await expect(draft).toHaveCount(0);

    await otpLogin(peer, request, author);
    await expect(draft).toHaveValue("");
    release.resolve();
    await page.unrouteAll({ behavior: "wait" });
    await page.getByText(/^我的投稿/).click();
    await expect(page.getByText("还没有投稿。")).toBeVisible();
    await expect(page.getByText(title)).toHaveCount(0);
    await expect(page.getByText("作品审核")).toHaveCount(0);
  } finally {
    release.resolve();
    await peer.close();
    cleanup(title);
  }
});

test("@live-passkey gallery writes recheck a changed account before any peer notification", async ({
  browser,
  context,
  page,
  request,
}) => {
  const other = await browser.newContext({ baseURL: origin });
  const title = `Private ${randomUUID()}`;
  try {
    const peer = await other.newPage();
    await openQa(peer);
    await otpLogin(peer, request, account("alternate"), true);
    await openQa(page);
    await otpLogin(page, request, account("primary"), true);
    grantAccess();
    const reviewer = await context.cookies(origin);
    await submitAndReopen(page, title);
    const reason = page.getByRole("textbox", { name: "退回或下架原因" });
    const reject = page.getByRole("button", { name: "退回", exact: true });
    await page.getByText(title, { exact: true }).click();
    await reason.fill("Private note");

    // Two live sessions let the cookie change before the shared client receives an event.
    // 用两个真实会话模拟 Cookie 先于跨标签通知发生变化。
    await context.addCookies(await other.cookies(origin));
    await reject.click();
    await expect(page.getByText("作品审核")).toHaveCount(0);
    await expect(page.getByText(title)).toHaveCount(0);
    const submit = await fillSubmission(page, title);
    await context.addCookies(reviewer);
    await submit.click();
    await expect(page.getByText("作品审核")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "作品名称" })).toHaveValue("");
    expect(
      dbScalar(`SELECT count(*) FROM gallery.projects WHERE content->>'name'='${title}'`),
    ).toBe("1");
    await page.getByText("作品审核").click();
    await page.getByText(title, { exact: true }).click();
    await expect(reason).toHaveValue("");
    await reason.fill("Please revise");
    await reject.click();
    await page.getByText(/^我的投稿/).click();
    await expect(page.getByText("Please revise", { exact: true })).toBeVisible();
  } finally {
    await other.close();
    cleanup(title);
  }
});
