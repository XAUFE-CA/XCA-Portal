import { expect, test } from "bun:test";
import { createAuthClient } from "./client";
import { getOAuthBindings } from "./oauth";
import { authorizationURL } from "./oauth-start";
import { OAuthVerifier } from "./oauth-verification";

const userId = "db150477-8c7d-41a7-b5e5-c13e6bbfe112";
const identity = { user_id: userId, user: "member", label: "Member" };
const handle = "A".repeat(43);
const bindingId = "27f376be-f0a4-4ab5-b034-ff63421df7f3";
const bind = { provider: "github", purpose: "bind", userId, handle } as const;
const unbind = { provider: "github", purpose: "unbind", userId, bindingId } as const;
const origin = "https://portal.xcac.net";
const signal = new AbortController().signal;

test("outbound authorization cannot switch destinations or forward a portal interaction", () => {
  const target = "https://github.com/login/oauth/authorize";
  for (const url of [
    `${target}?oidc_request=other`,
    `${target}?state=${handle}`,
    `${target}?redirect_uri=${encodeURIComponent(`https://portal.invalid/#oidc=${handle}`)}`,
    `${target}?state=test#fragment`,
    `${target}/extra?state=test`,
    "https://github.com.invalid/login/oauth/authorize?state=x",
    "https://user@github.com/login/oauth/authorize?state=x",
    "http://github.com/login/oauth/authorize?state=x",
    "//github.com/login/oauth/authorize?state=x",
  ])
    expect(authorizationURL("github", url, origin, handle)).toBeUndefined();
});

test("QQ accepts only its own code endpoint and callback without extra grants or continuation data", () => {
  const target = "https://graph.qq.com/oauth2.0/authorize";
  const state = "B".repeat(43);
  const callback = `${origin}/api/v1/auth/oauth/qq/callback`;
  const params = new URLSearchParams({
    client_id: "123456789",
    redirect_uri: callback,
    response_type: "code",
    state,
  });
  const url = `${target}?${params}`;
  expect(authorizationURL("qq", url, origin, handle)?.href).toBe(url);
  expect(authorizationURL("github", url, origin)).toBeUndefined();
  for (const invalid of [
    url.replace(target, "https://github.com/login/oauth/authorize"),
    url.replace("graph.qq.com", "graph.qq.com.invalid"),
    url.replace("graph.qq.com", "user@graph.qq.com"),
    url.replace("https:", "http:"),
    url.replace("authorize?", "authorize/other?"),
    url.replace("portal.xcac.net", "example.test"),
    url.replace("%2Fqq%2Fcallback", "%2Fgithub%2Fcallback"),
    url.replace("123456789", "0123456789"),
    url.replace("type=code", "type=token"),
    url.replace(state, handle),
    url.replace(state, "invalid"),
    `${url}#fragment`,
    `${url}&state=${state}`,
    `${url}&scope=get_user_info`,
    `${url}&oidc_request=${handle}`,
  ])
    expect(authorizationURL("qq", invalid, origin, handle)).toBeUndefined();
});

test("an invalid continuation cannot publish a new identity or bypass the cancellation barrier", async () => {
  let operation: string | null = null;
  let cancelled: unknown;
  const client = createAuthClient({
    fetch: async (path, init) => {
      if (path.endsWith("/finish")) {
        operation = new Headers(init?.headers).get("X-XCA-Auth-Operation");
        return Response.json({ identity, oidc_request: "https://invalid.test/" });
      }
      if (path.endsWith("/abandon")) {
        cancelled = JSON.parse(String(init?.body));
        return new Response(null, { status: 204 });
      }
      return Response.json({ identity: null });
    },
  });
  expect(
    await client.finishOAuth({ provider: "github", purpose: "login", handle }, signal),
  ).toMatchObject({
    ok: false,
  });
  expect(client.getSnapshot()).toMatchObject({ identity: null, needsReconciliation: true });
  await client.coordinateSensitive(async () => client.getSession());
  expect(operation).toMatch(/^[0-9a-f-]{36}$/);
  expect(cancelled).toEqual({ operation_id: operation });
  expect(client.getSnapshot().needsReconciliation).toBe(false);
});

for (const command of [bind, unbind]) {
  test(`only a definitive ${command.purpose} challenge releases the operation for verification`, async () => {
    const paths: string[] = [];
    const client = createAuthClient({
      fetch: async (path) => {
        if (path.endsWith("/session")) return Response.json({ identity });
        paths.push(path);
        return Response.json({ error: { code: "step_up_required" } }, { status: 403 });
      },
    });
    expect(await client.finishOAuth(command, signal)).toEqual({
      ok: false,
      code: "step_up_required",
    });
    expect(client.getSnapshot().needsReconciliation).toBe(false);
    expect(await client.coordinateSensitive(async () => "ready")).toEqual({
      ok: true,
      value: "ready",
    });
    expect(paths).toEqual([`/api/v1/auth/oauth/${command === bind ? "finish" : "unbind"}`]);
  });

  test(`${command.purpose} stops before dispatch when the account changed`, async () => {
    const paths: string[] = [];
    const client = createAuthClient({
      fetch: async (path) => {
        paths.push(path);
        return Response.json({ identity: { ...identity, user_id: crypto.randomUUID() } });
      },
    });
    expect(await client.finishOAuth(command, signal)).toMatchObject({ ok: false });
    expect(paths).toEqual(["/api/v1/auth/session"]);
  });

  test(`a lost ${command.purpose} response blocks logout without replaying the mutation`, async () => {
    let allowCancel = false;
    const changes: string[] = [];
    const cancellations: string[] = [];
    let loggedOut = false;
    const client = createAuthClient({
      fetch: async (path, init) => {
        if (path.endsWith("/session")) return Response.json({ identity });
        if (path.endsWith("/abandon")) {
          cancellations.push(JSON.parse(String(init?.body)).operation_id);
          return new Response(null, { status: allowCancel ? 204 : 503 });
        }
        if (path.endsWith("/logout")) {
          loggedOut = true;
          return new Response(null, { status: 204 });
        }
        changes.push(new Headers(init?.headers).get("X-XCA-Auth-Operation") ?? "");
        throw new TypeError("reply lost");
      },
    });
    expect(await client.finishOAuth(command, signal)).toMatchObject({ ok: false });
    expect(client.getSnapshot().needsReconciliation).toBe(true);
    expect((await client.logout()).ok).toBe(false);
    expect(loggedOut).toBe(false);
    allowCancel = true;
    expect((await client.logout()).ok).toBe(true);
    expect(changes).toEqual([expect.stringMatching(/^[0-9a-f-]{36}$/)]);
    expect(cancellations).toEqual([...changes, ...changes]);
  });
}

test("a tab opened during a successful bind does not later abandon the completed link", async () => {
  const shared = new Map<string, string>();
  const storage = {
    getItem: (key: string) => shared.get(key) ?? null,
    setItem: (key: string, value: string) => void shared.set(key, value),
    removeItem: (key: string) => void shared.delete(key),
  };
  const arrived = Promise.withResolvers<void>();
  const reply = Promise.withResolvers<Response>();
  const first = createAuthClient({
    storage,
    fetch: async (path) => {
      if (path.endsWith("/session")) return Response.json({ identity });
      arrived.resolve();
      return reply.promise;
    },
  });
  const pending = first.finishOAuth(bind, signal);
  await arrived.promise;
  const calls: string[] = [];
  const second = createAuthClient({
    storage,
    fetch: async (path) => {
      calls.push(path);
      return path.endsWith("/session")
        ? Response.json({ identity })
        : new Response(null, { status: 204 });
    },
  });
  reply.resolve(new Response(null, { status: 204 }));
  expect((await pending).ok).toBe(true);
  expect((await second.logout()).ok).toBe(true);
  expect(calls).toEqual(["/api/v1/auth/session", "/api/v1/auth/logout"]);
});

test("a challenge-shaped response at the wrong status remains an uncertain write", async () => {
  const client = createAuthClient({
    fetch: async (path) =>
      path.endsWith("/session")
        ? Response.json({ identity })
        : Response.json({ error: { code: "step_up_required" } }, { status: 503 }),
  });
  expect(await client.finishOAuth(bind, signal)).toEqual({
    ok: false,
    code: "service_unavailable",
  });
  expect(client.getSnapshot().needsReconciliation).toBe(true);
});

test("a successful unlink revalidates the replacement session while the tab stays open", async () => {
  const observed = Promise.withResolvers<string | undefined>();
  let rotated = false;
  const client = createAuthClient({
    fetch: async (path) => {
      if (path.endsWith("/session"))
        return Response.json({
          identity: rotated ? { ...identity, label: "Reverified" } : identity,
        });
      rotated = true;
      return new Response(null, { status: 204 });
    },
  });
  client.subscribe(({ identity }) => {
    if (identity?.label === "Reverified") observed.resolve(identity.user_id);
  });
  expect((await client.finishOAuth(unbind, signal)).ok).toBe(true);
  expect(await observed.promise).toBe(userId);
});

test("bindings require both verified factor flags and the requested user", async () => {
  const verification = { passkey: true, totp: false };
  const status = { user_id: userId, enabled: false, binding: null, verification };
  const load = (value: object) =>
    getOAuthBindings(userId, signal, async () => Response.json(value));
  expect(await load(status)).toEqual({ ok: true, value: status });
  for (const invalid of [null, undefined, { totp: true }, { passkey: true, totp: "false" }])
    expect((await load({ ...status, verification: invalid })).ok).toBe(false);
  expect((await load({ ...status, user_id: bindingId })).ok).toBe(false);
});

test("disabled QQ remains unlinkable but bindings cannot switch providers or share IDs", async () => {
  const linked = {
    provider: "qq",
    id: bindingId,
    created_at: "2026-01-01T00:00:00Z",
    last_used_at: null,
  } as const;
  const status = {
    user_id: userId,
    enabled: true,
    binding: null,
    verification: { passkey: false, totp: true },
    qq: { enabled: false, binding: linked },
  };
  const load = (value: object) =>
    getOAuthBindings(userId, signal, async () => Response.json(value));
  expect(await load(status)).toEqual({ ok: true, value: status });
  for (const change of [
    { binding: linked },
    { binding: { ...linked, provider: "github" } },
    { qq: { enabled: true, binding: { ...linked, provider: "github" } } },
    { qq: { enabled: "true", binding: null } },
    { qq: { enabled: true, binding: { ...linked, created_at: "unknown" } } },
    { qq: { enabled: true } },
    { qq: null },
  ])
    expect((await load({ ...status, ...change })).ok).toBe(false);
});

test("finish and unbind distinguish the selected provider without changing GitHub payloads", async () => {
  for (const provider of ["github", "qq"] as const) {
    const extra = provider === "qq" ? { provider } : {};
    const requests: unknown[] = [];
    let guest = true;
    const client = createAuthClient({
      fetch: async (path, init) => {
        if (path.endsWith("/session")) return Response.json({ identity: guest ? null : identity });
        requests.push(JSON.parse(String(init?.body)));
        if (!guest) return new Response(null, { status: 204 });
        guest = false;
        return Response.json({ identity, oidc_request: "B".repeat(43) });
      },
    });
    expect(await client.finishOAuth({ purpose: "login", provider, handle }, signal)).toEqual({
      ok: true,
      value: { identity, oidc_request: "B".repeat(43) },
    });
    expect((await client.finishOAuth({ ...bind, provider }, signal)).ok).toBe(true);
    expect((await client.finishOAuth({ ...unbind, provider }, signal)).ok).toBe(true);
    expect(requests).toEqual([
      { purpose: "login", handle, ...extra },
      { purpose: "bind", handle, ...extra },
      { binding_id: bindingId, ...extra },
    ]);
  }
});

test("an intervening GitHub verification cannot redirect a QQ challenge to GitHub", async () => {
  const client = createAuthClient({ fetch: async () => Response.json({ identity }) });
  const paths: string[] = [];
  const flow_id = "F".repeat(43);
  const fetcher = async (path: string) => {
    paths.push(path);
    return path.endsWith("/options")
      ? Response.json(
          { flow_id, expires_at: new Date(Date.now() + 60_000).toISOString() },
          { status: 202 },
        )
      : new Response(null, { status: 204 });
  };
  const qq = new OAuthVerifier(client, userId, "qq", fetcher);
  expect(await qq.options("email", signal)).toMatchObject({ ok: true, value: { flow_id } });
  const github = new OAuthVerifier(client, userId, "github", fetcher);
  expect((await github.verify({ method: "totp", code: "654321" }, signal)).ok).toBe(true);
  expect((await qq.verify({ method: "email", flow_id, code: "012345" }, signal)).ok).toBe(true);
  expect(paths).toEqual([
    "/api/v1/auth/oauth/qq/step-up/options",
    "/api/v1/auth/oauth/github/step-up/verify",
    "/api/v1/auth/oauth/qq/step-up/verify",
  ]);
});

test("verification never dispatches against a different cookie owner", async () => {
  const client = createAuthClient({
    fetch: async () => Response.json({ identity: { ...identity, user_id: bindingId } }),
  });
  const requests: string[] = [];
  const verifier = new OAuthVerifier(client, userId, "github", async (path) => {
    requests.push(path);
    return new Response(null, { status: 204 });
  });
  expect((await verifier.options("email", signal)).ok).toBe(false);
  expect((await verifier.verify({ method: "totp", code: "123456" }, signal)).ok).toBe(false);
  expect(requests).toEqual([]);
});

test("a verification response cannot supply proof to JavaScript or silently resolve a failed ceremony", async () => {
  const client = createAuthClient({ fetch: async () => Response.json({ identity }) });
  const responses = [
    Response.json({ verified: true }),
    Response.json({ error: { code: "invalid_or_expired_step_up" } }, { status: 400 }),
    Response.json(
      { error: { code: "rate_limited" } },
      { status: 429, headers: { "Retry-After": "27" } },
    ),
  ];
  const verifier = new OAuthVerifier(client, userId, "github", async () => {
    const response = responses.shift();
    if (!response) throw new Error("Unexpected request");
    return response;
  });
  const proof = { method: "totp", code: "012345" } as const;
  expect(await verifier.verify(proof, signal)).toEqual({ ok: false, code: "service_unavailable" });
  expect(await verifier.verify(proof, signal)).toEqual({
    ok: false,
    code: "invalid_or_expired_step_up",
  });
  expect(await verifier.verify(proof, signal)).toEqual({
    ok: false,
    code: "rate_limited",
    retryAfterSeconds: 27,
  });
  expect(client.getSnapshot().needsReconciliation).toBe(false);
});

test("verification accepts only fresh email challenges and required-UV passkey options", async () => {
  const client = createAuthClient({ fetch: async () => Response.json({ identity }) });
  const flow_id = "B".repeat(43);
  const publicKey = { challenge: "YWJj", rpId: "localhost", userVerification: "required" };
  const options = (method: "email" | "passkey", body: object, status: number) =>
    new OAuthVerifier(client, userId, "github", async () =>
      Response.json(body, { status, headers: { "Retry-After": "30" } }),
    ).options(method, signal);
  expect(await options("passkey", { flow_id, publicKey }, 200)).toMatchObject({
    ok: true,
    value: { flow_id, publicKey },
  });
  for (const invalid of [
    { flow_id: "invalid", publicKey },
    { flow_id, publicKey: { ...publicKey, userVerification: "preferred" } },
    { flow_id, publicKey: { ...publicKey, userVerification: undefined } },
    { flow_id, publicKey: { ...publicKey, challenge: "bad!" } },
    { flow_id, publicKey: { ...publicKey, rpId: "" } },
  ])
    expect((await options("passkey", invalid, 200)).ok).toBe(false);
  const expires_at = new Date(Date.now() + 60_000).toISOString();
  expect(await options("email", { flow_id, expires_at }, 202)).toMatchObject({
    ok: true,
    value: { flow_id, expires_at, retryAfterSeconds: 30 },
  });
  expect((await options("email", { flow_id, expires_at: new Date(0).toISOString() }, 202)).ok).toBe(
    false,
  );
  expect((await options("email", { flow_id, expires_at }, 200)).ok).toBe(false);
});
