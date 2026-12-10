import { expect, test } from "@playwright/test";

const auth = "/api/v1/auth";

test("guest can choose Passkey first and sends an email only on explicit request", async ({
  page,
}) => {
  let emails = 0;
  await page.route(`**${auth}/session`, (route) => route.fulfill({ json: { identity: null } }));
  await page.route(`**${auth}/passkeys/capabilities`, (route) =>
    route.fulfill({ json: { authentication: true, management: false } }),
  );
  await page.route(`**${auth}/passkeys/authentication/options`, (route) =>
    route.fulfill({ status: 503, json: { error: { code: "service_unavailable" } } }),
  );
  await page.route(`**${auth}/email/code`, (route) => {
    emails += 1;
    return route.fulfill({
      status: 202,
      headers: { "Retry-After": "60" },
      json: { flow_id: "abcdefghijklmnopqrstuvwxyz012345", expires_at: "2030-01-01T00:10:00Z" },
    });
  });
  await page.goto("/auth/login");
  await expect(page.getByTestId("qa-status")).toHaveAttribute("data-status", "guest");
  await expect(page.getByTestId("qa-email")).toHaveCount(0);
  await page.getByTestId("qa-login").click();
  await expect(page.getByTestId("qa-message")).toHaveAttribute("data-code", "service_unavailable");
  expect(emails).toBe(0);
  await page.getByTestId("qa-choose-email").click();
  expect(emails).toBe(0);
  await page.getByTestId("qa-email").fill("guest@example.invalid");
  await page.getByTestId("qa-request-code").click();
  await expect(page.getByTestId("qa-request-code")).toBeDisabled();
  await expect(page.getByTestId("qa-code")).toBeVisible();
  expect(emails).toBe(1);
});

test("unsupported WebAuthn falls back to explicit email choice and signed-in tabs stay out of login", async ({
  context,
  page,
}) => {
  await context.addInitScript(() => {
    Object.defineProperty(window, "PublicKeyCredential", { configurable: true, value: undefined });
  });
  let identity: null | { user: string; label: string } = null;
  let loginRequests = 0;
  await context.route(`**${auth}/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === `${auth}/session`) return route.fulfill({ json: { identity } });
    if (path === `${auth}/passkeys/capabilities`) {
      return route.fulfill({ json: { authentication: true, management: false } });
    }
    loginRequests += 1;
    return route.abort();
  });
  await page.goto("/auth/login");
  await expect(page.getByTestId("qa-status")).toHaveAttribute("data-status", "guest");
  await expect(page.getByTestId("qa-login")).toHaveCount(0);
  await expect(page.getByTestId("qa-choose-email")).toBeVisible();
  identity = { user: "member", label: "Member" };
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByTestId("qa-identity")).toHaveText("member");
  await expect(page.getByTestId("qa-choose-email")).toHaveCount(0);
  await expect(page.getByTestId("qa-request-code")).toHaveCount(0);
  expect(loginRequests).toBe(0);
});

test("without Web Locks an existing account stays readable without write calls", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
  });
  const identity = { user: "member", label: "Member" };
  const writes: string[] = [];
  await page.route("**/api/v1/auth/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() !== "GET") {
      writes.push(path);
      return route.abort();
    }
    if (path === "/api/v1/auth/session") return route.fulfill({ json: { identity } });
    if (path === "/api/v1/auth/passkeys/capabilities") {
      return route.fulfill({ json: { authentication: true, management: true } });
    }
    return route.fulfill({
      json: {
        credentials: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            label: null,
            created_at: "2026-11-22T00:00:00Z",
            last_used_at: null,
            backup_eligible: false,
            backup_state: false,
          },
        ],
      },
    });
  });
  await page.goto("/auth/login");
  await expect(page.getByTestId("auth-read-only")).toBeVisible();
  await expect(page.getByTestId("qa-identity")).toHaveText("member");
  await expect(page.getByTestId("qa-logout")).toBeDisabled();
  await expect(page.getByTestId("qa-register")).toBeDisabled();
  await expect(page.getByTestId("qa-revoke")).toBeDisabled();
  await expect(page.getByTestId("qa-choose-email")).toHaveCount(0);
  expect(writes).toEqual([]);
});
