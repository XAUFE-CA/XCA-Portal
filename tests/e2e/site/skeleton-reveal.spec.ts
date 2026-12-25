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

// A slow frame can deliver animationstart after Vue has already removed the outgoing layer.
// 慢帧下，浏览器派发 animationstart 时 Vue 可能已经移除了离场层。
function observeFades(selectors: string[]) {
  type Fade = { region: string; start: number | null; duration: number; direction: string };
  const fades = new Map<CSSAnimation, Promise<Fade>>();
  const observer = new MutationObserver(() => {
    for (const run of document.getAnimations()) {
      if (!(run instanceof CSSAnimation) || run.animationName !== "skeleton-fade" || fades.has(run))
        continue;
      if (!(run.effect instanceof KeyframeEffect) || !run.effect.target) continue;
      const target = run.effect.target;
      const region = selectors.find((key) => target.closest(key) || target.querySelector(key));
      if (!region) continue;
      // Stretch the banner fade beyond its old cleanup timer without changing the CSS duration.
      // 放慢横幅动画使其超过旧清理时限，保留原始 CSS 时长。
      if (target.closest(".about-card__banner-media")) run.playbackRate = 0.25;
      const { duration, direction } = run.effect.getComputedTiming();
      if (!direction) throw new Error("Missing skeleton animation direction");
      const timing = { region, duration: Number(duration), direction };
      fades.set(
        run,
        run.finished.then(
          () => ({ ...timing, start: run.startTime == null ? null : Number(run.startTime) }),
          () => ({ ...timing, start: null }),
        ),
      );
    }
  });
  observer.observe(document.body, { subtree: true, childList: true, attributeFilter: ["class"] });
  return { observer, fades };
}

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
      const runs = await page.evaluateHandle(observeFades, regions);
      gate.resolve();
      await expect(page.locator(placeholder)).toHaveCount(0);
      await expect(
        page.locator(".skeleton-swap-leave-active, .skeleton-swap-enter-active"),
      ).toHaveCount(0);
      const fades = await runs.evaluate(({ observer, fades }) => {
        observer.disconnect();
        return Promise.all(fades.values());
      });
      expect(fades).toHaveLength(regions.length * 2);
      expect(fades).not.toContainEqual(expect.objectContaining({ start: null }));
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
