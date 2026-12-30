import { expect, test } from "@playwright/test";
import { accountNavigation, galleryForm, member, openAccount } from "../support/account-center";

const published = {
  id: "30a3d633-7b83-4140-925e-67cd43eaac67",
  name: "像素画板",
  author: "Studio_9",
  category: "creative",
  description: "用键盘绘制像素图案。",
  tags: ["Canvas"],
  thumbnail: "/vibe-thumbnails/pixel-prompt.svg",
  preview: { source: "author", url: "https://example.org/" },
  version: "v1.2",
  releaseDate: "2026-12-01",
  submittedAt: "2026-12-01T03:20:00Z",
  status: "approved",
};
const returned = {
  ...published,
  id: "67ff3fc9-90ac-4a90-820e-13e22d7f130b",
  name: "校园导航",
  thumbnail: "/vibe-thumbnails/pixel-pointer.svg",
  status: "rejected",
  reason: "预览链接需要登录，请提供可以直接访问的页面。",
};

test("personal submissions stay separate from the new form in the sidebar and mobile settings", async ({
  page,
}) => {
  await galleryForm(page);
  const pending = {
    ...published,
    id: "be51ee15-18b5-466b-a3ce-6f4332af6cf9",
    name: "CodeAnnotationsWithoutWhitespaceForNarrowScreens",
    status: "pending",
    thumbnail: undefined,
  };
  await page.route("**/api/v1/gallery/mine", (route) =>
    route.fulfill({
      json: { member: true, canReview: false, projects: [published, returned, pending] },
    }),
  );
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await openAccount(page);
    const link = accountNavigation(page).getByRole("link", { name: "我的投稿" });
    await link.click();
    await expect(page).toHaveURL(/\/account\?section=submissions$/);
    await expect(page.getByRole("heading", { name: "我的投稿", level: 1 })).toBeVisible();
    const panel = page.getByRole("tabpanel", { name: "投稿记录（3）" });
    await expect(panel.getByRole("article", { name: /像素画板/ })).toContainText("已发布");
    await expect(panel.getByRole("article", { name: /校园导航/ })).toContainText(returned.reason);
    await expect(panel.getByRole("article", { name: /CodeAnnotations/ })).toContainText("待审核");
    await expect(page.getByRole("form", { name: "作品信息" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "提交作品" })).toHaveCount(0);
    await expect(panel.getByRole("img").first()).toBeVisible();
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await test.info().attach(`submissions-${width}`, {
      body: await page.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });
    await page.getByRole("tab", { name: "回收站（0）" }).click();
    await expect(page.getByText("回收站为空。")).toBeVisible();
    await expect(page.getByText(published.name)).toHaveCount(0);
    if (width === 390) {
      await page.getByRole("button", { name: "返回个人中心" }).click();
      await expect(link).toBeVisible();
    }
  }
});

test("after a long mobile edit the receipt is visible and starting over clears the project", async ({
  page,
}) => {
  await galleryForm(page);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.route("**/api/v1/gallery/mine", (route) =>
    route.fulfill({ json: { member: true, canReview: false, projects: [returned] } }),
  );
  await page.route("**/api/v1/gallery/projects", (route) =>
    route.fulfill({ json: { id: crypto.randomUUID() } }),
  );
  await page.goto("/account?section=submissions");
  await page.getByRole("link", { name: "编辑后作为新投稿" }).click();
  await page.getByRole("button", { name: "提交作品" }).click();
  const link = page.getByRole("link", { name: "查看我的投稿" });
  await expect(link).toBeInViewport({ ratio: 1 });
  expect(
    await link.evaluate((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    }),
  ).toBe(true);
  await page.getByRole("button", { name: "开始新投稿" }).click();
  await expect(page).toHaveURL(/\/showcase\/submit$/);
  await expect(page.getByRole("textbox", { name: "作品名称" })).toHaveValue("");
  await expect(page.getByRole("textbox", { name: "作者" })).toHaveValue(member.profile.login_name);
});

test("a bookmarked edit cannot turn into a new submission when the original is no longer editable", async ({
  page,
}) => {
  await galleryForm(page);
  let replaced = false;
  await page.route("**/api/v1/gallery/mine", (route) =>
    route.fulfill({
      json: { member: true, canReview: false, projects: [{ ...published, replaced }] },
    }),
  );
  await page.goto("/account?section=submissions");
  await page.getByRole("link", { name: "编辑作品" }).click();
  const form = page.getByRole("form", { name: "作品信息" });
  const name = form.getByRole("textbox", { name: "作品名称" });
  await expect(name).toHaveValue(published.name);
  await page.reload();
  await expect(name).toHaveValue(published.name);
  replaced = true;
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("暂时无法编辑");
  await expect(form).toHaveCount(0);
  await page.getByRole("link", { name: "返回我的投稿" }).click();
  await expect(page.getByText("已替换")).toBeVisible();
  await expect(page.getByRole("link", { name: "编辑作品" })).toHaveCount(0);
  await page.goto("/showcase/submit");
  await expect(name).toHaveValue("");
  await expect(form.getByRole("textbox", { name: "作者" })).toHaveValue(member.profile.login_name);
  await expect(page.getByRole("complementary", { name: "展示预览" }).getByRole("img")).toHaveCount(
    0,
  );
  await expect(page.getByText(published.name)).toHaveCount(0);
  await expect(page.getByRole("tab", { name: /回收站/ })).toHaveCount(0);
});
