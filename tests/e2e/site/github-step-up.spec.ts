import { expect, type Page, type Route, test } from "@playwright/test";
import { installAccountFixture, member, returnFocus } from "../support/account-center";

const oauth = "**/api/v1/auth/oauth";
const options = `${oauth}/github/step-up/options`;
const verify = `${oauth}/github/step-up/verify`;
const security = "/account?section=security";
const userId = member.account.id;
const handle = "A".repeat(43);
const flow = "B".repeat(43);
const provider = "https://github.com/login/oauth/authorize?state=local-fixture";
const binding = {
  provider: "github",
  id: "a1f376be-f0a4-4ab5-b034-ff63421df7f3",
  created_at: "2026-10-02T09:10:00Z",
  last_used_at: null,
};
const challenge = { status: 403, json: { error: { code: "step_up_required" } } };

test.use({
  reducedMotion: "reduce",
  trace: "off",
  screenshot: "off",
  video: "off",
  serviceWorkers: "block",
});

async function setup(page: Page, linked = false) {
  const context = page.context();
  const fixture = await installAccountFixture(context);
  if (linked && fixture.account) fixture.account.account.authentication_method = "oauth_github";
  const state = {
    binding: linked ? binding : null,
    enabled: !linked,
    verification: { passkey: true, totp: true },
    operations: new Set<string>(),
  };
  await context.route("https://github.com/**", (route) =>
    route.request().isNavigationRequest()
      ? route.fulfill({ contentType: "text/plain", body: "Authorization fixture" })
      : route.abort(),
  );
  await page.route("**/api/v1/auth/totp/status", (route) =>
    route.fulfill({
      json: { enabled: true, bound: true, high_risk_ready: true, email_verified: false },
    }),
  );
  await page.route(`${oauth}/bindings`, (route) => {
    expect(route.request().headers()["x-xca-expected-user"]).toBe(userId);
    const { enabled, binding, verification } = state;
    return route.fulfill({ json: { user_id: userId, enabled, binding, verification } });
  });
  await page.route(`${oauth}/unbind`, (route) => {
    const { operation, body } = request(route, true);
    state.operations.add(operation);
    expect(body).toEqual({ binding_id: binding.id });
    if (state.operations.size === 1) return route.fulfill(challenge);
    state.binding = null;
    if (fixture.account) fixture.account.account.authentication_method = "totp";
    return route.fulfill({ status: 204 });
  });
  return state;
}

function request(route: Route, mutation = false) {
  const request = route.request();
  const headers = request.headers();
  expect(request.method()).toBe("POST");
  expect(headers["content-type"]).toContain("application/json");
  expect(headers["x-xca-expected-user"]).toBe(userId);
  const operation = headers["x-xca-auth-operation"];
  if (mutation) expect(operation).toMatch(/^[a-f0-9-]{36}$/);
  else expect(operation).toBeUndefined();
  return { operation: operation ?? "", body: request.postDataJSON() as unknown };
}

async function expectPrivate(page: Page) {
  const exposed = await page.evaluate(
    (values) => {
      const saved = JSON.stringify([
        location.href,
        history.state,
        localStorage,
        sessionStorage,
        document.body.textContent,
      ]);
      return values.some((value) => saved.includes(value));
    },
    [handle, flow, "075931"],
  );
  expect(exposed).toBe(false);
}

async function verifyUnlink(page: Page) {
  await page.goto(security);
  const dialog = page.getByTestId("github-step-up");
  await page.getByTestId("github-unbind").click();
  await expect(dialog).toHaveCount(0);
  await page.getByTestId("github-confirm").click();
  const totp = dialog.getByRole("radio", { name: /TOTP/ });
  await expect(totp).toBeEnabled();
  await totp.press("Space");
  await expect(totp).toBeChecked();
  return {
    dialog,
    code: page.getByTestId("github-step-up-code"),
    submit: page.getByTestId("github-step-up-verify"),
  };
}

test("email requires an explicit send, respects cooldown, and continues to GitHub only after a valid code", async ({
  page,
}) => {
  const state = await setup(page);
  state.verification = { passkey: false, totp: false };
  await page.setViewportSize({ width: 390, height: 844 });
  const now = new Date("2028-01-01T00:00:00Z");
  await page.clock.install({ time: now });
  const requests: string[] = [];
  const proofs: unknown[] = [];
  let sends = 0;
  await page.route(`${oauth}/github/start`, (route) => {
    expect(request(route).body).toEqual({ purpose: "bind" });
    requests.push("start");
    return requests.length === 1
      ? route.fulfill(challenge)
      : route.fulfill({ json: { authorization_url: provider } });
  });
  await page.route(options, (route) => {
    expect(request(route).body).toEqual({ method: "email" });
    const headers = { "Retry-After": "30" };
    sends++;
    if (sends === 1)
      return route.fulfill({ status: 429, headers, json: { error: { code: "rate_limited" } } });
    const expires_at = new Date(+now + (sends === 2 ? 90_000 : 240_000)).toISOString();
    return route.fulfill({
      status: 202,
      headers,
      json: { flow_id: sends === 2 ? "C".repeat(43) : flow, expires_at },
    });
  });
  await page.route(verify, (route) => {
    proofs.push(request(route).body);
    return proofs.length === 1
      ? route.fulfill({ status: 400, json: { error: { code: "invalid_or_expired_code" } } })
      : route.fulfill({ status: 204 });
  });
  await page.goto(security);
  const dialog = page.getByTestId("github-step-up");
  const send = page.getByTestId("github-step-up-send");
  const code = page.getByTestId("github-step-up-code");
  await expect(page.getByTestId("github-start")).toBeEnabled();
  expect(requests).toEqual([]);
  await page.getByTestId("github-start").press("Enter");
  await expect(send).toBeEnabled();
  await expect(dialog.getByRole("radio")).toHaveCount(0);
  expect(sends).toBe(0);
  await send.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText(/频繁|Too many/);
  await expect(send).toBeDisabled();
  await page.clock.fastForward(31_000);
  await send.click();
  await expect(code).toBeFocused();
  await expect(send).toBeDisabled();
  await page.clock.fastForward(65_000);
  await expect(code).toHaveCount(0);
  await expect(dialog.getByRole("alert")).toContainText(/过期|expired/);
  await send.click();
  await expect(code).toBeFocused();
  await code.fill("012345");
  await code.press("Enter");
  await expect(dialog).toContainText(/无效或已过期|invalid or expired/);
  await expect(code).toHaveValue("");
  await expect(code).toBeFocused();
  await code.fill("075931");
  await expectPrivate(page);
  expect(requests).toEqual(["start"]);
  await code.press("Enter");
  await expect(page).toHaveURL(provider);
  expect(proofs).toEqual([
    { method: "email", flow_id: flow, code: "012345" },
    { method: "email", flow_id: flow, code: "075931" },
  ]);
  expect(requests).toEqual(["start", "start"]);
  expect(sends).toBe(3);
});

test("passkey needs a fresh gesture after confirmation and preserves the exact return handle", async ({
  page,
  context,
  baseURL,
}) => {
  const state = await setup(page);
  state.verification.totp = false;
  await context.addCookies([{ name: "xca-locale", value: "en", url: baseURL }]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    let prompts = 0;
    Object.defineProperty(navigator.credentials, "get", {
      value: async ({ publicKey, signal }: CredentialRequestOptions) => {
        if (
          !navigator.userActivation.isActive ||
          publicKey?.userVerification !== "required" ||
          !signal
        )
          throw new DOMException("Invalid gesture or options", "SecurityError");
        const locks = await navigator.locks.query();
        if (locks.held?.some(({ name }) => name === "xca-auth-identity-write-v1"))
          throw new DOMException("Still locked", "SecurityError");
        if (++prompts === 1) throw new DOMException("Cancelled", "NotAllowedError");
        return {
          id: "YQ",
          rawId: new Uint8Array([97]),
          type: "public-key",
          getClientExtensionResults: () => ({}),
          response: {
            clientDataJSON: new Uint8Array([98]),
            authenticatorData: new Uint8Array([99]),
            signature: new Uint8Array([100]),
          },
        };
      },
    });
  });
  const attempts: unknown[] = [];
  const proofs: unknown[] = [];
  await page.route(`${oauth}/finish`, (route) => {
    const { body, operation } = request(route, true);
    state.operations.add(operation);
    attempts.push(body);
    if (attempts.length === 1) return route.fulfill(challenge);
    state.binding = binding;
    return route.fulfill({ status: 204 });
  });
  await page.route(options, (route) => {
    expect(request(route).body).toEqual({ method: "passkey" });
    const publicKey = { challenge: "YWJj", rpId: "localhost", userVerification: "required" };
    return route.fulfill({ json: { flow_id: flow, publicKey } });
  });
  await page.route(verify, (route) => {
    proofs.push(request(route).body);
    return route.fulfill({ status: 204 });
  });
  await page.goto(`${security}#github=${handle}`);
  const confirm = page.getByTestId("github-confirm");
  await expect(confirm).toBeEnabled();
  expect(attempts).toEqual([]);
  await confirm.press("Enter");
  const dialog = page.getByTestId("github-step-up");
  const passkey = dialog.getByRole("radio", { name: "Passkey" });
  await expect(passkey).toBeEnabled();
  await expect(dialog.getByRole("radio")).toHaveCount(2);
  await passkey.press("Space");
  const submit = page.getByTestId("github-step-up-verify");
  await expect(submit).toBeEnabled();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expectPrivate(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await submit.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText(/cancelled/i);
  expect(proofs).toEqual([]);
  expect(attempts).toEqual([{ purpose: "bind", handle }]);
  await submit.click();
  await expect(page.getByTestId("github-unbind")).toBeEnabled();
  await expectPrivate(page);
  expect(proofs).toEqual([
    { method: "passkey", flow_id: flow, credential: expect.objectContaining({ id: "YQ" }) },
  ]);
  expect(attempts).toEqual([
    { purpose: "bind", handle },
    { purpose: "bind", handle },
  ]);
  expect(state.operations.size).toBe(2);
});

test("TOTP unlinks a disabled provider exactly once and refreshes the rotated session", async ({
  page,
}) => {
  const state = await setup(page, true);
  const proofs: unknown[] = [];
  const release = Promise.withResolvers<void>();
  await page.route(options, () => {
    throw new Error("TOTP needs no challenge");
  });
  await page.route(verify, async (route) => {
    proofs.push(request(route).body);
    await release.promise;
    await route.fulfill({ status: 204 });
  });
  const { dialog, code, submit } = await verifyUnlink(page);
  await expect(page.getByTestId("qa-status")).toContainText("GitHub");
  await expect(dialog.getByRole("radio")).toHaveCount(3);
  await code.fill("abcdef");
  await expect(submit).toBeDisabled();
  await code.fill("075931");
  await code.press("Enter");
  await expect.poll(() => proofs.length).toBe(1);
  await expect(submit).toBeDisabled();
  await page.keyboard.press("Enter");
  await expect(code).toHaveValue("");
  expect(state.operations.size).toBe(1);
  release.resolve();
  await expect(page.getByTestId("account-github")).toContainText(
    /已解除 GitHub 绑定|GitHub account unlinked/,
  );
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("qa-status")).toContainText("TOTP");
  await expect(page.getByTestId("github-start")).toHaveCount(0);
  expect(proofs).toEqual([{ method: "totp", code: "075931" }]);
  expect(state.operations.size).toBe(2);
});

test("lost verification never resumes, and Escape cancels an in-flight attempt and restores focus", async ({
  page,
}) => {
  const state = await setup(page, true);
  const release = Promise.withResolvers<void>();
  const finished = Promise.withResolvers<void>();
  let attempts = 0;
  await page.route(verify, async (route) => {
    if (++attempts === 1) return route.abort("connectionreset");
    await release.promise;
    try {
      await route.fulfill({ status: 204 });
    } finally {
      finished.resolve();
    }
  });
  const { dialog, code, submit } = await verifyUnlink(page);
  await code.fill("075931");
  await submit.click();
  await expect(dialog.getByRole("alert")).toContainText(/网络|connection/);
  await expect(code).toHaveValue("");
  await returnFocus(page);
  expect(attempts).toBe(1);
  await code.fill("075932");
  await submit.click();
  await expect.poll(() => attempts).toBe(2);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("github-unbind")).toBeFocused();
  release.resolve();
  await finished.promise;
  await returnFocus(page);
  await expect(page.getByTestId("github-unbind")).toBeEnabled();
  expect(state.operations.size).toBe(1);
  expect(attempts).toBe(2);
});

test("cancel aborts the browser prompt and forgets the previous method’s code", async ({
  page,
}) => {
  const state = await setup(page, true);
  const started = Promise.withResolvers<void>();
  const stopped = Promise.withResolvers<void>();
  await page.exposeFunction("promptState", (active: boolean) => {
    if (active) started.resolve();
    else stopped.resolve();
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator.credentials, "get", {
      value: ({ signal }: CredentialRequestOptions) => {
        const { promise, reject } = Promise.withResolvers<never>();
        const { promptState } = window as unknown as { promptState: (active: boolean) => void };
        promptState(true);
        signal?.addEventListener(
          "abort",
          () => {
            promptState(false);
            reject(new DOMException("Cancelled", "AbortError"));
          },
          { once: true },
        );
        return promise;
      },
    });
  });
  await page.route(options, (route) =>
    route.fulfill({
      json: {
        flow_id: flow,
        publicKey: { challenge: "YWJj", rpId: "localhost", userVerification: "required" },
      },
    }),
  );
  await page.route(verify, () => {
    throw new Error("A cancelled passkey must not be submitted");
  });
  const { dialog, code, submit } = await verifyUnlink(page);
  await code.fill("075931");
  await dialog.getByRole("radio", { name: /通行密钥|Passkey/ }).press("Space");
  await expect(code).toHaveCount(0);
  await submit.click();
  await started.promise;
  await page.getByTestId("github-step-up-cancel").click();
  await stopped.promise;
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("github-unbind")).toBeFocused();
  await expectPrivate(page);
  expect(state.operations.size).toBe(1);
});

for (const failure of ["rejected", "lost"] as const) {
  test(`a ${failure} continuation never replays the start or opens another prompt`, async ({
    page,
  }) => {
    await setup(page);
    let starts = 0;
    await page.route(`${oauth}/github/start`, (route) => {
      if (++starts === 1 || failure === "rejected") return route.fulfill(challenge);
      return route.abort("connectionreset");
    });
    await page.route(verify, (route) => route.fulfill({ status: 204 }));
    await page.goto(security);
    await page.getByTestId("github-start").click();
    const dialog = page.getByTestId("github-step-up");
    const totp = dialog.getByRole("radio", { name: /TOTP/ });
    await expect(totp).toBeEnabled();
    await totp.press("Space");
    await page.getByTestId("github-step-up-code").fill("012345");
    await page.getByTestId("github-step-up-verify").click();
    const panel = page.getByTestId("account-github");
    await expect(panel).toContainText(
      failure === "rejected"
        ? /验证已过期|Verification expired/
        : /无法确认操作结果|Could not confirm the result/,
    );
    await returnFocus(page);
    await expect(page.getByTestId("github-start")).toBeEnabled();
    await expect(dialog).toHaveCount(0);
    expect(starts).toBe(2);
  });
}

test("a replaced binding stops the continuation even without a foreground notification", async ({
  page,
}) => {
  const state = await setup(page, true);
  await page.route(verify, (route) => {
    state.binding = { ...binding, id: "a1f376be-f0a4-4ab5-b034-ff63421df7f5" };
    return route.fulfill({ status: 204 });
  });
  const { code, dialog } = await verifyUnlink(page);
  await code.fill("075931");
  await code.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("account-github")).toContainText(/绑定已变更|link changed/);
  expect(state.operations.size).toBe(1);
});

test("a verification deadline discards the input and releases security controls without a write", async ({
  page,
}) => {
  const state = await setup(page, true);
  await page.clock.install();
  const { dialog, code } = await verifyUnlink(page);
  await code.fill("075931");
  await page.clock.fastForward(301_000);
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("qa-logout")).toBeEnabled();
  await expect(page.getByTestId("account-github")).toContainText(/验证已过期|Verification expired/);
  await expectPrivate(page);
  expect(state.operations.size).toBe(1);
});
