import { expect, type Locator, type Page, test } from "@playwright/test";
import { galleryForm, member } from "../support/account-center";
import { acknowledgePreview } from "../support/entry";
import { roleSnapshot } from "../support/role-snapshot";

test.beforeEach(acknowledgePreview);
test.use({ reducedMotion: "reduce" });

const published = {
  id: crypto.randomUUID(),
  name: "Original",
  author: "Member",
  category: "web",
  description: "Published description",
  tags: ["demo"],
  preview: { source: "author", url: "https://example.org/" },
  thumbnail: "/vibe-thumbnails/pixel-prompt.svg",
  releaseDate: "2026-01-01",
  version: "1",
  status: "approved",
  submittedAt: "2026-01-01T00:00:00Z",
};

for (const replace of [false, true]) {
  test(`revision ${replace ? "replaces" : "keeps"} the cover without submitting a legacy path`, async ({
    page,
  }) => {
    await galleryForm(page);
    const imageId = crypto.randomUUID();
    const revision = { ...published, id: crypto.randomUUID(), revisionOf: published.id };
    let submitted = false;
    let uploads = 0;
    await page.route("**/api/v1/gallery/mine", (route) =>
      route.fulfill({
        json: {
          member: true,
          canReview: false,
          projects: [
            published,
            { ...revision, version: "2", status: submitted ? "pending" : "rejected" },
          ],
        },
      }),
    );
    await page.route("**/api/v1/media/uploads/gallery-thumbnail/*", (route) => {
      uploads++;
      return route.fulfill({ json: { image_id: imageId, state: "ready" } });
    });
    await page.route("**/api/v1/gallery/projects", (route) => {
      submitted = true;
      return route.fulfill({ json: { id: revision.id } });
    });
    await page.goto("/account?section=submissions");
    const edit = page.getByRole("link", { name: "编辑作品" });
    await edit.click();
    const form = page.getByRole("form", { name: "作品信息" });
    const title = form.getByRole("textbox", { name: "作品名称" });
    const file = form.locator('input[type="file"]');
    const preview = page.getByRole("complementary", { name: "展示预览" }).getByRole("img");
    await expect(title).toHaveValue(published.name);
    const author = form.getByRole("textbox", { name: "作者" });
    await expect(author).toHaveValue(published.author);
    await expect(preview).toHaveAttribute("src", published.thumbnail);
    await file.setInputFiles("tests/e2e/support/project-thumbnail.png");
    await expect(preview).toHaveAttribute("src", /^blob:/);
    await form.getByRole("link", { name: "取消编辑" }).click();
    await expect(edit).toBeVisible();
    await expect(form).toHaveCount(0);
    await page.getByRole("link", { name: "编辑对应原作" }).click();
    await expect(author).toHaveValue(published.author);
    await expect(preview).toHaveAttribute("src", published.thumbnail);
    await expect(form.getByRole("textbox", { name: "当前版本" })).toHaveValue("1");
    await form.getByRole("textbox", { name: "当前版本" }).fill("2");
    if (replace) {
      await file.setInputFiles("tests/e2e/support/project-thumbnail.png");
      await expect(preview).toHaveAttribute("src", /^blob:/);
    }
    const request = page.waitForRequest("**/api/v1/gallery/projects");
    await form.getByRole("button", { name: "提交修改" }).click();
    const body = (await request).postDataJSON();
    expect(body.revisionOf).toBe(published.id);
    expect(body.project).toMatchObject({
      author: published.author,
      version: "2",
      tags: ["demo"],
      preview: published.preview,
    });
    expect(body.project).not.toHaveProperty("thumbnail");
    expect(body.thumbnailImageId).toBe(replace ? imageId : undefined);
    expect(uploads).toBe(replace ? 1 : 0);
    await page.getByRole("link", { name: "查看我的投稿" }).click();
    await expect(page.getByText("修改稿待审核", { exact: true })).toBeVisible();
    await expect(edit).toHaveCount(0);
  });
}

test("a legacy credit stays private until the author chooses a handle for the revision", async ({
  page,
}) => {
  await galleryForm(page);
  const legacy = { ...published, author: "张明远" };
  await page.route("**/api/v1/gallery/mine", (route) =>
    route.fulfill({ json: { member: true, canReview: false, projects: [legacy] } }),
  );
  const writes: unknown[] = [];
  await page.route("**/api/v1/gallery/projects", (route) => {
    writes.push(route.request().postDataJSON());
    return route.fulfill({ json: { id: crypto.randomUUID() } });
  });
  await page.goto("/account?section=submissions");
  await page.getByRole("link", { name: "编辑作品" }).click();
  const form = page.getByRole("form", { name: "作品信息" });
  const author = form.getByRole("textbox", { name: "作者" });
  const preview = page.getByRole("complementary", { name: "展示预览" });
  const submit = form.getByRole("button", { name: "提交修改" });
  await expect(author).toHaveValue(legacy.author);
  await expect(preview).toContainText(legacy.name);
  await expect(preview).not.toContainText(legacy.author);
  await expect(preview).not.toContainText(member.profile.login_name);
  await submit.click();
  await expect(author).toBeFocused();
  await expect(form.getByRole("alert")).toContainText("英文字母或数字开头");
  expect(writes).toEqual([]);
  await author.fill("Studio_9-Works");
  await expect(preview).toContainText("@Studio_9-Works");
  await expect(form.getByRole("alert")).toHaveCount(0);
  await submit.click();
  await expect(page.getByText("作品已提交，等待审核。")).toBeVisible();
  expect(writes).toMatchObject([{ revisionOf: legacy.id, project: { author: "Studio_9-Works" } }]);
});

async function galleryReviewer(page: Page) {
  await galleryForm(page);
  await page.route("**/api/v1/account/permissions", (route) =>
    route.fulfill({ json: roleSnapshot("content_admin") }),
  );
}

test("compare revisions and withdraw the publication, not its alias", async ({ page }) => {
  await galleryReviewer(page);
  const current = { ...published, id: crypto.randomUUID(), revisionOf: published.id, version: "2" };
  const pending = {
    ...current,
    id: crypto.randomUUID(),
    name: "Proposed",
    description: "Revised description",
    preview: { source: "author", url: "https://example.org/next" },
    status: "pending",
    revisionOf: current.id,
    previous: current,
  };
  const projects = [current, { ...published, status: "withdrawn", reason: "superseded" }];
  await page.route("**/api/v1/gallery/mine", (route) =>
    route.fulfill({ json: { member: true, canReview: true, projects } }),
  );
  const reads: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (request.method() === "GET" && url.pathname.startsWith("/api/v1/gallery/"))
      reads.push(url.pathname.split("/").at(-1) ?? "");
  });
  let withdrawn = false;
  await page.route("**/api/v1/gallery/projects", (route) =>
    route.fulfill({
      json: withdrawn ? [] : [{ ...current, id: published.id, publicationId: current.id }],
    }),
  );
  await page.route("**/api/v1/gallery/reviews", (route) => {
    expect(route.request().headers()["x-xca-expected-user"]).toBe(member.account.id);
    if (route.request().method() === "GET") return route.fulfill({ json: [pending] });
    withdrawn = true;
    return route.fulfill({ status: 204 });
  });
  await page.goto("/showcase/submit#reviews");
  await expect(page.getByRole("form", { name: "作品信息" })).toBeVisible();
  await expect(page.getByText("作品审核")).toHaveCount(0);
  await expect(page.getByRole("tab", { name: /投稿记录/ })).toHaveCount(0);
  await expect(page.getByText("已替换")).toHaveCount(0);
  expect(reads).toEqual(["mine"]);
  await page.goto("/account?section=submissions");
  await expect(page.getByText("已替换")).toBeVisible();
  await expect(page.getByText("superseded")).toHaveCount(0);
  await expect(page.getByRole("form", { name: "作品信息" })).toHaveCount(0);
  expect(reads).toEqual(["mine", "mine"]);
  await page.goto("/admin/gallery-reviews");
  const queue = page.getByRole("table", { name: "作品列表" });
  await expect(queue.getByRole("row").filter({ hasText: "Proposed" })).toContainText("修改稿");
  await queue.getByRole("link", { name: "审核 Proposed" }).click();
  const detail = page.getByRole("article", { name: "Proposed" });
  await expect(detail).toBeVisible();
  expect(new URL(page.url()).searchParams.get("id")).toBe(pending.id);
  await expect(queue).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const changes = detail.getByRole("region", { name: "修改对比" });
  await expect(changes.getByRole("heading")).toHaveText(["原版本", "待审核版"]);
  const names = changes.locator('dt:text-is("作品名称") ~ dd');
  await expect(names).toHaveText([current.name, pending.name]);
  for (const text of [pending.name, pending.description, pending.releaseDate])
    await expect(detail.getByText(text, { exact: true })).toHaveCount(1);
  await expect(detail.getByRole("img")).toHaveCount(1);
  const preview = changes.getByRole("link", { name: pending.preview.url });
  await expect(preview).toHaveAttribute("href", pending.preview.url);
  const [left, right] = await names.evaluateAll((cells) =>
    cells.map((cell) => cell.getBoundingClientRect().toJSON()),
  );
  expect(left.top).toBe(right.top);
  expect(left.right).toBeLessThanOrEqual(right.left);
  await expect(detail.getByRole("button", { name: "通过并发布" })).toBeEnabled();
  await page.goBack();
  await expect(detail).toHaveCount(0);
  await expect(page.getByRole("tab", { name: /投稿记录/ })).toHaveCount(0);
  expect(reads).toEqual(["mine", "mine", "reviews"]);
  await page.getByRole("tab", { name: "已发布" }).click();
  await queue.getByRole("link", { name: "查看 Original" }).click();
  const publication = page.getByRole("article", { name: "Original" });
  await expect(publication).toBeVisible();
  const address = page.url();
  await page.reload();
  await publication.getByRole("button", { name: "下架", exact: true }).click();
  const confirm = publication.getByRole("button", { name: "确认下架" });
  await expect(confirm).toBeDisabled();
  await publication.getByRole("textbox", { name: "下架原因" }).fill(" Withdraw current version ");
  const request = page.waitForRequest(
    (req) => req.method() === "POST" && req.url().endsWith("/gallery/reviews"),
  );
  await confirm.click();
  expect((await request).postDataJSON()).toEqual({
    projectId: current.id,
    decision: "withdrawn",
    reason: "Withdraw current version",
  });
  await expect(page.getByText("暂无已发布的作品")).toBeVisible();
  await page.goto(address);
  await expect(page.getByText(/作品已不在当前列表中/)).toBeVisible();
  await expect(page.getByRole("button", { name: "下架", exact: true })).toHaveCount(0);
});

test("the review queue keeps the decision and cover tied to the selected project on narrow screens", async ({
  page,
}) => {
  await galleryReviewer(page);
  const first = { ...published, name: "Pixel Prompt", status: "pending" };
  const second = {
    ...first,
    id: crypto.randomUUID(),
    name: "Canvas",
    author: "Studio_9",
    version: "v2.0",
    thumbnail: "/vibe-thumbnails/unavailable.svg",
  };
  const writes: unknown[] = [];
  let items = [first, second];
  await page.route("**/unavailable.svg", (route) => route.fulfill({ status: 404 }));
  await page.route("**/api/v1/gallery/reviews", (route) => {
    const request = route.request();
    if (request.method() === "GET") return route.fulfill({ json: items });
    expect(request.headers()["x-xca-expected-user"]).toBe(member.account.id);
    const review = request.postDataJSON();
    writes.push(review);
    items = items.filter((item) => item.id !== review.projectId);
    return route.fulfill({ status: 204 });
  });
  await page.goto("/admin/gallery-reviews");
  const approve = page.getByRole("button", { name: "通过并发布" });
  const firstReview = page.getByRole("link", { name: `审核 ${first.name}` });
  await expect(firstReview).toBeVisible();
  await expect(approve).toHaveCount(0);
  await test.info().attach("review-desktop", {
    body: await page.screenshot({ animations: "disabled" }),
    contentType: "image/png",
  });
  await firstReview.click();
  await expect(approve).toBeEnabled();
  await page.goBack();
  await expect(firstReview).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  const search = page.getByRole("searchbox");
  await search.fill("studio_9");
  await expect(page.getByRole("link", { name: /Pixel Prompt/ })).toHaveCount(0);
  const row = page.getByRole("link", { name: /Canvas/ });
  await row.press("Enter");
  await expect(page.getByRole("article", { name: second.name })).toContainText("封面暂时无法显示");
  await expect(approve).toBeDisabled();
  await page.getByRole("link", { name: "返回作品列表" }).click();
  await expect(row).toBeFocused();
  await expect(search).toHaveValue("studio_9");
  await row.click();
  await page.getByRole("button", { name: "退回", exact: true }).click();
  const reason = page.getByRole("textbox", { name: "退回原因" });
  const confirm = page.getByRole("button", { name: "确认退回" });
  await expect(reason).toBeFocused();
  await reason.fill("  ");
  await expect(confirm).toBeDisabled();
  await reason.fill(" 请更换封面 ");
  await confirm.click();
  await expect(page.getByText(/作品已退回/)).toBeVisible();
  await page.getByRole("button", { name: "清空搜索" }).last().click();
  await page.getByRole("link", { name: /Pixel Prompt/ }).click();
  await expect(approve).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await test.info().attach("review-mobile", {
    body: await page.screenshot({ animations: "disabled" }),
    contentType: "image/png",
  });
  await approve.click();
  await expect(page.getByText("暂无待审核的作品")).toBeVisible();
  expect(writes).toEqual([
    { projectId: second.id, decision: "rejected", reason: "请更换封面" },
    { projectId: first.id, decision: "approved" },
  ]);
});

test("a former member can cancel, retry and withdraw a publication with a pending revision", async ({
  page,
}) => {
  await galleryForm(page);
  const current = { ...published, id: crypto.randomUUID(), revisionOf: published.id, version: "2" };
  const pending = { ...published, id: crypto.randomUUID(), revisionOf: current.id, version: "3" };
  let attempts = 0;
  await page.route("**/api/v1/gallery/mine", (route) => {
    const withdrawn = attempts === 2;
    return route.fulfill({
      json: {
        member: false,
        canReview: false,
        projects: [
          { ...published, status: "withdrawn", authorWithdrawn: true },
          withdrawn ? { ...current, status: "withdrawn", authorWithdrawn: true } : current,
          withdrawn
            ? { ...pending, status: "rejected", reason: "publication_withdrawn" }
            : { ...pending, status: "pending" },
        ],
      },
    });
  });
  await page.route("**/api/v1/gallery/reviews", (route) => {
    attempts++;
    return route.fulfill({ status: attempts === 1 ? 503 : 204 });
  });
  await page.goto("/account?section=submissions");
  const withdraw = page.getByRole("button", { name: "下架作品" });
  const dialog = page.getByRole("dialog", { name: "下架「Original」？" });
  await withdraw.click();
  await expect(dialog).toContainText("封面保留 30 天");
  await dialog.getByRole("button", { name: "保留展示" }).click();
  await expect(dialog).toBeHidden();
  expect(attempts).toBe(0);
  await withdraw.click();
  const request = page.waitForRequest("**/api/v1/gallery/reviews");
  const confirm = dialog.getByRole("button", { name: "确认下架" });
  await confirm.click();
  const post = await request;
  expect(post.method()).toBe("POST");
  expect(post.headers()["x-xca-expected-user"]).toBe(member.account.id);
  expect(post.postDataJSON()).toEqual({ projectId: current.id, decision: "author_withdrawn" });
  await expect(page.getByText(/未能确认下架结果/)).toBeVisible();
  await withdraw.click();
  await confirm.click();
  await expect(page.getByText("已自主下架")).toBeVisible();
  await expect(page.getByText("原作已下架，修改稿已自动退回。")).toBeVisible();
  await expect(withdraw).toHaveCount(0);
  await expect(page.getByRole("link", { name: "编辑并重新送审" })).toHaveCount(0);
});

test("only the latest author withdrawal can be resubmitted and never inherits its cover", async ({
  page,
}) => {
  await galleryForm(page);
  const past = { ...published, status: "withdrawn", authorWithdrawn: true };
  const current = { ...past, id: crypto.randomUUID(), revisionOf: past.id, version: "2" };
  const removed = { ...published, id: crypto.randomUUID(), status: "withdrawn", reason: "Removed" };
  const pending = {
    ...published,
    id: crypto.randomUUID(),
    revisionOf: current.id,
    status: "pending",
  };
  let submitted = false;
  await page.route("**/api/v1/gallery/mine", (route) =>
    route.fulfill({
      json: {
        member: true,
        canReview: false,
        projects: [past, current, removed, ...(submitted ? [pending] : [])],
      },
    }),
  );
  await page.route("**/api/v1/gallery/projects", (route) => {
    submitted = true;
    return route.fulfill({ json: { id: pending.id } });
  });
  await page.goto("/account?section=submissions");
  await expect(page.getByText("Removed", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "删除作品" })).toHaveCount(1);
  const edit = page.getByRole("link", { name: "编辑并重新送审" });
  await edit.click();
  const form = page.getByRole("form", { name: "作品信息" });
  await expect(form).toContainText("原封面不会保留");
  await expect(form.getByRole("textbox", { name: "当前版本" })).toHaveValue("2");
  const preview = page.getByRole("complementary", { name: "展示预览" });
  await expect(preview.getByRole("img")).toHaveCount(0);
  await form.getByRole("textbox", { name: "当前版本" }).fill("3");
  const request = page.waitForRequest("**/api/v1/gallery/projects");
  await form.getByRole("button", { name: "提交修改" }).click();
  const body = (await request).postDataJSON();
  expect(body.revisionOf).toBe(current.id);
  expect(body.project.version).toBe("3");
  expect(body.project).not.toHaveProperty("thumbnail");
  expect(body).not.toHaveProperty("thumbnailImageId");
  await page.getByRole("link", { name: "查看我的投稿" }).click();
  await expect(page.getByText("修改稿待审核", { exact: true })).toBeVisible();
  await expect(edit).toHaveCount(0);
  await expect(page.getByRole("button", { name: "删除作品" })).toHaveCount(0);
});

test("a former member can cancel a submission, move it to Trash and restore it privately", async ({
  page,
}) => {
  await galleryForm(page);
  const purgeAt = "2037-04-15T09:30:00Z";
  const pending = { ...published, status: "pending" };
  const returned = { ...pending, status: "rejected", reason: "author_cancelled" };
  const writes: unknown[] = [];
  await page.route("**/api/v1/gallery/mine", (route) => {
    const trashed = writes.length === 3;
    return route.fulfill({
      json: {
        member: false,
        canReview: false,
        projects: trashed ? [] : [writes.length ? returned : pending],
        trash: trashed ? [{ ...returned, purgeAt }] : [],
      },
    });
  });
  await page.route("**/api/v1/gallery/reviews", (route) => {
    const request = route.request();
    writes.push([request.headers()["x-xca-expected-user"], request.postDataJSON()]);
    return route.fulfill({ status: writes.length === 2 ? 409 : 204 });
  });
  await page.goto("/account?section=submissions");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  await expect(button("删除作品")).toHaveCount(0);
  await button("撤回投稿").click();
  await expect(dialog).toContainText("停止审核");
  await button("确认撤回").click();
  await expect(page.getByText("你已撤回这次投稿。")).toBeVisible();
  await expect(button("删除作品")).toBeVisible();
  await expect(button("永久删除")).toHaveCount(0);
  await button("删除作品").click();
  await expect(dialog).toContainText("30 天内可恢复");
  await expect(dialog).toContainText("已替换的历史版本");
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(writes).toHaveLength(1);
  await button("删除作品").click();
  await button("移入回收站").click();
  await expect(page.getByText(/未能确认操作结果/)).toBeVisible();
  await button("删除作品").click();
  await button("移入回收站").click();
  await expect(page.getByText("还没有投稿。")).toBeVisible();
  await page.getByRole("tab", { name: "回收站（1）" }).click();
  await expect(page.locator(`time[datetime="${purgeAt}"]`)).toContainText("2037");
  await expect(button("删除作品")).toHaveCount(0);
  await button("恢复作品").click();
  await expect(dialog).toContainText("非公开状态");
  await button("确认恢复").click();
  await expect(page.getByRole("tab", { name: "回收站（0）" })).toBeVisible();
  await expect(button("删除作品")).toBeVisible();
  await expect(page.getByRole("link", { name: "编辑后作为新投稿" })).toHaveCount(0);
  expect(writes).toEqual(
    ["cancel_submission", "trash", "trash", "restore"].map((decision) => [
      member.account.id,
      { projectId: pending.id, decision },
    ]),
  );
});

test("permanent deletion requires a fresh exact name for one project in Trash", async ({
  page,
}) => {
  await galleryForm(page);
  const item = {
    ...published,
    status: "rejected",
    name: "My  Demo",
    purgeAt: "2037-04-15T09:30:00Z",
  };
  const other = { ...item, id: crypto.randomUUID(), version: "2" };
  const writes: unknown[] = [];
  await page.route("**/api/v1/gallery/mine", (route) => {
    const trash = [item, other].slice(writes.length);
    return route.fulfill({ json: { member: false, canReview: false, projects: [], trash } });
  });
  await page.route("**/api/v1/gallery/reviews", (route) => {
    const request = route.request();
    writes.push([request.headers()["x-xca-expected-user"], request.postDataJSON()]);
    return route.fulfill({ status: writes.length === 1 ? 409 : 204 });
  });
  await page.goto("/account?section=submissions");
  const purge = page.getByRole("button", { name: "永久删除", exact: true });
  await expect(purge).toHaveCount(0);
  await page.getByRole("tab", { name: "回收站（2）" }).click();
  await expect(purge).toHaveCount(2);
  const dialog = page.getByRole("dialog");
  const input = dialog.getByRole("textbox", { name: /完整作品名称/ });
  const confirm = dialog.getByRole("button", { name: "确认永久删除" });
  await purge.first().click();
  await expect(dialog).toContainText("无法恢复");
  await expect(dialog).toContainText("已替换的历史版本");
  await expect(confirm).toBeDisabled();
  for (const wrong of ["My", "My Demo", "my  Demo", `${item.name} `]) {
    await input.fill(wrong);
    await expect(confirm).toBeDisabled();
  }
  await input.fill(item.name);
  await expect(confirm).toBeEnabled();
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(writes).toHaveLength(0);
  await purge.first().click();
  await expect(input).toHaveValue("");
  await input.fill(item.name);
  await confirm.click();
  await expect(page.getByText(/未能确认操作结果/)).toBeVisible();
  await expect(purge).toHaveCount(1);
  await purge.click();
  await expect(input).toHaveValue("");
  await expect(confirm).toBeDisabled();
  await input.fill(other.name);
  await confirm.click();
  await expect(page.getByText("作品已永久删除，无法恢复。")).toBeVisible();
  await expect(page.getByText("回收站为空。")).toBeVisible();
  expect(writes).toEqual(
    [item, other].map(({ id, name }) => [
      member.account.id,
      { projectId: id, decision: "purge", confirmationName: name },
    ]),
  );
});

test("returned submissions start fresh while replaced versions stay read-only across Trash", async ({
  page,
}) => {
  await galleryForm(page);
  const old = { ...published, replaced: true };
  const trashed = {
    ...published,
    id: crypto.randomUUID(),
    revisionOf: old.id,
    status: "withdrawn",
    authorWithdrawn: true,
    purgeAt: "2037-04-15T09:30:00Z",
  };
  const returned = { ...published, id: crypto.randomUUID(), status: "rejected", name: "Retry" };
  await page.route("**/api/v1/gallery/mine", (route) =>
    route.fulfill({
      json: { member: true, canReview: false, projects: [old, returned], trash: [trashed] },
    }),
  );
  await page.route("**/api/v1/gallery/projects", (route) =>
    route.fulfill({ json: { id: crypto.randomUUID() } }),
  );
  await page.goto("/account?section=submissions");
  const history = page.getByRole("article").filter({ hasText: "已替换" });
  await expect(history).toContainText(old.name);
  await expect(history.getByRole("button")).toHaveCount(0);
  await expect(history.getByRole("link")).toHaveCount(0);
  await page.getByRole("link", { name: "编辑后作为新投稿" }).click();
  const form = page.getByRole("form", { name: "作品信息" });
  await expect(form.getByRole("textbox", { name: "作品名称" })).toHaveValue("Retry");
  await expect(form).toContainText("原封面不会保留");
  const request = page.waitForRequest("**/api/v1/gallery/projects");
  await form.getByRole("button", { name: "提交作品" }).click();
  const body = (await request).postDataJSON();
  expect(body).not.toHaveProperty("revisionOf");
  expect(body).not.toHaveProperty("thumbnailImageId");
  expect(body.project).not.toHaveProperty("thumbnail");
  expect(body.project.tags).toEqual(returned.tags);
});

test("a broken replacement cannot silently submit an old cover or an empty selection", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await galleryForm(page);
  await page.goto("/showcase/submit");
  await expect(page.locator("html")).toHaveClass(/\bui-scrollbar-target\b/);
  const form = page.getByRole("form", { name: "作品信息" });
  const file = form.locator('input[type="file"]');
  const submit = form.getByRole("button", { name: "提交作品" });
  const preview = page.getByRole("complementary", { name: "展示预览" }).getByRole("img");
  const valid = "tests/e2e/support/project-thumbnail.png";
  await file.setInputFiles(valid);
  await expect(preview).toHaveJSProperty("naturalWidth", 16);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await form.locator(".cover-picker img").click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "复制图片", exact: true })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "复制图片链接" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  const clear = form.getByRole("button", { name: "清除选择" });
  await form.getByRole("button", { name: "更换作品封面" }).drop({ files: [valid, valid] });
  await expect(form.getByRole("alert")).toHaveText("一次只能选择一张图片。请重新选择或清除选择。");
  await expect(submit).toBeDisabled();
  await expect(preview).toHaveCount(0);
  await clear.click();
  await expect(form.getByRole("alert")).toHaveCount(0);
  await expect(submit).toBeEnabled();
  await file.setInputFiles(valid);
  await expect(preview).toHaveJSProperty("naturalWidth", 16);
  await file.setInputFiles({
    name: "broken.png",
    mimeType: "image/png",
    buffer: Buffer.from("not a PNG"),
  });
  await expect(clear).toBeVisible();
  await expect(submit).toBeDisabled();
  await clear.press("Enter");
  await expect(submit).toBeEnabled();
  await expect(preview).toHaveCount(0);
  await file.setInputFiles(valid);
  await expect(preview).toHaveJSProperty("naturalWidth", 16);
  await form.getByRole("button", { name: "移除封面" }).press("Enter");
  await expect(preview).toHaveCount(0);
  await expect(submit).toBeEnabled();
});

async function checkCatalogueRatios(page: Page, target: Locator) {
  for (const [width, ratio] of [
    [1440, 8 / 3],
    [390, 16 / 9],
  ]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() =>
        target.evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          return bounds.width / bounds.height;
        }),
      )
      .toBeCloseTo(ratio, 2);
  }
}

test("older static covers keep the catalogue crop but open uncropped in details", async ({
  page,
}) => {
  await page.route("**/api/v1/gallery/projects", (route) =>
    route.fulfill({
      json: [
        {
          id: crypto.randomUUID(),
          name: "Legacy",
          author: "Reviewer",
          category: "web",
          description: "Legacy project cover",
          tags: [],
          thumbnail: "/vibe-thumbnails/pixel-prompt.svg",
        },
      ],
    }),
  );
  const download = Promise.withResolvers<void>();
  await page.route("**/vibe-thumbnails/pixel-prompt.svg", async (route) => {
    await download.promise;
    await route.continue();
  });
  await page.goto("/showcase", { waitUntil: "domcontentloaded" });
  const open = page.getByRole("button", { name: "查看 Legacy 的作品详情" });
  const cover = open.locator("img");
  const placeholder = open.locator(".cover-skeleton");
  try {
    await open.scrollIntoViewIfNeeded();
    await expect(cover).toHaveAttribute("src", "/vibe-thumbnails/pixel-prompt.svg");
    await expect(placeholder).toBeVisible();
    await expect(cover).toBeHidden();
    await checkCatalogueRatios(page, placeholder);
    await open.press("Enter");
    await expect(
      page.getByRole("dialog", { name: "Legacy" }).locator(".cover-skeleton"),
    ).toBeVisible();
  } finally {
    download.resolve();
  }
  const dialog = page.getByRole("dialog", { name: "Legacy" });
  const detail = dialog.getByRole("img");
  await expect(detail).toHaveAccessibleName("“Legacy”的作品封面");
  await expect(detail).toHaveCSS("object-fit", "contain");
  await expect(dialog.locator(".cover-skeleton")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(placeholder).toHaveCount(0);
  await expect(cover).toBeVisible();
  await expect(cover).toHaveCSS("object-fit", "cover");
  await checkCatalogueRatios(page, cover);
});
