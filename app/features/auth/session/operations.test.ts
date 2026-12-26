import { expect, it } from "bun:test";
import { createAuthClient } from "./client";

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status });
}
function deferred<T>() {
  return Promise.withResolvers<T>();
}

it("does not log out the new subject when reauthentication was prepared for another account", async () => {
  const current = { user_id: crypto.randomUUID(), user: "member", label: "Member" };
  let posts = 0;
  const auth = createAuthClient({
    fetch: async (url) => {
      if (url.endsWith("/session")) return json({ identity: current });
      posts++;
      return new Response(null, { status: 204 });
    },
  });
  expect((await auth.logout(undefined, crypto.randomUUID())).ok).toBe(false);
  expect(posts).toBe(0);
  expect(auth.getSnapshot().identity?.user_id).toBe(current.user_id);
});

it("verifies TOTP without requesting mail and honors retry-after without replaying the code", async () => {
  const identity = { user_id: crypto.randomUUID(), user: "member", label: "Member" };
  const input = { email: "member@example.invalid", code: "012345" };
  const requests: { path: string; body: unknown; operation: string | null }[] = [];
  const client = createAuthClient({
    fetch: async (path, init) => {
      requests.push({
        path,
        body: JSON.parse(String(init?.body)),
        operation: new Headers(init?.headers).get("X-XCA-Auth-Operation"),
      });
      if (requests.length === 1) {
        return Response.json(
          { error: { code: "rate_limited" } },
          { status: 429, headers: { "Retry-After": "30" } },
        );
      }
      return json({ identity });
    },
  });
  expect(await client.verifyTotp(input)).toEqual({
    ok: false,
    code: "rate_limited",
    retryAfterSeconds: 30,
  });
  expect(requests).toHaveLength(1);
  expect(client.getSnapshot()).toMatchObject({ identity: null, needsReconciliation: false });
  const next = { ...input, code: "654321" };
  expect(await client.verifyTotp(next)).toEqual({ ok: true, value: identity });
  expect(client.getSnapshot()).toEqual({
    status: "authenticated",
    identity,
    needsReconciliation: false,
  });
  const path = "/api/v1/auth/totp/login";
  const operation = expect.stringMatching(/^[0-9a-f-]{36}$/);
  expect(requests).toEqual([
    { path, body: input, operation },
    { path, body: next, operation },
  ]);
  expect(requests[0]?.operation).not.toBe(requests[1]?.operation);
});

it("blocks later writes until a durable cancel barrier succeeds across a client restart", async () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
  const first = createAuthClient({
    storage,
    fetch: async (url) => {
      if (url.endsWith("/verify")) throw new TypeError("lost response");
      return json({ identity: null });
    },
  });
  expect(await first.verifyCode({ flow_id: "flow", code: "012345" })).toEqual({
    ok: false,
    code: "service_unavailable",
  });
  const pending = values.get("xca-auth-operation-v1");
  expect(pending).toMatch(/^[0-9a-f-]{36}$/);

  const barrier = deferred<Response>();
  const paths: string[] = [];
  const restored = createAuthClient({
    storage,
    fetch: async (path, init) => {
      paths.push(path);
      if (path.endsWith("/abandon")) {
        expect(JSON.parse(String(init?.body)).operation_id).toBe(pending);
        return barrier.promise;
      }
      if (path.endsWith("/session")) return json({ identity: null });
      if (path.endsWith("/logout")) return new Response(null, { status: 204 });
      throw new Error("Unexpected request");
    },
  });
  expect(restored.getSnapshot().needsReconciliation).toBe(true);
  const operation = restored.logout();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(paths).toEqual(["/api/v1/auth/operations/abandon"]);
  barrier.resolve(new Response(null, { status: 204 }));
  expect(await operation).toEqual({ ok: true, value: null });
  expect(paths).toEqual([
    "/api/v1/auth/operations/abandon",
    "/api/v1/auth/session",
    "/api/v1/auth/logout",
  ]);
  expect(values.has("xca-auth-operation-v1")).toBe(false);
  expect(restored.getSnapshot().needsReconciliation).toBe(false);
});

it("does not perform a newer write if the cancellation barrier fails", async () => {
  const storage = new Map<string, string>([
    ["xca-auth-operation-v1", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"],
  ]);
  const calls: string[] = [];
  const client = createAuthClient({
    storage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => {
        storage.set(key, value);
      },
      removeItem: (key) => {
        storage.delete(key);
      },
    },
    fetch: async (path) => {
      calls.push(path);
      return json({ error: { code: "service_unavailable" } }, 503);
    },
  });
  expect(await client.verifyCode({ flow_id: "new", code: "123456" })).toEqual({
    ok: false,
    code: "service_unavailable",
  });
  expect(await client.verifyTotp({ email: "member@example.invalid", code: "123456" })).toEqual({
    ok: false,
    code: "service_unavailable",
  });
  expect(calls).toEqual(["/api/v1/auth/operations/abandon", "/api/v1/auth/operations/abandon"]);
  expect(storage.has("xca-auth-operation-v1")).toBe(true);
});

it("serializes two browser tabs and fences an aborted earlier verification", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
  let previous = Promise.resolve();
  const locks = {
    request: (
      _name: string,
      options: LockOptions | ((lock: Lock) => Promise<unknown>),
      callback?: (lock: Lock) => Promise<unknown>,
    ) => {
      const task = typeof options === "function" ? options : callback;
      if (!task) throw new Error("Missing lock callback");
      const before = previous;
      const freed = deferred<void>();
      previous = freed.promise;
      return before.then(async () => {
        try {
          return await task({ name: _name, mode: "exclusive" });
        } finally {
          freed.resolve();
        }
      });
    },
  };
  Object.defineProperty(globalThis, "window", {
    value: { navigator: { locks }, localStorage: storage },
    configurable: true,
  });
  try {
    const dispatched = deferred<void>();
    const first = createAuthClient({
      fetch: async (url, init) => {
        if (url.endsWith("/verify")) {
          dispatched.resolve();
          return await new Promise<Response>((_, reject) => {
            init?.signal?.addEventListener(
              "abort",
              () => {
                reject(new DOMException("Aborted", "AbortError"));
              },
              { once: true },
            );
          });
        }
        return json({ identity: null });
      },
    });
    const controller = new AbortController();
    const earlier = first.verifyCode({ flow_id: "first", code: "012345" }, controller.signal);
    await dispatched.promise;
    const barrier = deferred<Response>();
    const arrived = deferred<void>();
    const calls: string[] = [];
    const second = createAuthClient({
      fetch: async (url) => {
        calls.push(url);
        if (url.endsWith("/abandon")) {
          arrived.resolve();
          return barrier.promise;
        }
        if (url.endsWith("/session")) return json({ identity: null });
        if (url.endsWith("/logout")) return new Response(null, { status: 204 });
        throw new Error("Unexpected URL");
      },
    });
    const later = second.logout();
    await Promise.resolve();
    expect(calls).toEqual([]);
    controller.abort();
    await expect(earlier).rejects.toMatchObject({ name: "AbortError" });
    await arrived.promise;
    expect(calls).toEqual(["/api/v1/auth/operations/abandon"]);
    barrier.resolve(new Response(null, { status: 204 }));
    expect(await later).toEqual({ ok: true, value: null });
    expect(calls).toEqual([
      "/api/v1/auth/operations/abandon",
      "/api/v1/auth/session",
      "/api/v1/auth/logout",
    ]);
    expect(values.has("xca-auth-operation-v1")).toBe(false);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "window", descriptor);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
