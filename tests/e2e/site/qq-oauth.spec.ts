import { expect, type Page, type Route, test } from "@playwright/test";
import { installAccountFixture, loginName, member } from "../support/account-center";
import { useBriefEntry } from "../support/entry";

const oauth = "**/api/v1/auth/oauth";
const security = "/account?section=security";
const userId = member.account.id;
const identity = { user_id: userId, user: loginName, label: loginName };
const handle = "A".repeat(43);
const challenge = { status: 403, json: { error: { code: "step_up_required" } } };
const github = {
  provider: "github",
  id: "a1f376be-f0a4-4ab5-b034-ff63421df7f3",
  created_at: "2026-10-02T09:10:00Z",
  last_used_at: null,
};
const qq = { ...github, provider: "qq", id: "b8aaba14-2673-4ecb-981b-d86d71fd05e1" };

function qqAuthorization(baseURL: string | undefined) {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: "12345",
    redirect_uri: new URL("/api/v1/auth/oauth/qq/callback", baseURL).href,
    state: "B".repeat(43),
  });
  return `https://graph.qq.com/oauth2.0/authorize?${params}`;
}

test.use({
  reducedMotion: "reduce",
  trace: "off",
  screenshot: "off",
  video: "off",
  serviceWorkers: "block",
});

test.beforeEach(async ({ baseURL, context, page }) => {
  await context.addCookies([{ name: "xca-locale", value: "en", url: baseURL }]);
  await context.route(
    (url) => url.origin !== baseURL,
    (route) => {
      if (!route.request().isNavigationRequest()) return route.abort();
      expect(route.request().url()).toBe(qqAuthorization(baseURL));
      return route.fulfill({ contentType: "text/plain", body: "Authorization fixture" });
    },
  );
  // A failed OAuth attempt must not fall back to sending codes or activating invitations.
  // OAuth 失败后不得自行发送验证码或激活邀请。
  await page.route("**/api/v1/auth/**", (route) => {
    expect(route.request().method()).toBe("GET");
    return route.fallback();
  });
});

function expectPost(route: Route, body: unknown, owner?: string) {
  const request = route.request();
  expect(request.method()).toBe("POST");
  expect(request.headers()["x-xca-expected-user"]).toBe(owner);
  expect(request.postDataJSON()).toEqual(body);
  if (/\/(finish|unbind)$/.test(request.url()))
    expect(request.headers()["x-xca-auth-operation"]).toMatch(/^[a-f0-9-]{36}$/);
}

async function guest(page: Page, githubEnabled = false) {
  const fixture = await installAccountFixture(page.context());
  fixture.account = null;
  await useBriefEntry(page);
  await page.route("**/api/v1/auth/passkeys/capabilities", (route) =>
    route.fulfill({
      json: {
        authentication: false,
        management: false,
        qq: true,
        github: githubEnabled || undefined,
      },
    }),
  );
  return fixture;
}

async function linkedLogin(page: Page, baseURL: string | undefined, oidc?: string) {
  const authorization = qqAuthorization(baseURL);
  const fixture = await guest(page, !!oidc);
  const steps: string[] = [];
  await page.route(`${oauth}/qq/start`, (route) => {
    expectPost(route, oidc ? { purpose: "login", oidc_request: oidc } : { purpose: "login" });
    steps.push("start");
    return route.fulfill({ json: { authorization_url: authorization } });
  });
  await page.route(`${oauth}/finish`, (route) => {
    expectPost(route, { provider: "qq", purpose: "login", handle });
    steps.push("finish");
    fixture.account = structuredClone(member);
    fixture.account.account.authentication_method = "oauth_qq";
    return route.fulfill({ json: { identity, oidc_request: oidc } });
  });
  return { steps, authorization };
}

test("the official QQ button signs in a linked guest and clears the return fragment", async ({
  page,
  baseURL,
}) => {
  const { steps, authorization } = await linkedLogin(page, baseURL);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const button = page.getByRole("button", { name: "Sign in with QQ", exact: true });
  const mark = button.locator('img[src="/brand/qq-login.png"]');
  await expect(mark).toBeVisible();
  await expect
    .poll(() => mark.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  expect(steps).toEqual([]);
  await button.click();
  await expect(page).toHaveURL(authorization);
  expect(steps).toEqual(["start"]);
  await page.goto(`/#qq=${handle}`);
  await expect(page.locator(".xca-terminal-prompt").last()).toContainText(loginName);
  await expect(page).toHaveURL("/");
  await expect(button).toHaveCount(0);
  const saved = await page.evaluate(
    (secret) => JSON.stringify([history.state, localStorage, sessionStorage]).includes(secret),
    handle,
  );
  expect(saved).toBe(false);
  expect(steps).toEqual(["start", "finish"]);
});

test("choosing QQ alongside GitHub keeps the OIDC request local and resumes reauthentication", async ({
  page,
  baseURL,
}) => {
  const oidc = "E".repeat(43);
  const { steps, authorization } = await linkedLogin(page, baseURL, oidc);
  await page.route("**/api/v1/oidc/interaction", (route) => {
    expect(route.request().postDataJSON()).toEqual({ kind: "authorize", request: oidc });
    return route.fulfill({
      json: {
        ...identity,
        status: "reauth",
        scopes: ["openid"],
        client_id: "example",
        name: "Example",
        description: "Example client",
      },
    });
  });
  await page.goto(`/#oidc=${oidc}`);
  const command = page.locator("#xca-command-input");
  await expect(command).toHaveValue("login");
  await command.press("Enter");
  await expect(page.getByRole("menuitem", { name: /Sign in with GitHub/ })).toBeVisible();
  await expect(page.getByTestId("qq-login")).toBeHidden();
  await page.getByRole("menuitem", { name: /Sign in with QQ/ }).click();
  await expect(page).toHaveURL(authorization);
  expect(await page.evaluate(() => document.referrer)).not.toContain(oidc);
  expect(steps).toEqual(["start"]);
  await page.goto(`/#qq=${handle}`);
  await expect(page.getByTestId("oidc-panel")).toHaveAttribute("data-status", "reauth");
  await expect(page.getByTestId("oidc-allow")).toHaveCount(0);
  expect(steps).toEqual(["start", "finish"]);
});

test("denied or unlinked QQ stays a guest and a GitHub destination cannot replace QQ", async ({
  page,
}) => {
  await guest(page, true);
  await page.goto("/#qq=denied");
  await expect(page.getByText("QQ authorization canceled.")).toBeVisible();
  await expect(page).toHaveURL("/");
  await page.route(`${oauth}/qq/start`, (route) => {
    expectPost(route, { purpose: "login" });
    const authorization_url = "https://github.com/login/oauth/authorize?state=provider-state";
    return route.fulfill({ json: { authorization_url } });
  });
  await page.getByTestId("qq-login").click();
  await expect(page.getByText(/Authentication service is unavailable/)).toBeVisible();
  await expect(page).toHaveURL("/");
  await page.goto("/account");
  await expect(page.getByTestId("account-terminal-login")).toBeVisible();
  let finishes = 0;
  await page.route(`${oauth}/finish`, (route) => {
    expectPost(route, { provider: "qq", purpose: "login", handle });
    finishes++;
    return route.fulfill({
      status: 400,
      json: { error: { code: "invalid_or_expired_authentication" } },
    });
  });
  await page.goto(`/#qq=${handle}`);
  await expect(page.getByText(/Could not sign in this way/)).toBeVisible();
  await expect(page).toHaveURL("/");
  await page.reload();
  await expect(page.getByTestId("qq-login")).toBeEnabled();
  expect(finishes).toBe(1);
});

async function manageQQ(page: Page, disabled = false) {
  const fixture = await installAccountFixture(page.context());
  const state = { linked: disabled };
  if (fixture.account)
    fixture.account.account.authentication_method = disabled ? "oauth_qq" : "oauth_github";
  await page.route("**/api/v1/auth/totp/status", (route) =>
    route.fulfill({
      json: { enabled: true, bound: true, high_risk_ready: true, email_verified: false },
    }),
  );
  await page.route(`${oauth}/bindings`, (route) => {
    expect(route.request().headers()["x-xca-expected-user"]).toBe(userId);
    return route.fulfill({
      json: {
        user_id: userId,
        enabled: true,
        binding: github,
        verification: { passkey: false, totp: true },
        qq:
          disabled && !state.linked
            ? undefined
            : { enabled: !disabled, binding: state.linked ? qq : null },
      },
    });
  });
  return { fixture, state };
}

test("a GitHub session needs independent verification and confirmation to link QQ", async ({
  page,
  baseURL,
}) => {
  const authorization = qqAuthorization(baseURL);
  const { state } = await manageQQ(page);
  const steps: string[] = [];
  const flow = "C".repeat(43);
  await page.route(`${oauth}/qq/start`, (route) => {
    expectPost(route, { purpose: "bind" }, userId);
    steps.push("start");
    return steps.length === 1
      ? route.fulfill(challenge)
      : route.fulfill({ json: { authorization_url: authorization } });
  });
  await page.route(`${oauth}/qq/step-up/options`, (route) => {
    expectPost(route, { method: "email" }, userId);
    steps.push("send");
    return route.fulfill({
      status: 202,
      headers: { "Retry-After": "30" },
      json: { flow_id: flow, expires_at: new Date(Date.now() + 240_000).toISOString() },
    });
  });
  await page.route(`${oauth}/qq/step-up/verify`, (route) => {
    expectPost(route, { method: "email", flow_id: flow, code: "012345" }, userId);
    steps.push("verify");
    return route.fulfill({ status: 204 });
  });
  await page.route(`${oauth}/finish`, (route) => {
    expectPost(route, { provider: "qq", purpose: "bind", handle }, userId);
    steps.push("finish");
    state.linked = true;
    return route.fulfill({ status: 204 });
  });
  await page.goto(security);
  await expect(page.getByTestId("github-unbind")).toBeEnabled();
  await page.getByTestId("qq-start").click();
  const send = page.getByTestId("qq-step-up-send");
  await expect(send).toBeEnabled();
  expect(steps).toEqual(["start"]);
  await send.click();
  await page.getByTestId("qq-step-up-code").fill("012345");
  await page.getByTestId("qq-step-up-verify").click();
  await expect(page).toHaveURL(authorization);
  await page.goto(`${security}#qq=${handle}`);
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText(loginName);
  await expect(dialog).toContainText("QQ");
  await expect(page).toHaveURL(security);
  expect(steps).toEqual(["start", "send", "verify", "start"]);
  await page.getByTestId("qq-confirm").click();
  await expect(page.getByTestId("qq-unbind")).toBeEnabled();
  await expect(page.getByTestId("github-unbind")).toBeEnabled();
  expect(steps).toEqual(["start", "send", "verify", "start", "finish"]);
});

test("unlinking disabled QQ rotates its session without removing GitHub", async ({ page }) => {
  const { fixture, state } = await manageQQ(page, true);
  const steps: string[] = [];
  await page.route(`${oauth}/unbind`, (route) => {
    expectPost(route, { provider: "qq", binding_id: qq.id }, userId);
    steps.push("unbind");
    if (steps.length === 1) return route.fulfill(challenge);
    state.linked = false;
    if (fixture.account) fixture.account.account.authentication_method = "totp";
    return route.fulfill({ status: 204 });
  });
  await page.route(`${oauth}/qq/step-up/verify`, (route) => {
    expectPost(route, { method: "totp", code: "075931" }, userId);
    steps.push("verify");
    return route.fulfill({ status: 204 });
  });
  await page.goto(security);
  const status = page.getByTestId("qa-status");
  await expect(status).toContainText("QQ");
  await expect(page.getByTestId("account-qq")).toContainText(/QQ sign-in is disabled/);
  await page.getByTestId("qq-unbind").click();
  await expect(page.getByRole("alertdialog")).toContainText("QQ");
  expect(steps).toEqual([]);
  await page.getByTestId("qq-confirm").click();
  const totp = page.getByTestId("qq-step-up").getByRole("radio", { name: /TOTP/ });
  await expect(totp).toBeEnabled();
  await totp.press("Space");
  await page.getByTestId("qq-step-up-code").fill("075931");
  await page.getByTestId("qq-step-up-verify").click();
  await expect(status).toContainText("TOTP");
  await expect(page.getByText("QQ account unlinked.", { exact: true })).toBeVisible();
  await expect(page.getByTestId("account-qq")).toHaveCount(0);
  await expect(page.getByTestId("qq-unbind")).toHaveCount(0);
  await expect(page.getByTestId("qq-start")).toHaveCount(0);
  await expect(page.getByTestId("github-unbind")).toBeEnabled();
  expect(steps).toEqual(["unbind", "verify", "unbind"]);
});
