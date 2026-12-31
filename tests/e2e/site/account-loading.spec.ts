import { expect, test } from "@playwright/test";
import {
  center,
  directory,
  installAccountFixture,
  member,
  overview,
} from "../support/account-center";
import { expectSingleBackdrop } from "../support/paint";
import { roleSnapshot } from "../support/role-snapshot";

// Sample both layers in one DOM update, independent of the renderer's frame rate.
// 在同一批 DOM 更新中采样两层，避免依赖渲染帧率。
function sampleCrossfade(host: Element) {
  const frames: number[][] = [];
  const finished: Promise<boolean>[] = [];
  const observer = new MutationObserver(() => {
    if (host.getAttribute("aria-busy") !== "false") return;
    observer.disconnect();
    const layers = ["skeleton", "content"].map((key) =>
      host.querySelector(`:scope > .skeleton-reveal__${key}`),
    );
    const animations = layers.flatMap((layer) => layer?.getAnimations() ?? []);
    for (const fraction of [0.25, 0.75]) {
      for (const animation of animations) {
        animation.pause();
        animation.currentTime = Number(animation.effect?.getComputedTiming().duration) * fraction;
      }
      frames.push(layers.map((layer) => (layer ? Number(getComputedStyle(layer).opacity) : 0)));
    }
    // A slow timeline must outlive the nominal CSS duration without either layer being removed.
    // 放慢时间线，确保超过 CSS 标称时长后两层仍能播放完毕。
    for (const animation of animations) {
      animation.playbackRate = 0.1;
      animation.play();
      finished.push(
        animation.finished.then(
          () => true,
          () => false,
        ),
      );
    }
  });
  observer.observe(host, { attributes: true, attributeFilter: ["aria-busy"] });
  return { frames, finished };
}

test("the account skeleton holds the workspace in place and fades while the overview appears", async ({
  page,
  context,
}) => {
  const fixture = await installAccountFixture(context);
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const sent = Promise.withResolvers<void>();
  fixture.holdNextRead = { started: started.resolve, release: release.promise, sent: sent.resolve };
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/account");
  await started.promise;
  const region = center(page).locator(".workspace-main .account-reveal").first();
  const skeleton = region.locator(":scope > .skeleton-reveal__skeleton");
  const main = center(page).locator(".workspace-main");
  const before = await main.boundingBox();
  try {
    await expect(skeleton).toBeVisible();
    await expect(region).toHaveAttribute("aria-busy", "true");
    await expect(center(page)).not.toContainText(member.profile.real_name);
    await expect(center(page).locator(".workspace-sidebar")).toBeVisible();
    await expect(center(page).getByRole("link")).toHaveCount(0);
    await expect(skeleton.locator(".account-overview dd").first()).toBeVisible();
    await expect(skeleton.locator(".account-overview > section")).toHaveCount(3);
    const sample = await region.evaluateHandle(sampleCrossfade);
    release.resolve();
    await sent.promise;
    await expect(page.getByTestId("account-identity")).toContainText(member.profile.real_name);
    const [early, late] = await sample.evaluate(({ frames }) => frames);
    expect(early?.[0]).toBeGreaterThan(0.5);
    expect(early?.[1]).toBeGreaterThan(0);
    expect(early?.[1]).toBeLessThan(0.5);
    expect(late?.[0]).toBeGreaterThan(0);
    expect(late?.[0]).toBeLessThan(0.5);
    expect(late?.[1]).toBeGreaterThan(0.5);
    expect(await sample.evaluate(({ finished }) => Promise.all(finished))).toEqual([true, true]);
  } finally {
    release.resolve();
  }
  await expect(skeleton).toHaveCount(0);
  await expect(region).toHaveAttribute("aria-busy", "false");
  const after = await main.boundingBox();
  expect(after?.x).toBe(before?.x);
  expect(after?.width).toBe(before?.width);
});

test("a slow mobile profile read reserves wrapped hints and the avatar section", async ({
  page,
  context,
}) => {
  const fixture = await installAccountFixture(context);
  const release = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const sent = Promise.withResolvers<void>();
  fixture.holdNextRead = { started: started.resolve, release: release.promise, sent: sent.resolve };
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/account?section=profile");
  await started.promise;
  const positions = () =>
    center(page)
      .locator(".account-profile__avatar, .account-profile__actions")
      .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top));
  const pending = await positions();
  release.resolve();
  await sent.promise;
  await expect(page.getByTestId("profile-save")).toBeVisible();
  expect(pending).toHaveLength(2);
  const ready = await positions();
  for (const [i, y] of pending.entries()) {
    expect(ready[i]).toBeCloseTo(y, 0);
  }
});

test("the mobile account menu reserves the identity and each settings row without live actions", async ({
  page,
  context,
}) => {
  const fixture = await installAccountFixture(context);
  const release = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const sent = Promise.withResolvers<void>();
  fixture.holdNextRead = { started: started.resolve, release: release.promise, sent: sent.resolve };
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const menu = center(page).locator(".workspace-settings").first();
  const geometry = () =>
    menu.locator("li").evaluateAll((rows) =>
      rows.map((el) => {
        const { y, height } = el.getBoundingClientRect();
        return { y, height };
      }),
    );
  let pending: { y: number; height: number }[];
  try {
    await page.goto("/account");
    await started.promise;
    await expect(menu).toBeVisible();
    await expect(menu.locator("a, button")).toHaveCount(0);
    await expect(center(page).locator(".account-overview")).toHaveCount(0);
    pending = await geometry();
  } finally {
    release.resolve();
  }
  await sent.promise;
  await expect(menu.getByRole("link").first()).toBeVisible();
  const ready = await geometry();
  expect(pending).toHaveLength(ready.length);
  for (const [index, row] of ready.entries()) {
    expect(pending[index]?.height).toBeCloseTo(row.height, 0);
    expect(pending[index]?.y).toBeCloseTo(row.y, 0);
  }
});

for (const width of [390, 1440]) {
  test(`overview charts keep their positions across authorization and data loading at ${width}px`, async ({
    page,
    context,
  }) => {
    await installAccountFixture(context);
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const permission = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const requested = Promise.withResolvers<void>();
    await page.route("**/api/v1/account/permissions", async (route) => {
      await permission.promise;
      await route.fulfill({ json: roleSnapshot("membership_admin") });
    });
    await page.route("**/api/v1/admin/overview", async (route) => {
      requested.resolve();
      await release.promise;
      await route.fulfill({ json: overview });
    });
    const charts = center(page).locator(".overview-charts");
    const boxes = () =>
      charts.locator(":scope > section").evaluateAll((cards) =>
        cards.map((card) => {
          const { x, y, width, height } = card.getBoundingClientRect();
          return [x, y, width, height].map(Math.round);
        }),
      );
    let pending: number[][];
    try {
      await page.goto("/admin");
      await expect(charts).toBeVisible();
      await expect(charts.getByText(/^(有效成员|Active member)$/)).toBeVisible();
      await expect(charts.getByText(/^(硬件组|Hardware)$/)).toBeVisible();
      await expect(charts.locator("dd")).toHaveCount(0);
      await expect(charts.locator("a, button, [role=progressbar]")).toHaveCount(0);
      const checking = await boxes();
      expect(checking).toHaveLength(2);
      expect(checking[0]?.[1] === checking[1]?.[1]).toBe(width === 1440);
      permission.resolve();
      await requested.promise;
      await expect(charts.locator(".ui-skeleton").first()).toBeVisible();
      pending = await boxes();
      expect(pending).toEqual(checking);
      await expect(center(page)).not.toContainText("Private Pending Applicant");
    } finally {
      permission.resolve();
      release.resolve();
    }
    await expect(charts.getByRole("heading").first()).toBeVisible();
    await expect(charts.locator(".ui-skeleton")).toHaveCount(0);
    await expect(charts.getByText(/^(门户账户总数|Portal accounts)$/).locator("+ dd")).toHaveText(
      "2",
    );
    await expect(charts.getByText(/^(无成员关系|No membership)$/).locator("+ dd")).toHaveText("0");
    for (const department of [/^(硬件组|Hardware)$/, /^(网络组|Networks)$/]) {
      await expect(charts.getByText(department).locator("+ dd")).toHaveText("1");
    }
    expect(await boxes()).toEqual(pending);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}

test("member reads keep summary labels in place and align pending table columns", async ({
  page,
  context,
}) => {
  await installAccountFixture(context);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const permission = Promise.withResolvers<void>();
  await page.route("**/api/v1/account/permissions", async (route) => {
    await permission.promise;
    await route.fulfill({ json: roleSnapshot("membership_admin") });
  });
  const release = Promise.withResolvers<void>();
  await page.route("**/api/v1/admin/members?*", async (route) => {
    await release.promise;
    await route.fulfill({ json: directory });
  });
  await page.goto("/admin/members");
  try {
    const gate = center(page).locator(".workspace-main .skeleton-reveal__skeleton");
    await expect(gate.locator(".membership-strip")).toBeVisible();
    await expect(gate.locator(".placeholder-table thead th")).toHaveCount(4);
    await expect(gate.locator("input, button, a")).toHaveCount(0);
  } finally {
    permission.resolve();
  }
  const members = page.getByTestId("admin-members");
  const title = members.getByRole("heading", { name: "目录结果" });
  const position = () =>
    title.evaluate((el) => {
      const { x, y } = el.getBoundingClientRect();
      return { x, y };
    });
  let before: { x: number; y: number };
  try {
    const rows = members.locator(".placeholder-table tbody > tr");
    await expect(rows.nth(1)).toBeVisible();
    const starts = await rows.evaluateAll((items) =>
      items.map((row) => Array.from(row.children, (cell) => cell.getBoundingClientRect().x)),
    );
    expect(starts[1]).toEqual(starts[0]);
    expect(new Set(starts[0]).size).toBe(4);
    await page.setViewportSize({ width: 900, height: 900 });
    const stacked = await rows
      .first()
      .evaluate((row) => Array.from(row.children, (cell) => cell.getBoundingClientRect().x));
    expect(new Set(stacked).size).toBe(1);
    await expect(title).toBeVisible();
    before = await position();
    await expect(members).not.toContainText(member.profile.login_name);
  } finally {
    release.resolve();
  }
  await expect(members.getByRole("table")).toBeVisible();
  expect(await position()).toEqual(before);
});

test("authorized app cards share their backdrop with sessions, scopes and actions", async ({
  page,
  context,
}) => {
  await installAccountFixture(context);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  const applications = Array.from({ length: 25 }, (_, index) => ({
    client_id: `notes-${index}`,
    name: `Notes ${index}`,
    description: "Private notebook",
    scopes: ["openid", "profile"],
    granted_at: "2026-01-02T03:04:05Z",
    sessions: 2,
  }));
  await page.route("**/api/v1/oidc/applications", (route) =>
    route.fulfill({ json: { user_id: member.account.id, applications } }),
  );
  await page.goto("/account?section=applications");
  const cards = page.getByTestId("oidc-application");
  await expect(cards).toHaveCount(applications.length);
  const last = cards.last();
  await last.scrollIntoViewIfNeeded();
  await expect(last.getByTestId("oidc-revoke")).toBeInViewport();
  await expectSingleBackdrop(last);
  await last.getByTestId("oidc-revoke").click();
  await expect(page.getByRole("alertdialog")).toContainText("Notes 24");
});

test("authorized apps keep the toolbar and replace a slow read with an empty state without motion", async ({
  page,
  context,
}) => {
  await installAccountFixture(context);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  const release = Promise.withResolvers<void>();
  await page.route("**/api/v1/oidc/applications", async (route) => {
    await release.promise;
    await route.fulfill({ json: { user_id: member.account.id, applications: [] } });
  });
  await page.goto("/account?section=applications");
  const panel = page.getByTestId("account-applications");
  const skeleton = panel.locator(".skeleton-reveal__skeleton");
  const empty = page.getByTestId("oidc-applications-empty");
  try {
    await expect(skeleton).toBeVisible();
    await expect(page.getByTestId("oidc-refresh")).toBeDisabled();
    await expect(empty).toHaveCount(0);
    expect(await skeleton.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  } finally {
    release.resolve();
  }
  await expect(empty).toBeVisible();
  await expect(skeleton).toHaveCount(0);
  await expect(page.getByTestId("oidc-refresh")).toBeEnabled();
});
