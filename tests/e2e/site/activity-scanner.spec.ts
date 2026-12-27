import { writeFile } from "node:fs/promises";
import { chromium, expect, type Page, test } from "@playwright/test";
import { encodeQRCode } from "../../../app/features/activity/qr";
import { installAccountFixture, member } from "../support/account-center";

const slug = "campus-workshop";
const token = "a".repeat(43);

test("denying camera access keeps the image picker available", async ({ page, context }) => {
  await installAccountFixture(context);
  await context.grantPermissions([]);
  await page.setViewportSize({ width: 375, height: 667 });
  await page.route("**/api/v1/activities?*", (route) =>
    route.fulfill({ json: { activities: [] } }),
  );
  await page.goto("/activities");
  await page.getByTestId("activity-scan").click();
  const dialog = page.getByRole("dialog", { name: "扫码签到" });
  await dialog.getByTestId("pulse-camera").click();
  await expect(dialog.getByRole("alert")).toContainText(/相机权限已被拒绝|相机不可用/);
  await expect(dialog.locator("video")).toHaveCount(0);
  const chooser = page.waitForEvent("filechooser");
  await dialog.getByRole("button", { name: "从图片识别" }).click();
  await (await chooser).setFiles([]);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

async function withCamera(
  baseURL: string | undefined,
  target: string,
  run: (page: Page) => Promise<void>,
) {
  if (!baseURL) throw new Error("Missing test site origin");
  const matrix = encodeQRCode(`${baseURL}/activities/${target}/checkin#pulse=${token}`);
  const file = test.info().outputPath("camera.y4m");
  const frame = Buffer.alloc(640 * 480 * 1.5, 128);
  frame.fill(235, 0, 640 * 480);
  const scale = 6;
  const inset = (480 - scale * matrix.size) / 2;
  for (const [row, modules] of matrix.modules.entries()) {
    for (const [col, dark] of modules.entries()) {
      if (!dark) continue;
      for (let y = 0; y < scale; y++) {
        const start = (inset + row * scale + y) * 640 + 80 + inset + col * scale;
        frame.fill(16, start, start + scale);
      }
    }
  }
  await writeFile(
    file,
    Buffer.concat([Buffer.from("YUV4MPEG2 W640 H480 F10:1 Ip A1:1 C420jpeg\nFRAME\n"), frame]),
  );
  const browser = await chromium.launch({
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      `--use-file-for-fake-video-capture=${file}`,
    ],
  });
  try {
    const context = await browser.newContext({
      baseURL,
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      reducedMotion: "reduce",
    });
    await installAccountFixture(context);
    const page = await context.newPage();
    await page.route("**/pulse/context", (route) =>
      route.fulfill({
        json: {
          activity_id: "fcaa5388-329b-41eb-896f-e74a8e264781",
          activity_slug: slug,
          activity_title: "开源工作坊",
          activity_status: "published",
          categories: ["workshop"],
          checkpoint_id: "4fe18efc-9765-4def-a9a9-ca6a6f016c85",
          checkpoint_title: "入场",
          checkpoint_kind: "check_in",
          session_status: "open",
          allow_qr: true,
          allow_code: true,
          authenticated: true,
          eligible: true,
          require_registration: true,
          my_registration_status: "registered",
          user_display_name: member.profile.login_name,
          user_login_name: member.profile.login_name,
          starts_at: "2030-06-01T01:00:00Z",
          ends_at: "2030-06-01T03:00:00Z",
          location: "A201",
          challenge_valid: route.request().postDataJSON().qr_token === token,
        },
      }),
    );
    await page.goto(`/activities/${slug}/checkin`);
    await page.getByTestId("pulse-camera").tap();
    await run(page);
  } finally {
    await browser.close();
  }
}

test("camera verifies the live QR and releases the preview before confirmation", async ({
  baseURL,
}) => {
  await withCamera(baseURL, slug, async (page) => {
    await expect(page.getByTestId("pulse-confirm-btn")).toBeVisible();
    await expect(page.locator("video")).toHaveCount(0);
  });
});

test("a different activity keeps the mobile camera open until dismissed", async ({ baseURL }) => {
  await withCamera(baseURL, "another-workshop", async (page) => {
    const dialog = page.getByRole("dialog", { name: "扫码签到" });
    await expect(dialog.getByRole("status")).toContainText("其他活动");
    const video = dialog.locator("video");
    const stream = await video.evaluateHandle(
      (el: HTMLVideoElement) => el.srcObject as MediaStream,
    );
    for (const [width, height] of [
      [390, 844],
      [320, 568],
      [844, 390],
    ]) {
      await page.setViewportSize({ width, height });
      await expect(video).toBeInViewport({ ratio: 1 });
      await expect(dialog.getByRole("button", { name: "从图片识别" })).toBeInViewport({ ratio: 1 });
      const box = await video.boundingBox();
      expect(box?.width).toEqual(box?.height);
      expect(await stream.evaluate((media) => media.active)).toBe(true);
      await test.info().attach(`scanner-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    }
    await dialog.getByRole("button", { name: "关闭", exact: true }).tap();
    expect(await stream.evaluate((media) => media.active)).toBe(false);
    await expect(page.getByTestId("pulse-code-input")).toBeVisible();
    await expect(page.getByTestId("pulse-confirm-btn")).toHaveCount(0);
  });
});
