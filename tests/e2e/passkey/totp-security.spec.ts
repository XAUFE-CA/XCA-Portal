import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import {
  account,
  dbExec,
  expectSessionWithoutOTP,
  loginMethods,
  logout,
  mailpitCode,
  mailpitMessages,
  openSecurity,
  otpLogin,
  resetPasskeyState,
  sessionCookie,
} from "./support";

test.use({ trace: "off", video: "off", screenshot: "off", reducedMotion: "reduce" });

// Playwright also captures a text snapshot on failure, independent of trace and video.
// 即使关闭跟踪与录像，Playwright 在失败时仍会保存页面文本快照。
const previousPrompt = process.env.PLAYWRIGHT_NO_COPY_PROMPT;
test.beforeAll(() => {
  process.env.PLAYWRIGHT_NO_COPY_PROMPT = "1";
});
test.afterAll(() => {
  if (previousPrompt === undefined) delete process.env.PLAYWRIGHT_NO_COPY_PROMPT;
  else process.env.PLAYWRIGHT_NO_COPY_PROMPT = previousPrompt;
});

function currentCode(secret: string, offsetSteps = 0) {
  const key = Buffer.alloc(Math.floor((secret.length * 5) / 8));
  let bits = 0;
  let word = 0;
  let position = 0;
  for (const character of secret) {
    const value = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(character);
    if (value === -1) throw new Error("Invalid Base32 setup key");
    word = (word << 5) | value;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      key[position++] = word >>> bits;
    }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + offsetSteps));
  const digest = createHmac("sha1", key).update(counter).digest();
  const offset = digest.readUInt8(digest.length - 1) & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

async function submitCode(page: Page, action: "confirm" | "disable", code: string) {
  await page.getByTestId("totp-code").focus();
  await page.keyboard.insertText(code);
  const [response] = await Promise.all([
    page.waitForResponse((reply) => reply.url().endsWith(`/api/v1/auth/totp/${action}`)),
    page.getByTestId(`totp-${action}`).click(),
  ]);
  expect(response.status()).toBe(action === "confirm" ? 200 : 204);
  expect(response.headers()["cache-control"]).toContain("no-store");
}

async function downloadRecoveryCodes(page: Page, codes: string[]) {
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  const button = page.getByTestId("totp-download");
  await button.scrollIntoViewIfNeeded();
  await expect(button).toBeInViewport({ ratio: 1 });
  const [file] = await Promise.all([page.waitForEvent("download"), button.click()]);
  try {
    expect(file.suggestedFilename()).toBe("xca-recovery-codes.txt");
    const text = await readFile(await file.path(), "utf8");
    // Keep recovery codes out of assertion diagnostics.
    // 断言失败时不输出恢复码。
    expect(text.trimEnd().replaceAll("\r\n", "\n") === codes.join("\n")).toBe(true);
    await expect(page.getByTestId("totp-recovery")).toBeVisible();
    await expect(page.getByTestId("totp-saved")).toBeEnabled();
  } finally {
    await file.delete();
    if (viewport) await page.setViewportSize(viewport);
  }
}

test("@live-passkey account binds an authenticator, clears recovery codes on logout and removes it", async ({
  page,
  request,
  context,
}) => {
  resetPasskeyState();
  const member = account("primary");
  try {
    await otpLogin(page, request, member, true);
    const verifyEmail = async () => {
      const previous = new Set(await mailpitMessages(request, member.email));
      dbExec("DELETE FROM auth_rate_limits WHERE scope = 'email_cooldown'");
      await page.getByTestId("totp-email-send").click();
      const code = await mailpitCode(request, member.email, previous);
      const field = page.getByTestId("totp-email-code");
      await field.fill(code === "000000" ? "000001" : "000000");
      await page.getByTestId("totp-email-verify").click();
      await expect(field).toHaveValue("");
      await expect(field).toBeEnabled();
      await field.fill(code);
      await field.press("Enter");
      await expect(field).toHaveCount(0);
      await expect(page.getByTestId("account-center")).toHaveAttribute("data-status", "ready");
    };
    const original = await sessionCookie(context);
    const setup = page.getByTestId("totp-setup");
    const key = page.getByTestId("totp-key");
    const recovery = page.getByTestId("totp-recovery");
    await expect(setup).toBeVisible();
    // Expire the login after status was read to exercise the server's 403 path.
    // 状态读取后再让登录验证过期，覆盖服务端返回 403 的路径。
    dbExec(`UPDATE sessions SET created_at = created_at - interval '10 minutes',
      otp_verified_at = otp_verified_at - interval '10 minutes'`);
    await setup.click();
    await verifyEmail();
    expect((await sessionCookie(context)) === original).toBe(true);
    await page.getByTestId("account-totp").getByRole("img").waitFor();
    const secret = await key.innerText();
    await submitCode(page, "confirm", currentCode(secret));
    await recovery.waitFor();
    expect(await key.count()).toBe(0);
    const codes = await recovery.locator("code").allTextContents();
    const first = codes[0];
    if (!first || !/^[A-F0-9]{20}$/.test(first)) throw new Error("Missing recovery code");
    expect(new Set(codes).size).toBe(codes.length);
    await downloadRecoveryCodes(page, codes);

    const peer = await context.newPage();
    try {
      await openSecurity(peer);
      await logout(peer);
      await recovery.waitFor({ state: "detached" });
    } finally {
      await peer.close();
    }
    await expect(page.getByTestId("account-center")).toHaveAttribute("data-status", "guest");
    const methods = await loginMethods(page);
    await methods.filter({ hasText: "TOTP" }).click();
    const input = page.locator("#xca-interaction-input");
    await input.fill(member.email);
    await input.press("Enter");
    await expect(input).toHaveAttribute("autocomplete", "one-time-code");
    await input.fill(currentCode(secret, 1));
    const verified = page.waitForResponse((reply) =>
      reply.url().endsWith("/api/v1/auth/totp/login"),
    );
    await input.press("Enter");
    expect((await verified).status()).toBe(200);
    await openSecurity(page);
    await expectSessionWithoutOTP(await sessionCookie(context));
    await expect(page.getByTestId("totp-readiness")).toContainText("24");
    expect(await recovery.count()).toBe(0);
    await expect(page.getByTestId("totp-download")).toHaveCount(0);
    await page.getByTestId("totp-remove").click();
    await verifyEmail();
    await expectSessionWithoutOTP(await sessionCookie(context));
    await submitCode(page, "disable", first);
    await expect(setup).toBeVisible();
    await openSecurity(page);
    await expect(setup).toBeVisible();
  } finally {
    resetPasskeyState();
  }
});
