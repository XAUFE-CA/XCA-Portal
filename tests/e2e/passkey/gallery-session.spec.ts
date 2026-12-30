import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import type { components } from "../../../backend/api/openapi.generated";
import { returnFocus } from "../support/account-center";
import {
  cleanup,
  galleryMember,
  openReview,
  purgeWithdrawn,
  withdrawPublished,
} from "./gallery-fixture";
import {
  dbExec,
  dbScalar,
  installVirtualAuthenticator,
  logout,
  openSecurity,
  origin,
  otpLogin,
  registerPasskey,
  resetPasskeyState,
} from "./support";

test.use({ reducedMotion: "reduce", trace: "off", video: "off" });

test.beforeEach(() => resetPasskeyState());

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

function coverPreview(page: Page) {
  return page
    .getByRole("complementary", { name: "展示预览" })
    .getByRole("img", { name: "项目缩略图" });
}

async function chooseCover(page: Page) {
  await page
    .getByRole("form", { name: "作品信息" })
    .locator('input[type="file"]')
    .setInputFiles("tests/e2e/support/project-thumbnail.png");
  await expect(coverPreview(page)).toHaveAttribute("src", /^blob:/);
  await expect(coverPreview(page)).toHaveJSProperty("naturalWidth", 16);
}

async function submitAndReopen(page: Page, title: string) {
  await page.goto("/showcase/submit");
  const submit = await fillSubmission(page, title);
  await submit.click();
  await expect(page.getByText("作品已提交，等待审核。")).toBeVisible();
  await page.getByRole("link", { name: "查看我的投稿" }).click();
  await expect(page).toHaveURL(/\/account\?section=submissions$/);
  await page.reload();
  await expect(page.getByRole("heading", { name: `${title} · 1` })).toBeVisible();
  await expect(page.getByRole("table", { name: "作品列表" })).toHaveCount(0);
}

test("@live-passkey gallery revision and author withdrawal", async ({ page, request }) => {
  const member = galleryMember("content_admin");
  const title = `Version ${randomUUID()}`;
  const published = async () => {
    const response = await request.get(`${origin}/api/v1/gallery/projects`);
    const rows = (await response.json()) as components["schemas"]["GalleryProject"][];
    return rows.filter((row) => row.name === title);
  };
  try {
    await openSecurity(page);
    await otpLogin(page, request, member);
    await submitAndReopen(page, title);
    await openReview(page, title);
    const approve = page.getByRole("button", { name: "通过并发布" });
    await approve.click();
    await expect(approve).toHaveCount(0);
    const [first] = await published();
    expect(first.version).toBe("1");
    await page.goto("/account?section=submissions");
    await page.getByRole("link", { name: "编辑作品" }).click();
    await page.getByRole("textbox", { name: "当前版本" }).fill("2");
    await page.getByRole("button", { name: "提交修改" }).click();
    await page.getByRole("link", { name: "查看我的投稿" }).click();
    await expect(page.getByText("修改稿待审核", { exact: true })).toBeVisible();
    expect(await published()).toEqual([first]);
    await openReview(page, title);
    const changes = page.getByRole("region", { name: "修改对比" });
    await expect(changes.locator('dt:text-is("当前版本") ~ dd')).toHaveText(["1", "2"]);
    await expect(page.getByText(title, { exact: true })).toHaveCount(1);
    await approve.click();
    await expect(approve).toHaveCount(0);
    expect(await published()).toMatchObject([{ id: first.id, version: "2" }]);
    await page.goto("/account?section=submissions");
    await page.getByRole("button", { name: "下架作品" }).click();
    await page.getByRole("button", { name: "确认下架" }).click();
    await expect.poll(published).toEqual([]);
  } finally {
    cleanup(title, member.id, member.id);
  }
});

test("@live-passkey a peer logout clears gallery records, reviews and an outstanding refresh", async ({
  context,
  page,
  request,
}) => {
  const peer = await context.newPage();
  const queue = await context.newPage();
  const editor = await context.newPage();
  const author = galleryMember();
  const reviewer = galleryMember("content_admin");
  const title = `Private ${randomUUID()}`;
  const release = Promise.withResolvers<void>();
  try {
    await openSecurity(peer);
    await otpLogin(peer, request, author);
    await logout(peer);
    await otpLogin(peer, request, reviewer);
    await submitAndReopen(page, title);
    await openReview(queue, title);
    await editor.goto("/showcase/submit");
    const draft = editor.getByRole("textbox", { name: "作品名称" });
    await draft.fill("Private draft");
    await chooseCover(editor);
    const checked = editor.waitForResponse("**/api/v1/auth/session");
    await returnFocus(editor);
    await checked;
    await expect(draft).toHaveValue("Private draft");
    await expect(coverPreview(editor)).toBeVisible();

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
    await expect(queue.getByRole("article", { name: title })).toHaveCount(0);
    await expect(queue.getByText(/请在首页终端登录后再访问管理后台/)).toBeVisible();
    await expect(editor.getByText(/请先在首页终端输入 login/)).toBeVisible();
    await expect(page.getByTestId("account-terminal-login")).toBeVisible();
    await expect(page.getByText(title)).toHaveCount(0);
    await expect(page.getByText("作品审核")).toHaveCount(0);
    await expect(draft).toHaveCount(0);

    await otpLogin(peer, request, author);
    await expect(draft).toHaveValue("");
    await expect(coverPreview(editor)).toHaveCount(0);
    release.resolve();
    await page.unrouteAll({ behavior: "wait" });
    await expect(page.getByText("还没有投稿。")).toBeVisible();
    await expect(page.getByText(title)).toHaveCount(0);
    await expect(page.getByText("作品审核")).toHaveCount(0);
  } finally {
    release.resolve();
    await editor.close();
    await queue.close();
    await peer.close();
    cleanup(title, reviewer.id, author.id);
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
  const author = galleryMember();
  const reviewer = galleryMember("content_admin");
  try {
    const peer = await other.newPage();
    await openSecurity(peer);
    await otpLogin(peer, request, author);
    await openSecurity(page);
    await otpLogin(page, request, reviewer);
    const reviewerCookies = await context.cookies(origin);
    await submitAndReopen(page, title);
    await openReview(page, title);
    const reason = page.getByRole("textbox", { name: "退回原因" });
    const reject = page.getByRole("button", { name: "确认退回", exact: true });
    await page.getByRole("button", { name: "退回", exact: true }).click();
    await reason.fill("Private note");

    // Two live sessions let the cookie change before the shared client receives an event.
    // 用两个真实会话模拟 Cookie 先于跨标签通知发生变化。
    await context.addCookies(await other.cookies(origin));
    await reject.click();
    await expect(page.getByRole("main")).toContainText("访问被拒绝");
    await expect(page.getByText(title)).toHaveCount(0);
    await page.goto("/showcase/submit");
    const submit = await fillSubmission(page, title);
    await context.addCookies(reviewerCookies);
    await submit.click();
    await expect(page.getByText("作品审核")).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "作品名称" })).toHaveValue("");
    expect(
      dbScalar(`SELECT count(*) FROM gallery.projects WHERE content->>'name'='${title}'`),
    ).toBe("1");
    await openReview(page, title);
    await page.getByRole("button", { name: "退回", exact: true }).click();
    await expect(reason).toHaveValue("");
    await reason.fill("Please revise");
    await reject.click();
    await expect(page.getByText(/作品已退回/)).toBeVisible();
    await page.goto("/account?section=submissions");
    await expect(page.getByText("Please revise", { exact: true })).toBeVisible();
  } finally {
    await other.close();
    cleanup(title, reviewer.id, author.id);
  }
});

async function submitCoverWithLostResponse(page: Page, title: string, authorId: string) {
  const load = Promise.withResolvers<void>();
  await page.route(
    "**/api/v1/gallery/mine",
    async (route) => {
      await load.promise;
      await route.continue();
    },
    { times: 1 },
  );
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  const preview = page.locator(".vibe-submission__preview");
  let reserved: number;
  try {
    await page.goto("/showcase/submit");
    await expect(page.locator(".vibe-submission__form .cover-picker-skeleton")).toBeVisible();
    const slot = preview.locator(".cover-skeleton");
    await expect(slot).toBeVisible();
    reserved = await slot.evaluate((el) => el.getBoundingClientRect().top + scrollY);
    await expect(page.getByRole("form", { name: "作品信息" })).toHaveCount(0);
  } finally {
    load.resolve();
  }
  await expect(page.locator(".cover-picker")).toBeVisible();
  const position = await preview
    .locator(".project-thumbnail")
    .evaluate((el) => el.getBoundingClientRect().top + scrollY);
  expect(Math.abs(position - reserved)).toBeLessThan(24);
  if (viewport) await page.setViewportSize(viewport);
  const submit = await fillSubmission(page, title);
  const writes: string[] = [];
  const lookups: string[] = [];
  page.on("request", (call) => {
    if (call.method() === "PUT") writes.push(call.url());
    if (call.method() === "GET" && call.url().includes("/media/uploads/")) lookups.push(call.url());
  });
  await chooseCover(page);
  expect(writes).toEqual([]);
  let saves = 0;
  let committed = false;
  await page.route("**/api/v1/gallery/projects", async (route) => {
    saves++;
    committed = (await route.fetch()).ok();
    await route.abort("failed");
  });
  const upload = page.waitForRequest("**/api/v1/media/uploads/gallery-thumbnail/*");
  const save = page.waitForRequest("**/api/v1/gallery/projects");
  await submit.click();
  await expect(page.getByText("作品已提交，等待审核。")).toBeVisible();
  expect(committed).toBe(true);
  expect(saves).toBe(1);
  expect(writes).toEqual([(await upload).url()]);
  expect((await upload).headers()["x-xca-expected-user"]).toBe(authorId);
  expect((await save).headers()["x-xca-expected-user"]).toBe(authorId);
  const body = (await save).postDataJSON() as components["schemas"]["GallerySubmission"];
  expect(body.project).not.toHaveProperty("thumbnail");
  expect(body.thumbnailImageId).toMatch(/^[0-9a-f-]{36}$/);
  const src = `/api/v1/media/images/${body.thumbnailImageId}`;
  expect(lookups).toContain(`${origin}/api/v1/media/uploads/${writes[0].split("/").at(-1)}`);
  await page.unroute("**/api/v1/gallery/projects");
  return src;
}

test("@live-passkey after a lost gallery response a content administrator publishes, withdraws and purges the project", async ({
  browser,
  page,
  request,
}) => {
  const reviewerContext = await browser.newContext({ baseURL: origin });
  const author = galleryMember();
  const reviewer = galleryMember("content_admin");
  const title = `Cover ${randomUUID()}`;
  try {
    await openSecurity(page);
    await otpLogin(page, request, author);
    const src = await submitCoverWithLostResponse(page, title, author.id);
    await page.getByRole("link", { name: "查看我的投稿" }).click();
    const mine = page.getByRole("article").filter({ hasText: title }).getByRole("img");
    await expect(mine).toHaveAttribute("src", src);
    await expect(mine).toHaveJSProperty("naturalWidth", 16);
    await page.context().grantPermissions(["clipboard-write", "clipboard-read"]);
    await mine.click({ button: "right" });
    const copyLink = page.getByRole("menuitem", { name: "复制图片链接" });
    await expect(copyLink).toBeVisible();
    await copyLink.click();
    const link = await page.evaluate(() => navigator.clipboard.readText());
    expect(link).toBe(new URL(src, origin).href);
    expect((await request.get(link)).status()).toBe(404);

    await installVirtualAuthenticator(reviewerContext);
    const queue = await reviewerContext.newPage();
    await openSecurity(queue);
    await otpLogin(queue, request, reviewer);
    await registerPasskey(queue);
    const read = Promise.withResolvers<void>();
    await queue.route(
      link,
      async (route) => {
        await read.promise;
        await route.continue();
      },
      { times: 1 },
    );
    const review = queue.getByRole("article", { name: title });
    const approve = review.getByRole("button", { name: "通过并发布" });
    try {
      await queue.goto("/account");
      const reviewsLink = queue.getByRole("link", { name: "作品审核" });
      await expect(reviewsLink).toHaveAttribute("href", "/admin/gallery-reviews");
      await expect(queue.getByRole("link", { name: "内容审计" })).toHaveAttribute(
        "href",
        "/admin/gallery-audit",
      );
      await reviewsLink.click();
      await queue.getByRole("link", { name: `审核 ${title}`, exact: true }).click();
      await expect(review.locator(".cover-skeleton")).toBeVisible();
      await expect(approve).toBeDisabled();
    } finally {
      read.resolve();
    }
    const image = review.getByRole("img");
    await expect(image).toHaveAttribute("src", src);
    await expect(image).toHaveCSS("object-fit", "contain");
    await expect(image).toHaveJSProperty("naturalWidth", 16);
    await expect(review.locator(".cover-skeleton")).toHaveCount(0);
    await expect(approve).toBeEnabled();
    await approve.click();
    await expect(queue.getByRole("button", { name: "通过并发布" })).toHaveCount(0);
    const published = await request.get(src);
    expect(published.status()).toBe(200);
    expect(published.headers()["cache-control"]).toContain("no-store");
    expect(published.headers()["content-type"]).toBe("image/webp");
    await page.goto("/showcase");
    const card = page.getByRole("button", { name: `查看 ${title} 的作品详情` });
    await expect(card.locator("img")).toHaveAttribute("src", src);
    await card.press("Enter");
    await expect(page.getByRole("dialog", { name: title }).getByRole("img")).toHaveAttribute(
      "src",
      src,
    );

    await withdrawPublished(queue, title);
    expect((await request.get(src)).status()).toBe(404);
    expect((await queue.request.get(link)).status()).toBe(404);
    expect((await page.request.get(link)).status()).toBe(200);
    await page.context().addCookies(await reviewerContext.cookies(origin));
    expect((await page.request.get(link)).status()).toBe(404);
    await purgeWithdrawn(queue, title, reviewer.id, src);
  } finally {
    await reviewerContext.close();
    cleanup(title, reviewer.id, author.id);
  }
});

test("@live-passkey retry keeps the upload until replacement and missing covers allow only a return", async ({
  page,
  request,
}) => {
  const reviewer = galleryMember("content_admin");
  const title = `Retry ${randomUUID()}`;
  try {
    await openSecurity(page);
    await otpLogin(page, request, reviewer);
    await page.goto("/showcase/submit");
    const submit = await fillSubmission(page, title);
    await chooseCover(page);
    let uploads = 0;
    const attempts: components["schemas"]["GallerySubmission"][] = [];
    page.on("request", (call) => {
      if (call.method() === "PUT" && call.url().includes("/media/uploads/")) uploads++;
    });
    await page.route("**/api/v1/gallery/projects", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      attempts.push(route.request().postDataJSON());
      if (attempts.length <= 2) return route.abort("failed");
      await route.continue();
    });
    for (const count of [1, 2]) {
      await submit.click();
      await expect.poll(() => attempts.length).toBe(count);
      await expect(page.getByText("投稿失败，请检查填写内容后重试。")).toBeVisible();
      await expect(coverPreview(page)).toBeVisible();
      await expect(page.getByRole("textbox", { name: "作品名称" })).toHaveValue(title);
    }
    expect(uploads).toBe(1);
    expect(attempts[1]).toEqual(attempts[0]);
    await page.getByRole("button", { name: "移除封面", exact: true }).click();
    await expect(coverPreview(page)).toHaveCount(0);
    await chooseCover(page);
    await submit.click();
    await expect(page.getByText("作品已提交，等待审核。")).toBeVisible();
    expect(uploads).toBe(2);
    expect(attempts[2].project).toEqual(attempts[0].project);
    expect(attempts[2].thumbnailImageId).not.toBe(attempts[0].thumbnailImageId);
    expect(attempts[2].requestId).not.toBe(attempts[0].requestId);

    await page.route("**/api/v1/media/images/*", (route) => route.abort("failed"));
    await openReview(page, title);
    const review = page.getByRole("article", { name: title });
    await expect(review.getByText("封面暂时无法显示")).toBeVisible();
    await expect(review.getByRole("button", { name: "通过并发布" })).toBeDisabled();
    await review.getByRole("button", { name: "退回", exact: true }).click();
    await page.getByRole("textbox", { name: "退回原因" }).fill("Cover missing");
    await page.getByRole("button", { name: "确认退回" }).click();
    await expect(page.getByText(/作品已退回/)).toBeVisible();
    await page.goto("/account?section=submissions");
    await expect(page.getByText("Cover missing", { exact: true })).toBeVisible();
  } finally {
    cleanup(title, reviewer.id, reviewer.id);
  }
});

test("@live-passkey switching the session after a cover upload stops the gallery write", async ({
  browser,
  context,
  page,
  request,
}) => {
  const other = await browser.newContext({ baseURL: origin });
  const author = galleryMember();
  const reviewer = galleryMember("content_admin");
  const title = `Switch ${randomUUID()}`;
  try {
    const peer = await other.newPage();
    await openSecurity(peer);
    await otpLogin(peer, request, reviewer);
    await openSecurity(page);
    await otpLogin(page, request, author);
    await page.goto("/showcase/submit");
    const submit = await fillSubmission(page, title);
    await chooseCover(page);
    let uploaded = false;
    let submissions = 0;
    page.on("request", (call) => {
      if (call.method() === "POST" && call.url().endsWith("/gallery/projects")) submissions++;
    });
    await page.route("**/api/v1/media/uploads/gallery-thumbnail/*", async (route) => {
      const response = await route.fetch();
      uploaded = response.ok();
      await context.addCookies(await other.cookies(origin));
      await route.fulfill({ response });
    });
    await submit.click();
    await expect(page.getByRole("textbox", { name: "作品名称" })).toHaveValue("");
    await expect(page.getByText("作品审核")).toHaveCount(0);
    await expect(coverPreview(page)).toHaveCount(0);
    expect(uploaded).toBe(true);
    expect(submissions).toBe(0);
    expect(
      dbScalar(`SELECT count(*) FROM gallery.projects WHERE content->>'name'='${title}'`),
    ).toBe("0");
  } finally {
    await other.close();
    cleanup(title, reviewer.id, author.id);
  }
});

test("@live-passkey suspending membership discards a selected cover before access returns", async ({
  page,
  request,
}) => {
  const author = galleryMember();
  const title = `Access ${randomUUID()}`;
  try {
    await openSecurity(page);
    await otpLogin(page, request, author);
    await page.goto("/showcase/submit");
    const submit = await fillSubmission(page, title);
    await chooseCover(page);
    const preview = await coverPreview(page).getAttribute("src");
    dbExec(`UPDATE memberships SET status='suspended' WHERE user_id='${author.id}'`);
    await returnFocus(page);
    await expect(page.getByText(/仅学社正式成员可以投稿/)).toBeVisible();
    await expect(coverPreview(page)).toHaveCount(0);
    expect(
      await page.evaluate(async (url) => {
        if (!url) throw new Error("Missing preview URL");
        return fetch(url).then(
          () => true,
          () => false,
        );
      }, preview),
    ).toBe(false);
    dbExec(`UPDATE memberships SET status='active' WHERE user_id='${author.id}'`);
    await returnFocus(page);
    await expect(submit).toBeEnabled();
    await expect(page.getByRole("textbox", { name: "作品名称" })).toHaveValue(title);
    await expect(coverPreview(page)).toHaveCount(0);
    const save = page.waitForRequest("**/api/v1/gallery/projects");
    await submit.click();
    await expect(page.getByText("作品已提交，等待审核。")).toBeVisible();
    expect((await save).postDataJSON()).not.toHaveProperty("thumbnailImageId");
  } finally {
    cleanup(title, author.id, author.id);
  }
});

test("@live-passkey disabled uploads offer no cover path and a manual retry without a cover is idempotent", async ({
  page,
  request,
}) => {
  const author = galleryMember();
  const title = `Plain ${randomUUID()}`;
  try {
    await openSecurity(page);
    await otpLogin(page, request, author);
    await page.route("**/api/v1/media/capabilities", (route) =>
      route.fulfill({ json: { gallery_thumbnail: false, activity_cover: true } }),
    );
    await page.goto("/showcase/submit");
    const submit = await fillSubmission(page, title);
    await expect(page.locator('input[type="file"]')).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: /封面/ })).toHaveCount(0);
    const attempts: components["schemas"]["GallerySubmission"][] = [];
    await page.route("**/api/v1/gallery/projects", async (route) => {
      attempts.push(route.request().postDataJSON());
      if (attempts.length > 1) return route.continue();
      await route.fetch();
      await route.abort("failed");
    });
    await submit.click();
    await expect(page.getByText("投稿失败，请检查填写内容后重试。")).toBeVisible();
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).not.toHaveProperty("thumbnailImageId");
    expect(attempts[0].project).not.toHaveProperty("thumbnail");
    expect(
      dbScalar(`SELECT count(*) FROM gallery.projects WHERE content->>'name'='${title}'`),
    ).toBe("1");
    await submit.click();
    await expect(page.getByText("作品已提交，等待审核。")).toBeVisible();
    expect(attempts).toEqual([attempts[0], attempts[0]]);
    expect(
      dbScalar(`SELECT count(*) FROM gallery.projects WHERE content->>'name'='${title}'`),
    ).toBe("1");
  } finally {
    cleanup(title, author.id, author.id);
  }
});

async function completePreview(page: Page) {
  await page.clock.install({ time: new Date(2026, 11, 3, 12) });
  await page.goto("/showcase");
  await expect(page.locator("html")).toHaveClass(/\bui-scrollbar-target\b/);
  await page.getByRole("link", { name: "提交作品" }).click();
  await expect(page).toHaveURL(/\/showcase\/submit$/);
  await expect(page.locator(".vibe-backdrop")).toBeVisible();
  await expect(page.getByRole("tab", { name: "创意大厅", selected: true })).toBeVisible();
  const form = page.getByRole("form", { name: "作品信息" });
  const preview = page.getByRole("complementary", { name: "展示预览" });
  await expect(preview).toBeVisible();
  await expect(page.getByRole("button", { name: "通过并发布" })).toHaveCount(0);
  await expect(page.locator("#xca-command-input")).toHaveCount(0);
  await form.getByRole("textbox", { name: "作品名称" }).fill("Review project");
  await form.getByRole("textbox", { name: "作者" }).fill("Reviewer");
  await form.getByRole("combobox", { name: "主分类" }).click();
  await page.getByRole("option", { name: "创意实验" }).click();
  const tagInput = form.getByRole("textbox", { name: "自定义标签" });
  const previewTags = preview.getByRole("list", { name: "自定义标签" });
  await tagInput.fill("粒子回放， Grid, grid, 临时标签");
  await expect(previewTags).toHaveCount(0);
  await tagInput.press("Enter");
  await expect(tagInput).toHaveValue("");
  await expect(tagInput).toBeFocused();
  await expect(previewTags.getByText("Grid", { exact: true })).toHaveCount(1);
  await expect(previewTags.getByText("临时标签")).toBeVisible();
  await form.getByRole("button", { name: "移除标签 临时标签" }).click();
  await expect(tagInput).toBeFocused();
  await expect(previewTags.getByText("临时标签")).toHaveCount(0);
  await form.getByRole("textbox", { name: "作品简介" }).fill("Submission example.");
  await form.locator('input[type="file"]').setInputFiles("tests/e2e/support/project-thumbnail.png");
  await expect(preview.getByRole("img", { name: "项目缩略图" })).toBeVisible();
  await expect(preview.getByText("创意实验")).toBeVisible();
  await expect(previewTags.getByText("粒子回放")).toBeVisible();

  await form.getByRole("combobox", { name: "预览途径" }).click();
  await page.getByRole("option", { name: "作者站点" }).click();
  const url = form.getByRole("textbox", { name: "预览链接" });
  await url.fill("invalid URL");
  await form.getByRole("button", { name: "提交作品" }).click();
  await expect(url).toBeFocused();
  await expect(form.getByRole("alert")).toHaveText("请输入有效的 HTTP 或 HTTPS 预览链接。");
  await url.fill("https://review.example");

  const releaseDate = form.getByRole("button", { name: "发布日期" });
  await form.getByRole("button", { name: "提交作品" }).click();
  await expect(releaseDate).toBeFocused();
  await expect(form.getByRole("alert")).toHaveText("请选择发布日期");
  await releaseDate.press("Enter");
  const calendar = page.getByRole("dialog", { name: "2026年12月" });
  await expect(calendar).toBeVisible();
  await calendar.getByRole("button", { name: "今天" }).click();
  await expect(releaseDate).toHaveText("2026年12月3日");
  await releaseDate.click();
  await calendar.getByRole("button", { name: "清除日期" }).click();
  await expect(releaseDate).toHaveText("请选择发布日期");
  await releaseDate.press("Enter");
  await calendar.getByRole("button", { name: /2026年12月3日/ }).click();
  await expect(calendar).toBeHidden();
  await expect(form.getByRole("alert")).toHaveCount(0);
  await form.getByRole("textbox", { name: "当前版本" }).fill("v1.0");
  await form.getByRole("textbox", { name: "更新日志" }).fill("Initial review.");
  await tagInput.fill("WebGL");
  return form.getByRole("button", { name: "提交作品" });
}

test("@live-passkey a reviewed submission retains its category, tags and image after reload", async ({
  page,
  request,
  browser,
}) => {
  const author = galleryMember();
  const reviewer = galleryMember("content_admin");
  const context = await browser.newContext({ baseURL: origin });
  try {
    await openSecurity(page);
    await otpLogin(page, request, author);
    const writes: string[] = [];
    page.on("request", (r) => {
      if (r.method() !== "GET" && /\/(gallery|media)\//.test(r.url())) writes.push(r.method());
    });
    const submit = await completePreview(page);
    expect(writes).toEqual([]);
    await submit.click();
    await expect(page.getByText("作品已提交，等待审核。")).toBeVisible();
    expect(writes).toEqual(["PUT", "POST"]);
    const queue = await context.newPage();
    await openSecurity(queue);
    await otpLogin(queue, request, reviewer);
    await openReview(queue, "Review project");
    await queue.getByRole("button", { name: "通过并发布" }).click();
    await expect(queue.getByRole("button", { name: "通过并发布" })).toHaveCount(0);
    await page.goto("/showcase");
    await page.reload();
    const results = page.getByRole("region", { name: "作品浏览" }).getByRole("article");
    await expect(results.getByRole("heading", { name: "Review project" })).toBeVisible();
    await page.getByRole("searchbox").fill("粒子回放");
    await expect(results).toHaveCount(1);
    await expect(results.first()).toContainText("Review project");
    await expect(results.first()).toContainText("创意实验");
    await expect(results.first().getByRole("button", { name: "WebGL", exact: true })).toBeVisible();
    await expect(results.first().getByRole("button", { name: "临时标签" })).toHaveCount(0);
    await expect(results.first().locator("img")).toHaveAttribute(
      "src",
      /^\/api\/v1\/media\/images\//,
    );
    await expect(results.first().locator("img")).toHaveJSProperty("naturalWidth", 16);

    const category = page.getByRole("combobox", { name: "作品分类" });
    await category.click();
    await expect(page.getByRole("option", { name: "粒子回放" })).toHaveCount(0);
    await page.getByRole("option", { name: "创意实验" }).click();
    await expect(results).toHaveCount(1);
    const cover = results.first().getByRole("button", { name: "查看 Review project 的作品详情" });
    await cover.locator("img").click();
    const dialog = page.getByRole("dialog", { name: "Review project" });
    await expect(dialog.getByRole("img")).toHaveJSProperty("naturalWidth", 16);
    await expect(dialog.locator("time")).toHaveAttribute("datetime", "2026-12-03");
    await expect(dialog.getByText("Initial review.")).toBeVisible();
    await expect(dialog.getByRole("link", { name: "review.example" })).toHaveAttribute(
      "href",
      "https://review.example/",
    );
  } finally {
    await context.close();
    cleanup("Review project", reviewer.id, author.id);
  }
});
