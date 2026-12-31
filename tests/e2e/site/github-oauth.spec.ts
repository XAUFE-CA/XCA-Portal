import { expect, type Page, type Route, test } from "@playwright/test";
import {
  alternate,
  installAccountFixture,
  loginName,
  member,
  returnFocus,
} from "../support/account-center";

const oauth = "**/api/v1/auth/oauth";
const security = "/account?section=security";
const handle = "A".repeat(43);
const oidc = "E".repeat(43);
const provider =
  "https://github.com/login/oauth/authorize?state=provider-state&prompt=select_account";
const userId = member.account.id;
const identity = { user_id: userId, user: loginName, label: loginName };
const verification = { passkey: false, totp: false };
const binding = {
  provider: "github",
  id: "a1f376be-f0a4-4ab5-b034-ff63421df7f3",
  created_at: "2026-10-02T09:10:00Z",
  last_used_at: null,
};

test.use({
  reducedMotion: "reduce",
  trace: "off",
  screenshot: "off",
  video: "off",
  serviceWorkers: "block",
});

test.beforeEach(async ({ context }) => {
  // Intercept the whole origin, including incidental requests from the simulated document.
  // 拦截整个外站来源，包括模拟文档可能发起的附加请求。
  await context.route("https://github.com/**", (route) =>
    route.request().isNavigationRequest()
      ? route.fulfill({ contentType: "text/plain", body: "Authorization fixture" })
      : route.abort(),
  );
  await context.route("**/api/v1/auth/totp/status", (route) =>
    route.fulfill({
      json: { enabled: false, bound: false, high_risk_ready: false, email_verified: false },
    }),
  );
});

function checkOperation(route: Route, owner?: string) {
  const headers = route.request().headers();
  expect(headers["x-xca-expected-user"]).toBe(owner);
  expect(headers["x-xca-auth-operation"]).toMatch(/^[a-f0-9-]{36}$/);
}

async function expectClean(page: Page) {
  const leaked = await page.evaluate((secret) => {
    const content = [
      location.href,
      history.state,
      localStorage,
      sessionStorage,
      document.body.textContent,
    ];
    return JSON.stringify(content).includes(secret);
  }, handle);
  expect(leaked).toBe(false);
}

test("keyboard login keeps OIDC local and returns to reauthentication even during profile setup", async ({
  page,
  context,
  baseURL,
}) => {
  const fixture = await installAccountFixture(context);
  fixture.account = null;
  fixture.setupPending = true;
  await context.addCookies([{ name: "xca-locale", value: "en", url: baseURL }]);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.route("**/api/v1/auth/passkeys/capabilities", (route) =>
    route.fulfill({ json: { authentication: false, management: false, github: true } }),
  );
  const steps: string[] = [];
  await page.route(`${oauth}/github/start`, (route) => {
    const request = route.request();
    expect(request.postDataJSON()).toEqual({ purpose: "login", oidc_request: oidc });
    expect(request.headers()["x-xca-expected-user"]).toBeUndefined();
    steps.push("start");
    return route.fulfill({ json: { authorization_url: provider } });
  });
  await page.route(`${oauth}/finish`, (route) => {
    checkOperation(route);
    expect(route.request().postDataJSON()).toEqual({ purpose: "login", handle });
    steps.push("finish");
    fixture.account = structuredClone(member);
    return route.fulfill({
      json: { identity: { ...identity, profile_setup_required: true }, oidc_request: oidc },
    });
  });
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
  await expect(page.getByTestId("qq-login")).toHaveCount(0);
  await command.press("Enter");
  const method = page.getByRole("menuitem", { name: /Sign in with GitHub/ });
  await expect(method).toBeVisible();
  await expect(page.getByRole("menuitem", { name: /Sign in with QQ/ })).toHaveCount(0);
  await page.keyboard.press("ArrowDown");
  await expect(method).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(provider);
  expect(await page.evaluate(() => document.referrer)).not.toContain(oidc);
  expect(steps).toEqual(["start"]);
  await page.goto(`/#github=${handle}`);
  await expect(page.getByTestId("oidc-panel")).toHaveAttribute("data-status", "reauth");
  await expect(page.getByTestId("oidc-allow")).toHaveCount(0);
  expect(steps).toEqual(["start", "finish"]);
  await expectClean(page);
});

test("ordinary GitHub login still opens required profile setup", async ({ context, page }) => {
  const fixture = await installAccountFixture(context);
  fixture.account = null;
  fixture.setupPending = true;
  await page.route(`${oauth}/finish`, (route) => {
    fixture.account = structuredClone(member);
    return route.fulfill({ json: { identity: { ...identity, profile_setup_required: true } } });
  });
  await page.goto(`/#github=${handle}`);
  await expect(page).toHaveURL(/\/account\/setup$/);
  await expectClean(page);
});

test("a denied, unlinked or stale return never sends email or replaces an existing session", async ({
  page,
  context,
}) => {
  const fixture = await installAccountFixture(context);
  fixture.account = null;
  const posts: string[] = [];
  await page.route("**/api/v1/auth/**", (route) => {
    if (route.request().method() === "GET") return route.fallback();
    posts.push(new URL(route.request().url()).pathname);
    return route.fulfill({
      status: 400,
      json: { error: { code: "invalid_or_expired_authentication" } },
    });
  });
  await page.goto("/#github=denied");
  await expect(page.getByText(/已取消 GitHub 授权|GitHub authorization canceled/)).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  expect(posts).toEqual([]);
  await page.goto("/account");
  await page.goto(`/#github=${handle}`);
  await expect(page.getByText(/无法用此方式登录|Could not sign in this way/)).toBeVisible();
  await expectClean(page);
  await page.reload();
  await expect(page.locator("#xca-command-input")).toBeVisible();
  fixture.account = structuredClone(member);
  await page.goto("/account");
  await page.goto(`/#github=${handle}`);
  await expect(page.getByText(/你已登录，可前往个人中心|already signed in/i)).toBeVisible();
  await expect(page.locator(".xca-terminal-prompt").last()).toContainText(loginName);
  expect(posts).toEqual(["/api/v1/auth/oauth/finish"]);
});

test("leaving a queued GitHub return cancels it before another tab releases the identity lock", async ({
  page,
  context,
}) => {
  const fixture = await installAccountFixture(context);
  fixture.account = null;
  const peer = await context.newPage();
  await peer.goto("/account");
  const finishes: string[] = [];
  await context.route(`${oauth}/finish`, (route) => {
    finishes.push(route.request().postDataJSON().purpose);
    return route.fulfill({ json: { identity, oidc_request: oidc } });
  });
  await peer.evaluate(() => {
    const ready = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    window.addEventListener("release-lock", () => release.resolve(), { once: true });
    void navigator.locks.request("xca-auth-identity-write-v1", () => {
      ready.resolve();
      return release.promise;
    });
    return ready.promise;
  });
  await page.goto(`/#github=${handle}`);
  await expect(page.getByText(/正在使用 GitHub 登录|Signing in with GitHub/)).toBeVisible();
  await page.goto("/account");
  await expect(page.getByTestId("account-terminal-login")).toBeVisible();
  await peer.evaluate(async () => {
    window.dispatchEvent(new Event("release-lock"));
    await navigator.locks.request("xca-auth-identity-write-v1", () => undefined);
  });
  await expect(page).toHaveURL(/\/account$/);
  expect(finishes).toEqual([]);
});

test("losing the link response fences other tabs and never resends the one-time result", async ({
  page,
  context,
}) => {
  await installAccountFixture(context);
  let operation: string | undefined;
  let allowCancel = false;
  const attempts: string[] = [];
  const fences: string[] = [];
  await context.route(`${oauth}/bindings`, (route) =>
    route.fulfill({ json: { user_id: userId, enabled: true, binding: null, verification } }),
  );
  await context.route(`${oauth}/finish`, (route) => {
    checkOperation(route, userId);
    operation = route.request().headers()["x-xca-auth-operation"];
    attempts.push(route.request().postDataJSON().purpose);
    return route.abort("connectionreset");
  });
  await context.route("**/api/v1/auth/operations/abandon", (route) => {
    fences.push(route.request().postDataJSON().operation_id);
    return allowCancel
      ? route.fulfill({ status: 204 })
      : route.fulfill({ status: 503, json: { error: { code: "service_unavailable" } } });
  });
  await page.goto(`${security}#github=${handle}`);
  await page.getByTestId("github-confirm").click();
  await expect.poll(() => attempts.length).toBe(1);
  const peer = await context.newPage();
  await peer.goto(security);
  await expect(peer.getByTestId("qa-status")).toContainText(loginName);
  await expect.poll(() => fences.length).toBeGreaterThan(0);
  await expect
    .poll(() => peer.evaluate(() => localStorage.getItem("xca-auth-operation-v1")))
    .toBe(operation);
  allowCancel = true;
  await peer.reload();
  await expect
    .poll(() => peer.evaluate(() => localStorage.getItem("xca-auth-operation-v1")))
    .toBeNull();
  await expect(peer.getByTestId("github-start")).toBeEnabled();
  expect(new Set(fences)).toEqual(new Set([operation]));
  expect(attempts).toEqual(["bind"]);
});

test("failed GitHub binding returns to authorization without requesting email", async ({
  context,
  page,
}) => {
  const fixture = await installAccountFixture(context);
  if (fixture.account) fixture.account.account.authentication_method = "passkey";
  await page.route(`${oauth}/bindings`, (route) =>
    route.fulfill({ json: { user_id: userId, enabled: true, binding: null, verification } }),
  );
  for (const error of ["unavailable", "invalid"]) {
    await page.goto(`${security}#github=${error}`);
    await expect(page.getByText(/未能完成 GitHub 绑定|Could not link GitHub/)).toBeVisible();
    await expect(page.getByText(/重新授权|authorize again/i)).toBeVisible();
    await page.goto("/");
  }
});

test("linking requires confirmation on return and unlinking remains available when disabled", async ({
  context,
  page,
}) => {
  const fixture = await installAccountFixture(context);
  if (fixture.account) fixture.account.account.authentication_method = "email_otp";
  let linked = false;
  let enabled = true;
  const changes: string[] = [];
  await page.route(`${oauth}/bindings`, (route) => {
    expect(route.request().headers()["x-xca-expected-user"]).toBe(userId);
    return route.fulfill({
      json: { user_id: userId, enabled, binding: linked ? binding : null, verification },
    });
  });
  await page.route(`${oauth}/github/start`, (route) => {
    expect(route.request().headers()["x-xca-expected-user"]).toBe(userId);
    expect(route.request().postDataJSON()).toEqual({ purpose: "bind" });
    return route.fulfill({ json: { authorization_url: provider } });
  });
  await page.route(`${oauth}/finish`, (route) => {
    checkOperation(route, userId);
    expect(route.request().postDataJSON()).toEqual({ purpose: "bind", handle });
    linked = true;
    changes.push("bind");
    return route.fulfill({ status: 204 });
  });
  await page.route(`${oauth}/unbind`, (route) => {
    checkOperation(route, userId);
    expect(route.request().postDataJSON()).toEqual({ binding_id: binding.id });
    linked = false;
    changes.push("unbind");
    return route.fulfill({ status: 204 });
  });
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto(security);
  const panel = page.getByTestId("account-github");
  await expect(panel).toContainText(/数字 ID|numeric ID/);
  const dialog = page.getByRole("alertdialog");
  const confirm = page.getByTestId("github-confirm");
  for (const cancel of [true, false]) {
    await page.getByTestId("github-start").click();
    await expect(page).toHaveURL(provider);
    await page.goto(`${security}#github=${handle}`);
    await expect(dialog).toContainText(loginName);
    await expect(dialog).toContainText("GitHub");
    await expectClean(page);
    expect(changes).toEqual([]);
    if (cancel) {
      await page.keyboard.press("Escape");
      await expect(dialog).not.toBeVisible();
      await page.reload();
      await expect(page.getByTestId("github-start")).toBeEnabled();
    }
  }
  await confirm.click();
  await expect(page.getByTestId("github-unbind")).toBeEnabled();
  await expect(panel).toContainText(/从未|Never/);
  expect(changes).toEqual(["bind"]);
  enabled = false;
  await returnFocus(page);
  await expect(panel).toContainText(/已暂停 GitHub 登录|GitHub sign-in is disabled/);
  await page.getByTestId("github-unbind").click();
  await expect(dialog).toContainText(loginName);
  await expect(dialog).toContainText(/会话|sessions/);
  expect(changes).toEqual(["bind"]);
  await confirm.click();
  await expect(panel).toContainText(/已解除 GitHub 绑定|GitHub account unlinked/);
  await expect(page.getByTestId("github-start")).toHaveCount(0);
  expect(changes).toEqual(["bind", "unbind"]);
});

test("a changed link dismisses confirmation and an account switch cancels in-session verification", async ({
  page,
  context,
  baseURL,
}) => {
  const fixture = await installAccountFixture(context);
  await context.addCookies([{ name: "xca-locale", value: "en", url: baseURL }]);
  if (fixture.account) fixture.account.account.authentication_method = "oauth_github";
  let current = binding;
  const attempts: string[] = [];
  await context.route(`${oauth}/bindings`, (route) =>
    route.fulfill({ json: { user_id: userId, enabled: true, binding: current, verification } }),
  );
  await context.route(`${oauth}/unbind`, (route) => {
    attempts.push(route.request().postDataJSON().binding_id);
    return route.fulfill({ status: 403, json: { error: { code: "step_up_required" } } });
  });
  await page.goto(security);
  await expect(page.getByTestId("qa-status")).toContainText("GitHub");
  await page.getByTestId("github-unbind").click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  current = { ...binding, id: "a1f376be-f0a4-4ab5-b034-ff63421df7f5" };
  await returnFocus(page);
  await expect(dialog).not.toBeVisible();
  expect(attempts).toEqual([]);
  await page.getByTestId("github-unbind").click();
  await page.getByTestId("github-confirm").click();
  await expect(page.getByTestId("github-step-up-send")).toBeEnabled();
  await expect(page.getByTestId("github-step-up").getByRole("radio")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sign out and use an email code" })).toHaveCount(0);
  expect(attempts).toEqual([current.id]);
  fixture.account = structuredClone(alternate);
  await returnFocus(page);
  await expect(page.getByTestId("qa-identity")).toHaveText(alternate.profile.login_name);
  await expect(page.getByTestId("github-unbind")).toHaveCount(0);
  await expect(page.getByTestId("github-step-up")).toHaveCount(0);
  expect(attempts).toEqual([current.id]);
});
