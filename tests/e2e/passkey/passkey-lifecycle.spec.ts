import { expect, test } from "@playwright/test";
import {
  account,
  dbExec,
  dbScalar,
  expectRejectedLogin,
  expectSessionWithoutOTP,
  installVirtualAuthenticator,
  logout,
  mailpitCode,
  mailpitMessages,
  openSecurity,
  origin,
  otpLogin,
  passkeyLogin,
  registerPasskey,
  resetPasskeyState,
  sessionCookie,
  sessionDigest,
} from "./support";

test.beforeEach(async ({ context }) => {
  resetPasskeyState();
  await installVirtualAuthenticator(context);
});

test("@live-passkey real browser registration and discoverable sign-in", async ({
  page,
  request,
  context,
}) => {
  const member = account("primary");
  await openSecurity(page);
  await otpLogin(page, request, member, true);
  await registerPasskey(page);

  expect(
    dbScalar(
      `SELECT count(*) FROM passkey_credentials c JOIN users u ON u.id = c.user_id
       WHERE u.login_name = '${member.login}' AND c.revoked_at IS NULL`,
    ),
  ).toBe("1");
  const first = await sessionCookie(context);
  expect(
    dbScalar(
      `SELECT otp_verified_at IS NOT NULL FROM sessions WHERE encode(session_digest, 'hex') = '${sessionDigest(first)}'`,
    ),
  ).toBe("t");
  expect(
    (await context.cookies()).find((cookie) => cookie.name === "xca_session_dev"),
  ).toMatchObject({
    httpOnly: true,
    sameSite: "Lax",
    secure: false,
  });

  await logout(page);
  expect(await sessionCookie(context)).toBe("");

  const emailed = { count: 0 };
  page.on("request", (request) => {
    if (request.url().includes("/api/v1/auth/email/")) emailed.count += 1;
  });
  await passkeyLogin(page);
  await expect(page.getByTestId("qa-identity")).toHaveText(member.login);
  expect(emailed.count).toBe(0);
  const second = await sessionCookie(context);
  await expectSessionWithoutOTP(second);
  const beforeOptions = dbScalar("SELECT count(*) FROM passkey_challenges");
  const repeat = await page.request.post("/api/v1/auth/passkeys/authentication/options", {
    headers: { Origin: origin },
    data: {},
  });
  expect(repeat.status()).toBe(409);
  expect((await repeat.json()).error.code).toBe("already_authenticated");
  expect(dbScalar("SELECT count(*) FROM passkey_challenges")).toBe(beforeOptions);
  expect(second).not.toBe(first);

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("qa-status")).toHaveAttribute("data-status", "authenticated");
  await expect(page.getByTestId("qa-identity")).toHaveText(member.login);
});

test("@live-passkey step-up registers another Passkey and last removal requires email recovery", async ({
  page,
  request,
  context,
}) => {
  const member = account("primary");
  await openSecurity(page);
  await otpLogin(page, request, member, true);
  await registerPasskey(page);
  await logout(page);
  await passkeyLogin(page);
  await expectSessionWithoutOTP(await sessionCookie(context));

  await page.getByTestId("qa-revoke").click();
  await expect(page.getByTestId("passkeys-email-send")).toBeVisible();
  await page.getByTestId("passkeys-email-cancel").click();
  await expect(page.getByTestId("passkeys-email-send")).toHaveCount(0);
  expect(dbScalar("SELECT count(*) FROM passkey_credentials WHERE revoked_at IS NULL")).toBe("1");

  const current = (await context.credentials.get({ rpId: "localhost" }))[0];
  if (!current) throw new Error("Missing registered virtual credential");
  const verified = page.waitForResponse(
    (response) => response.url().endsWith("/step-up/verify") && response.status() === 204,
  );
  // Remove the credential only from the virtual device after step-up, simulating enrollment on a fresh authenticator.
  // 增强认证后仅从虚拟设备移除认证凭据，模拟使用新认证器注册。
  await page.route("**/passkeys/registration/options", async (route) => {
    const response = await route.fetch();
    if (response.status() === 200) await context.credentials.delete(current.id);
    await route.fulfill({ response });
  });
  await registerPasskey(page, 2);
  await verified;
  await page.unroute("**/passkeys/registration/options");
  await expectSessionWithoutOTP(await sessionCookie(context));
  expect(dbScalar("SELECT count(*) FROM passkey_credentials WHERE revoked_at IS NULL")).toBe("2");
});

test("@live-passkey verifies email inline for first registration and last revocation", async ({
  page,
  request,
  context,
}) => {
  const member = account("primary");
  await openSecurity(page);
  await otpLogin(page, request, member, true);
  const initial = await sessionCookie(context);
  dbExec(`UPDATE sessions SET created_at = created_at - interval '10 minutes',
    otp_verified_at = otp_verified_at - interval '10 minutes'`);
  const verify = async () => {
    dbExec("DELETE FROM auth_rate_limits WHERE scope = 'email_cooldown'");
    const previous = new Set(await mailpitMessages(request, member.email));
    await page.getByTestId("passkeys-email-send").click();
    const code = await mailpitCode(request, member.email, previous);
    const field = page.getByTestId("passkeys-email-code");
    await field.fill(code === "000000" ? "000001" : "000000");
    await page.getByTestId("passkeys-email-verify").click();
    await expect(field).toBeEnabled();
    await expect(field).toHaveValue("");
    await expect(page.getByTestId("passkeys-email-send")).toBeDisabled();
    await field.fill(code);
    await field.press("Enter");
    await expect(page.getByTestId("qa-message")).toHaveAttribute("data-tone", "success");
    await expect(page.getByTestId("qa-status")).toHaveAttribute("data-status", "authenticated");
  };

  await page.getByTestId("qa-register").click();
  await verify();
  await expect(page.getByTestId("qa-credential")).toHaveCount(1);
  expect((await sessionCookie(context)) === initial).toBe(true);
  expect(dbScalar("SELECT otp_verified_at < now() - interval '5 minutes' FROM sessions")).toBe("t");

  // A new Passkey session must not inherit the first browser proof.
  // 用通行密钥新建的会话不能继承原会话的邮箱验证。
  await logout(page);
  await passkeyLogin(page);
  const current = await sessionCookie(context);
  await page.getByTestId("qa-revoke").click();
  await verify();
  await expect(page.getByTestId("qa-empty")).toBeVisible();
  expect((await sessionCookie(context)) === current).toBe(true);
  await expectSessionWithoutOTP(current);
  await page.reload();
  await expect(page.getByTestId("qa-empty")).toBeVisible();
});

test("@live-passkey revocation blocks sign-in and preserves OTP recovery", async ({
  page,
  request,
  context,
}) => {
  const member = account("primary");
  await openSecurity(page);
  await otpLogin(page, request, member, true);
  await registerPasskey(page);
  await logout(page);
  await passkeyLogin(page);
  await logout(page);

  await otpLogin(page, request, member);
  await page.getByTestId("qa-revoke").click();
  await expect(page.getByTestId("qa-message")).toHaveAttribute("data-tone", "success");
  await expect(page.getByTestId("qa-empty")).toBeVisible();
  expect(dbScalar("SELECT count(*) FROM passkey_credentials")).toBe("1");
  expect(dbScalar("SELECT revoked_at IS NOT NULL FROM passkey_credentials")).toBe("t");
  expect(dbScalar("SELECT octet_length(credential_id) > 0 FROM passkey_credentials")).toBe("t");

  await logout(page);
  expect(await sessionCookie(context)).toBe("");
  await expectRejectedLogin(page);
  await expect(page.getByTestId("account-center")).toHaveAttribute("data-status", "guest");
  expect(await sessionCookie(context)).toBe("");

  await otpLogin(page, request, member);
  await expect(page.getByTestId("qa-status")).toHaveAttribute("data-status", "authenticated");
});
