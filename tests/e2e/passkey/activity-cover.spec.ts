import { randomUUID } from "node:crypto";
import { type APIRequestContext, expect, type Page, type Request, test } from "@playwright/test";
import { startAdmin } from "./admin-session";
import { account, openSecurity, origin, otpLogin } from "./support";

test.use({ reducedMotion: "reduce", trace: "off", video: "off" });

async function chooseCover(page: Page) {
  const dialog = page.getByRole("dialog");
  await dialog
    .locator('input[type="file"]')
    .setInputFiles("tests/e2e/support/project-thumbnail.png");
  await expect(dialog.locator('img[src^="blob:"]')).toHaveJSProperty("naturalWidth", 16);
}

function coverPath(save: Request, actor: string) {
  expect(save.headers()["x-xca-expected-user"]).toBe(actor);
  const input = save.postDataJSON();
  expect(input.cover_url).toBeNull();
  expect(input.cover_change).toEqual({
    action: "set",
    image_id: expect.stringMatching(/^[\da-f-]{36}$/),
  });
  return `/api/v1/media/images/${input.cover_change.image_id}`;
}

async function saveEdit(page: Page, id: string) {
  const save = page.waitForRequest(
    (req) => req.method() === "PUT" && req.url().endsWith(`/admin/activities/${id}`),
  );
  await page.getByTestId("admin-act-save").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  return save;
}

async function addSpeaker(page: Page, id: string) {
  await page.getByRole("radio", { name: "议程与资料" }).click();
  await page.getByTestId("editor-speaker-add").click();
  await page.locator("#act-speaker-name-0").fill("张晓明");
  const update = page.waitForRequest(
    (req) => req.method() === "PUT" && req.url().endsWith(`/${id}`),
  );
  await page.getByTestId("admin-content-save").click();
  await expect(page.getByText("议程与资料已保存。")).toBeVisible();
  const body = (await update).postDataJSON();
  expect(body.speakers).toEqual([{ name: "张晓明", role: "", bio: "" }]);
  expect(body).not.toHaveProperty("cover_change");
  expect(body.cover_url).toBeNull();
}

async function observePublication(page: Page, title: string, src: string) {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/activities");
  const item = page.getByTestId("activity-list-row").filter({ hasText: title });
  const cover = item.getByRole("img", { name: `《${title}》活动封面` });
  await cover.scrollIntoViewIfNeeded();
  await expect(cover).toHaveAttribute("src", src);
  await expect(cover).toHaveJSProperty("naturalWidth", 16);
  await expect(cover).toHaveCSS("aspect-ratio", "16 / 9");
  await item.getByRole("link", { name: title }).click();
  const detail = page.getByTestId("activity-detail");
  await expect(detail.locator(`img[src="${src}"]`)).toHaveJSProperty("naturalWidth", 16);
  await expect(detail.getByText("晓明", { exact: true })).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(1);
}

async function replaceAndRemove(
  page: Page,
  guest: APIRequestContext,
  id: string,
  actor: string,
  src: string,
  uploads: Request[],
) {
  const edit = page.getByRole("button", { name: "编辑活动" });
  await edit.click();
  await page.locator("#act-vis").click();
  await page.getByRole("option", { name: "登录可见", exact: true }).click();
  const narrowed = await saveEdit(page, id);
  expect(narrowed.postDataJSON()).not.toHaveProperty("cover_change");
  expect((await guest.get(src)).status()).toBe(404);
  expect((await page.request.get(src)).status()).toBe(200);
  await edit.click();
  await chooseCover(page);
  await page.locator("#act-desc").fill("本地修改");
  const path = `/api/v1/admin/activities/${id}`;
  const latest = await (await page.request.get(path)).json();
  const concurrent = await page.request.put(path, {
    headers: { Origin: origin, "X-XCA-Expected-User": actor },
    data: { ...narrowed.postDataJSON(), version: latest.version, summary: "其他编辑者的修改" },
  });
  expect(concurrent.ok()).toBe(true);
  const conflict = page.waitForRequest((req) => req.method() === "PUT" && req.url().endsWith(path));
  await page.getByTestId("admin-act-save").click();
  await page.getByRole("button", { name: "载入最新版本" }).click();
  await expect(page.locator("#act-summary")).toHaveValue("其他编辑者的修改");
  await expect(page.locator("#act-desc")).toHaveValue("本地修改");
  expect((await page.request.get(src)).status()).toBe(200);
  const replacement = coverPath(await saveEdit(page, id), actor);
  expect(uploads).toHaveLength(2);
  expect(uploads[1].url()).toContain(`/media/uploads/activity-cover/${id}/`);
  expect(replacement).toBe(coverPath(await conflict, actor));
  expect(replacement).not.toBe(src);
  expect((await page.request.get(src)).status()).toBe(404);
  const detail = page.getByTestId("admin-activity-detail");
  await expect(detail.locator(`img[src="${replacement}"]`)).toHaveJSProperty("naturalWidth", 16);
  await edit.click();
  await page.getByRole("button", { name: "移除封面" }).click();
  const remove = await saveEdit(page, id);
  expect(remove.headers()["x-xca-expected-user"]).toBe(actor);
  expect(remove.postDataJSON().cover_change).toEqual({ action: "remove" });
  expect((await page.request.get(replacement)).status()).toBe(404);
  await expect(detail.locator('img[src^="/api/v1/media/images/"]')).toHaveCount(0);
  expect(uploads).toHaveLength(2);
}

test("@live-passkey changing accounts after upload clears the draft before activity creation", async ({
  page,
  context,
  browser,
  request,
}) => {
  const { finish } = await startAdmin(page, context, request, "activity_admin");
  const other = await browser.newContext({ baseURL: origin });
  const writes: string[] = [];
  try {
    const peer = await other.newPage();
    await openSecurity(peer);
    await otpLogin(peer, request, account("primary"), true);
    const previous = await context.cookies(origin);
    await page.goto("/admin/activities");
    const create = page.getByTestId("admin-act-create");
    const title = page.getByTestId("admin-act-title");
    await create.click();
    await title.fill("Private workshop");
    await page.getByTestId("admin-act-slug").fill(`private-${randomUUID()}`);
    await chooseCover(page);
    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().endsWith("/admin/activities"))
        writes.push(req.url());
    });
    await page.route(
      "**/api/v1/media/uploads/activity-cover/*",
      async (route) => {
        const response = await route.fetch();
        await context.addCookies(await other.cookies(origin));
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    const upload = page.waitForResponse("**/api/v1/media/uploads/activity-cover/*");
    await page.getByTestId("admin-act-save").click();
    expect((await upload).status()).toBe(201);
    await expect(title).toHaveCount(0);
    await context.addCookies(previous);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await create.click();
    await expect(title).toHaveValue("");
    await expect(page.getByRole("dialog").locator('input[type="file"]')).toHaveCount(1);
    await expect(page.getByRole("dialog").locator('img[src^="blob:"]')).toHaveCount(0);
    expect(writes).toEqual([]);
  } finally {
    await other.close();
    finish();
  }
});

test("@live-passkey activity cover survives a lost response and follows publication, visibility and removal", async ({
  page,
  context,
  request,
}) => {
  const { actor, finish } = await startAdmin(page, context, request, "activity_admin");
  const slug = `cover-${randomUUID()}`;
  const title = `Workshop ${slug}`;
  const uploads: Request[] = [];
  const saves: Request[] = [];
  const lookups: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "PUT" && req.url().includes("/media/uploads/")) uploads.push(req);
    if (req.method() === "POST" && req.url().endsWith("/admin/activities")) saves.push(req);
    if (req.method() === "GET" && req.url().includes("/media/uploads/")) lookups.push(req.url());
  });
  try {
    await context.addCookies([{ name: "xca-locale", value: "zh-CN", url: origin }]);
    await page.goto("/admin/activities");
    await page.getByTestId("admin-act-create").click();
    await page.getByTestId("admin-act-title").fill(title);
    await page.getByTestId("admin-act-slug").fill(slug);
    await chooseCover(page);
    expect(uploads).toEqual([]);
    await page.route(
      "**/api/v1/admin/activities",
      async (route) => {
        await route.fetch();
        await route.abort("failed");
      },
      { times: 1 },
    );
    await page.getByTestId("admin-act-save").click();
    const detail = page.getByTestId("admin-activity-detail");
    await expect(detail).toContainText(title);
    expect(saves).toHaveLength(1);
    expect(uploads).toHaveLength(1);
    expect(uploads[0].url()).toMatch(/\/media\/uploads\/activity-cover\/[\da-f-]{36}$/);
    expect(uploads[0].headers()["x-xca-expected-user"]).toBe(actor);
    expect(lookups).toContain(
      `${origin}/api/v1/media/uploads/${uploads[0].url().split("/").at(-1)}`,
    );
    const src = coverPath(saves[0], actor);
    const image = detail.locator(`img[src="${src}"]`);
    await expect(image).toHaveJSProperty("naturalWidth", 16);
    expect((await request.get(src)).status()).toBe(404);
    const list = await (await page.request.get("/api/v1/admin/activities")).json();
    const id = list.activities.find((item: { slug: string }) => item.slug === slug).id;
    await addSpeaker(page, id);
    expect(uploads).toHaveLength(1);
    await expect(image).toBeVisible();
    await page.getByTestId("admin-act-publish").click();
    await expect(detail).toContainText("已发布");
    const published = await request.get(src);
    expect(published.status()).toBe(200);
    expect(published.headers()["content-type"]).toBe("image/webp");
    const publicPage = await context.newPage();
    await observePublication(publicPage, title, src);
    await publicPage.close();
    await replaceAndRemove(page, request, id, actor, src, uploads);
  } finally {
    finish();
  }
});
