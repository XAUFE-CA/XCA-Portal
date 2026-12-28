import { expect, test } from "@playwright/test";
import { acknowledgePreview } from "../support/entry";

test.beforeEach(acknowledgePreview);

test("whoami reuses a fresh identity but respects sign-out from another tab", async ({ page }) => {
  let checks = 0;
  let signedIn = true;
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/v1/auth/session", (route) => {
    checks += 1;
    return route.fulfill({
      json: {
        identity: signedIn
          ? {
              user_id: "4ebd5cc3-83e4-437f-92ab-505adaee1148",
              user: "member",
              label: "Portal Member",
            }
          : null,
      },
    });
  });
  await page.goto("/");
  const command = page.locator("#xca-command-input");
  const prompt = page.locator(".xca-terminal-prompt").last();
  const identity = page.locator(".xca-terminal-line").filter({ hasText: /^member$/ });
  await expect(prompt).toContainText("member");
  const before = checks;
  for (let index = 1; index <= 2; index++) {
    await command.fill("whoami");
    await command.press("Enter");
    await expect(identity).toHaveCount(index);
  }
  expect(checks).toBe(before);
  const transcript = page.locator(".xca-terminal-transcript");
  const logins = transcript.locator(".xca-terminal-command").filter({ hasText: "login" });
  for (let index = 1; index <= 2; index++) {
    await command.fill("login");
    await command.press("Enter");
    await expect(logins).toHaveCount(index);
    await expect(transcript.getByText(/已登录：@member|Already signed in as @member/)).toHaveCount(
      index,
    );
  }
  await expect(identity).toHaveCount(2);
  await expect(transcript).toContainText(/logout.+login/);
  await expect(transcript.getByRole("link")).toHaveCount(0);
  await expect(transcript.getByRole("button")).toHaveCount(0);
  await expect(command).toBeFocused();
  await expect(page.locator(".xca-terminal-hero")).not.toContainText("Portal Member");

  signedIn = false;
  await page.evaluate(() => {
    const peer = new BroadcastChannel("xca-auth");
    peer.postMessage({ type: "invalidate", uncertain: false });
    peer.close();
  });
  await expect(prompt).toContainText("guest");
  expect(checks).toBeGreaterThan(before);
  await command.fill("whoami");
  await command.press("Enter");
  await expect(page.getByText(/guest \/ (访客模式|Guest mode)/)).toBeVisible();
  await expect(identity).toHaveCount(0);
  await expect(transcript).not.toContainText("@member");
  await expect(logins).toHaveCount(2);
  await expect(page.locator(".xca-terminal-command").filter({ hasText: "member" })).toHaveCount(0);
});
