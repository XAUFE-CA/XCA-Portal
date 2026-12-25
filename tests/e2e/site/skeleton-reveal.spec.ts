import { expect, test } from "@playwright/test";
import { acknowledgePreview } from "../support/entry";

test.beforeEach(acknowledgePreview);

const cases = [
  {
    path: "/about",
    request: "**/api/documents/about",
    placeholder: ".about-card__content--skeleton",
    regions: [".about-hero__carrier", ".about-rail__panel"],
  },
  {
    path: "/about",
    request: "**/xca-banner-light.webp",
    placeholder: ".about-card__banner-skeleton--light",
    regions: [".about-card__banner-media"],
    direct: true,
  },
  {
    path: "/showcase",
    request: "**/api/documents/vibe",
    placeholder: ".vibe-hall-skeleton",
    regions: [
      ".vibe-hall__heading",
      ".vibe-hall__submit",
      ".vibe-hall__cover:first-child",
      ".vibe-hall__catalogue",
    ],
  },
  {
    path: "/privacy",
    request: "**/api/documents/privacy",
    placeholder: ".legal-skeleton",
    regions: [".legal-page"],
  },
  {
    path: "/activities",
    direct: true,
    request: "**/api/v1/activities?*",
    placeholder: ".activity-stack [inert] .activity-row",
    regions: [".activity-stack"],
  },
];

for (const { path, request, placeholder, regions, direct } of cases) {
  test(`skeleton and content start opposite fades together for ${request}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
    const gate = Promise.withResolvers<void>();
    await page.route(request, async (route) => {
      await gate.promise;
      if (path === "/activities") await route.fulfill({ status: 503 });
      else if (route.request().resourceType() === "image") {
        await route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="2172" height="724"><rect width="2172" height="724" fill="gray"/></svg>',
        });
      } else await route.continue();
    });
    try {
      if (direct) await page.goto(path, { waitUntil: "domcontentloaded" });
      else await page.goto("/terms");
      await expect(page.locator("html")).toHaveAttribute("data-xca-preview-dismissed", "");
      if (!direct) {
        if (path === "/privacy") await page.locator('footer a[href="/privacy"]').click();
        else
          await page
            .getByRole("tab", { name: path === "/about" ? "关于学社" : "创意大厅" })
            .click();
      }
      await expect(page.locator(placeholder).first()).toBeVisible();
      if (path === "/showcase") {
        await expect(page.locator(".vibe-hall__artwork .ui-skeleton").first()).toBeVisible();
      }
      await expect(page.locator("html")).not.toHaveAttribute("data-xca-route-capture");
      // Read both CSS timelines at the start event, even when the browser drops frames.
      // 在动画开始事件中读取两层时间线，避免依赖浏览器帧率。
      const runs = await page.evaluateHandle((selectors) => {
        const fades: { region: string; start: number; duration: number; direction: string }[] = [];
        document.addEventListener("animationstart", (event) => {
          const target = event.target;
          if (!(target instanceof Element) || event.animationName !== "skeleton-fade") return;
          const region = selectors.find((key) => target.closest(key) || target.querySelector(key));
          if (!region) return;
          const run = target
            .getAnimations()
            .find(
              (item) => item instanceof CSSAnimation && item.animationName === event.animationName,
            );
          const timing = run?.effect?.getComputedTiming();
          if (!timing?.direction || run?.startTime == null) return;
          fades.push({
            region,
            start: Number(run.startTime),
            duration: Number(timing.duration),
            direction: timing.direction,
          });
        });
        return fades;
      }, regions);
      gate.resolve();
      await expect(page.locator(placeholder)).toHaveCount(0);
      await expect(
        page.locator(".skeleton-swap-leave-active, .skeleton-swap-enter-active"),
      ).toHaveCount(0);
      const fades = await runs.jsonValue();
      expect(fades).toHaveLength(regions.length * 2);
      expect(new Set(fades.map((item) => item.start)).size).toBe(1);
      for (const region of regions) {
        const pair = fades.filter((item) => item.region === region);
        expect(pair.map((item) => item.direction).sort()).toEqual(["normal", "reverse"]);
        expect(pair[0].duration).toBeGreaterThan(0);
        expect(pair[0].duration).toBe(pair[1].duration);
      }
    } finally {
      gate.resolve();
    }
  });
}
