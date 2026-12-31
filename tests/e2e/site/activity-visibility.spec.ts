import { expect, type Page, test } from "@playwright/test";
import { installAccountFixture, returnFocus } from "../support/account-center";

const workshop = {
  id: "fcaa5388-329b-41eb-896f-e74a8e264781",
  slug: "campus-workshop",
  title: "开源工作坊",
  starts_at: "2030-06-01T01:00:00Z",
  ends_at: "2030-06-01T03:00:00Z",
  categories: ["workshop"],
  format: "offline",
  status: "published",
  visibility: "public",
  eligibility: "active_member",
  registered_count: 0,
  capacity: null,
};
const internal = {
  ...workshop,
  id: "9dc801a1-43a1-4905-b8f2-e9df83a03f21",
  slug: "members-meetup",
  title: "成员交流会",
  visibility: "member",
};
const listRoute = "**/api/v1/activities?*";
const detailRoute = `**/api/v1/activities/${workshop.slug}`;

async function installActivities(page: Page) {
  const session = await installAccountFixture(page.context());
  const membership = session.account?.membership;
  if (!membership) throw new Error("Expected an active membership");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/v1/activity-categories", (route) =>
    route.fulfill({
      json: { categories: [{ code: "workshop", name_zh: "工作坊", name_en: "Workshop" }] },
    }),
  );
  await page.route(listRoute, (route) =>
    route.fulfill({
      json: { activities: membership.status === "active" ? [workshop, internal] : [workshop] },
    }),
  );
  const detail = () => {
    const active = membership.status === "active";
    const name = active ? "欧阳小雨" : "欧阳**";
    return {
      ...workshop,
      eligible_for_register: active,
      speakers: [
        { name, role: "", bio: "" },
        { name: active ? "Ada Lovelace" : "**", role: "", bio: "" },
      ],
      agenda: [{ time: "09:00", title: "开场", speaker: name, description: "" }],
      checkpoints: [],
      my_checkpoints: [],
      resources: [],
    };
  };
  await page.route(detailRoute, (route) => route.fulfill({ json: detail() }));
  return { session, membership, detail };
}

test("same-account suspension and restoration update speaker cards and the selected agenda", async ({
  page,
}) => {
  const { membership, session } = await installActivities(page);
  await page.goto(`/activities/${workshop.slug}`);
  const detail = page.getByTestId("activity-detail");
  await expect(detail.getByText("小雨", { exact: true })).toBeVisible();
  await expect(detail.getByText("AL", { exact: true })).toBeVisible();
  membership.status = "suspended";
  await returnFocus(page);
  await expect(detail.getByText("欧阳**", { exact: true })).toBeVisible();
  await expect(detail.getByText("欧阳", { exact: true })).toBeVisible();
  await expect(detail.getByRole("img", { name: "**", exact: true }).locator("svg")).toBeVisible();
  await expect(detail).not.toContainText("小雨");
  await page.getByRole("radio", { name: "活动议程" }).click();
  const agenda = detail.locator(".activity-agenda-row");
  await expect(agenda).toContainText("欧阳**");
  membership.status = "active";
  await returnFocus(page);
  await expect(agenda).toContainText("欧阳小雨");

  await page.route(detailRoute, (route) => route.fulfill({ status: 204 }), { times: 1 });
  await returnFocus(page);
  await expect(detail).toContainText("服务暂不可用");
  await expect(detail).not.toContainText("小雨");
  membership.status = "left";
  session.sessionDown = true;
  await returnFocus(page);
  await expect(agenda).toContainText("欧阳**");
});

test("the quick view keeps its outer shadow and scrolls only an overflowing agenda", async ({
  page,
}) => {
  await installActivities(page);
  await page.goto("/activities");
  await page.getByRole("button", { name: `展开快览 · ${workshop.title}` }).click();
  const preview = page.getByTestId("activity-preview");
  const viewport = page.getByRole("region", { name: workshop.title });
  const speaker = viewport.getByText("欧阳小雨");
  await expect(speaker).toBeVisible();
  await expect(preview).toHaveCSS("overflow", "visible");
  expect(await preview.evaluate((el) => getComputedStyle(el, "::after").boxShadow)).not.toBe(
    "none",
  );
  await expect(viewport).toHaveCSS("scrollbar-width", "none");
  expect(
    await viewport.evaluate((el) => [
      el.scrollWidth - el.clientWidth,
      el.scrollHeight - el.clientHeight,
    ]),
  ).toEqual([0, 0]);

  await page.setViewportSize({ width: 1024, height: 320 });
  await viewport.scrollIntoViewIfNeeded();
  await expect(speaker).not.toBeInViewport();
  await viewport.press("End");
  await expect.poll(() => viewport.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await expect(speaker).toBeInViewport({ ratio: 1 });
  expect(await viewport.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);

  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.getByTestId("activity-list-row").getByTestId("activity-preview")).toContainText(
    "欧阳小雨",
  );
  await expect(viewport).toHaveCSS("overflow", "visible");
});

test("foreground polling updates the member-only list and an open public quick view", async ({
  page,
}) => {
  await page.clock.install({ time: new Date("2028-06-01T00:00:00Z") });
  const { membership } = await installActivities(page);
  await page.goto("/activities");
  const center = page.getByTestId("activity-center");
  const preview = page.getByTestId("activity-preview");
  const membersOnly = center.getByRole("link", { name: internal.title });
  await expect(membersOnly).toBeVisible();
  await page.getByRole("button", { name: `展开快览 · ${workshop.title}` }).click();
  await expect(preview).toContainText("欧阳小雨");
  membership.status = "suspended";
  await page.clock.fastForward(31_000);
  await expect(membersOnly).toHaveCount(0);
  await expect(preview).toContainText("欧阳**");
  await expect(preview).not.toContainText("小雨");
  membership.status = "active";
  await returnFocus(page);
  await expect(membersOnly).toBeVisible();
  await expect(preview).toContainText("欧阳小雨");

  await page.route(detailRoute, (route) => route.fulfill({ status: 503 }), { times: 1 });
  await returnFocus(page);
  await expect(preview).toContainText("服务暂不可用");
  await expect(preview).not.toContainText("小雨");
  await preview.getByRole("button", { name: "重试" }).click();
  await expect(preview).toContainText("欧阳小雨");
  await page.route(listRoute, (route) => route.fulfill({ json: {} }), { times: 1 });
  await returnFocus(page);
  await expect(center).toContainText("活动服务暂不可用");
  await expect(preview).toHaveCount(0);
  await expect(membersOnly).toHaveCount(0);
});

test("a same-account foreground check supersedes a delayed member response", async ({ page }) => {
  await page.clock.install();
  const { membership, detail } = await installActivities(page);
  await page.goto(`/activities/${workshop.slug}`);
  const view = page.getByTestId("activity-detail");
  await expect(view).toContainText("欧阳小雨");
  const previous = detail();
  const release = Promise.withResolvers<void>();
  const started = page.waitForRequest(detailRoute);
  await page.route(
    detailRoute,
    async (route) => {
      await release.promise;
      await route.fulfill({ json: previous });
    },
    { times: 1 },
  );
  try {
    await page.clock.fastForward(31_000);
    const request = await started;
    const cancelled = page.waitForEvent("requestfailed", (item) => item === request);
    membership.status = "left";
    await returnFocus(page);
    await cancelled;
    await expect(view).toContainText("欧阳**");
    await expect(view).not.toContainText("小雨");
  } finally {
    release.resolve();
  }
});
