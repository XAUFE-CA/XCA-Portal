import { expect, test } from "bun:test";
import type { AuthClient } from "../../../auth/session/client";
import { InvitationLink } from "../../../auth/session/invitation-link";
import { createTerminalAuth } from "../../client-auth";
import { TerminalSession } from "../../core/session";
import type { AuthGateway, TerminalServices } from "../../core/types";
import { terminalCommands } from "../index";

function sessionWith(auth: AuthGateway): TerminalSession {
  const services: TerminalServices = {
    auth,
    getLocale: () => "en",
    navigate: () => undefined,
    getTheme: () => "system",
    setTheme: () => undefined,
    replayIntro: () => undefined,
  };
  const session = new TerminalSession(services);
  for (const command of terminalCommands) session.registry.register(command);
  return session;
}

const identity = {
  user_id: "4ebd5cc3-83e4-437f-92ab-505adaee1148",
  user: "member",
  label: "Private invitation label",
};
const failure = { ok: false, code: "service_unavailable" } as const;

function client(): AuthClient {
  return {
    canCoordinateWrites: async () => true,
    refreshIdentityAfterProfileUpdate: async () => undefined,
    notifySessionChange: () => undefined,
    getSnapshot: () => ({ status: "guest", identity: null, needsReconciliation: false }),
    codeRetryAfter: () => 0,
    subscribe: () => () => undefined,
    start: () => () => undefined,
    getSession: async () => ({ ok: true, value: null }),
    revalidateSession: async () => ({ ok: true, value: null }),
    requestCode: async () => ({
      ok: true,
      value: { flow_id: "flow", expires_at: new Date(Date.now() + 600_000).toISOString() },
    }),
    verifyCode: async () => ({ ok: true, value: identity }),
    verifyTotp: async () => ({ ok: true, value: identity }),
    verifyPasskey: async () => ({ ok: false, code: "service_unavailable" }),
    finishOAuth: async () => failure,
    coordinateSensitive: async <T>(task: () => Promise<T>) => ({
      ok: true,
      value: await task(),
    }),
    logout: async () => ({ ok: true, value: null }),
  };
}

async function tick() {
  for (let i = 0; i < 8; i++) await Promise.resolve();
}
function prompt(session: TerminalSession) {
  const interaction = session.interaction;
  if (interaction?.type !== "prompt") throw new Error("Expected prompt");
  return interaction;
}

function menu(session: TerminalSession) {
  const interaction = session.interaction;
  if (interaction?.type !== "menu") throw new Error("Expected menu");
  return interaction;
}

test("login keeps invitation and OTP out of transcript, history, draft and completion", async () => {
  const api = client();
  const invitations: (string | undefined)[] = [];
  const request = api.requestCode;
  api.requestCode = (input, signal) => {
    invitations.push(input.invitation);
    return request(input, signal);
  };
  api.verifyCode = async ({ code }) =>
    code === "123456"
      ? { ok: true, value: identity }
      : { ok: false, code: "invalid_or_expired_code" };
  const session = sessionWith(createTerminalAuth(api));
  const work = session.execute("login");
  await tick();
  menu(session).select("invitation");
  await tick();
  prompt(session).submit("member@example.test");
  await tick();
  expect(prompt(session).kind).toBe("secret");
  prompt(session).submit("private-invitation");
  await tick();
  prompt(session).submit("654321");
  await tick();
  expect(prompt(session).kind).toBe("otp");
  expect(prompt(session).error).toContain("invalid or expired");
  prompt(session).submit("123456");
  await work;
  expect(invitations).toEqual(["private-invitation"]);
  expect(session.identity().user).toBe("member");
  const visible = JSON.stringify([session.entries, session.history]);
  expect(visible).not.toContain("private-invitation");
  expect(visible).not.toContain("654321");
  expect(visible).not.toContain("123456");
  expect(visible).not.toContain("member@example.test");
  expect(session.history).toEqual(["login"]);
  expect(session.draft).toBe("");
  expect(session.complete("log")).not.toContain("login");
});

test("authenticator login never sends email or saves the address or code", async () => {
  const api = client();
  const requests: unknown[] = [];
  api.requestCode = async () => {
    requests.push("email");
    return failure;
  };
  api.verifyTotp = async (input) => {
    requests.push(input);
    return { ok: true, value: identity };
  };
  const session = sessionWith(createTerminalAuth(api));
  const login = session.execute("login");
  await tick();
  const methods = menu(session);
  expect(methods.items.find((item) => item.id === "totp")?.label).toContain("TOTP");
  methods.select("totp");
  await tick();
  expect(prompt(session).kind).toBe("email");
  prompt(session).submit(" member@example.test ");
  await tick();
  expect(requests).toEqual([]);
  expect(prompt(session).kind).toBe("otp");
  prompt(session).submit("012345");
  await login;
  expect(requests).toEqual([{ email: "member@example.test", code: "012345" }]);
  expect(session.identity().user).toBe("member");
  const visible = JSON.stringify([session.draft, session.entries, session.history]);
  expect(visible).not.toContain("012345");
  expect(visible).not.toContain("member@example.test");
  expect(visible).not.toContain("by email");
});

test("invalid TOTP waits for a fresh code with the same email, without sending mail", async () => {
  const api = client();
  const requests: unknown[] = [];
  api.requestCode = async () => {
    requests.push("email");
    return failure;
  };
  api.verifyTotp = async (input) => {
    requests.push(input);
    return input.code === "012345"
      ? { ok: true, value: identity }
      : { ok: false, code: "invalid_or_expired_code" };
  };
  const session = sessionWith(createTerminalAuth(api));
  const login = session.execute("login");
  await tick();
  menu(session).select("totp");
  await tick();
  prompt(session).submit("member@example.test");
  await tick();
  prompt(session).submit("123456");
  await tick();
  expect(prompt(session).error).toContain("invalid or expired");
  expect(session.identity().user).toBe("guest");
  expect(requests).toEqual([{ email: "member@example.test", code: "123456" }]);
  prompt(session).submit("012345");
  await login;
  expect(requests).toEqual([
    { email: "member@example.test", code: "123456" },
    { email: "member@example.test", code: "012345" },
  ]);
  expect(session.identity().user).toBe("member");
});

test("a pending invitation cannot be consumed by an OAuth login shortcut", async () => {
  const link = new InvitationLink("a".repeat(43));
  const session = sessionWith(
    createTerminalAuth(
      client(),
      () => link,
      undefined,
      () => "qq",
    ),
  );
  const login = session.execute("login");
  await tick();
  expect(prompt(session).kind).toBe("email");
  session.cancel();
  await login;
  expect(link.pending).toBe(false);
  expect(session.identity().user).toBe("guest");
});

test("a link asks for the invited email directly and only sends after confirmation", async () => {
  const api = client();
  const token = "a".repeat(43);
  const link = new InvitationLink(token);
  const requests: unknown[] = [];
  const request = api.requestCode;
  api.requestCode = (input, signal) => {
    requests.push(input);
    return request(input, signal);
  };
  const session = sessionWith(createTerminalAuth(api, () => link));
  const login = session.execute("login");
  await tick();
  expect(prompt(session).kind).toBe("email");
  expect(requests).toEqual([]);
  prompt(session).submit(" member@example.test ");
  await tick();
  expect(requests).toEqual([{ email: "member@example.test", invitation: token }]);
  expect(link.pending).toBe(false);
  expect(prompt(session).kind).toBe("otp");
  prompt(session).submit("123456");
  await login;
  expect(session.identity().user).toBe("member");
  expect(JSON.stringify([session.draft, session.history, session.entries])).not.toContain(token);
  expect(session.history).toEqual(["login"]);
});

test("a mistyped activation code can be corrected without requesting another email", async () => {
  const api = client();
  const flows: string[] = [];
  api.verifyCode = async ({ flow_id, code }) => {
    flows.push(flow_id);
    return code === "123456"
      ? { ok: true, value: identity }
      : { ok: false, code: "invalid_or_expired_code" };
  };
  const link = new InvitationLink("a".repeat(43));
  const session = sessionWith(createTerminalAuth(api, () => link));
  const login = session.execute("login");
  await tick();
  prompt(session).submit("member@example.test");
  await tick();
  prompt(session).submit("654321");
  await tick();
  expect(prompt(session).kind).toBe("otp");
  expect(prompt(session).error).toContain("invalid or expired");
  expect(session.identity().user).toBe("guest");
  prompt(session).submit("123456");
  await login;
  expect(flows).toEqual(["flow", "flow"]);
  expect(session.identity().user).toBe("member");
  expect(JSON.stringify([session.entries, session.history])).not.toContain("654321");
});

test("cancelling either step of linked activation restores manual invitation entry", async () => {
  for (const step of ["email", "otp"] as const) {
    const api = client();
    const link = new InvitationLink("a".repeat(43));
    const session = sessionWith(createTerminalAuth(api, () => link));
    const login = session.execute("login");
    await tick();
    if (step === "otp") {
      prompt(session).submit("member@example.test");
      await tick();
    }
    expect(prompt(session).kind).toBe(step);
    session.cancel();
    await login;
    expect(link.pending).toBe(false);
    const retry = session.execute("login");
    await tick();
    menu(session).select("invitation");
    await tick();
    prompt(session).submit("member@example.test");
    await tick();
    expect(prompt(session).kind).toBe("secret");
    session.cancel();
    await retry;
  }
});

test("cancellation clears a link even before the session check settles", async () => {
  const api = client();
  const pending = Promise.withResolvers<{ ok: true; value: null }>();
  api.getSession = () => pending.promise;
  const link = new InvitationLink("a".repeat(43));
  const session = sessionWith(createTerminalAuth(api, () => link));
  const login = session.execute("login");
  session.cancel();
  expect(link.take()).toBeUndefined();
  pending.resolve({ ok: true, value: null });
  await login;
  expect(session.interaction).toBeNull();
});

test("invalidating a link at the email prompt never sends OTP or takes a replacement", async () => {
  const api = client();
  let requests = 0;
  api.requestCode = async () => {
    requests++;
    return failure;
  };
  let current = new InvitationLink("a".repeat(43));
  const session = sessionWith(createTerminalAuth(api, () => current));
  const login = session.execute("login");
  await tick();
  current.clear();
  current = new InvitationLink("b".repeat(43));
  prompt(session).submit("member@example.test");
  await login;
  expect(requests).toBe(0);
  expect(current.pending).toBe(true);
  api.logout = async () => failure;
  await session.execute("logout");
  expect(current.pending).toBe(false);
});

test("login records only its canonical name, never supplied arguments", async () => {
  const session = sessionWith(createTerminalAuth(client()));
  await session.execute("login never-store-this");
  expect(session.history).toEqual([]);
  expect(session.entries.some((entry) => entry.type === "command")).toBe(false);
  expect(JSON.stringify(session.entries)).not.toContain("never-store-this");

  const work = session.execute("LOGIN");
  session.cancel();
  await work;
  expect(session.history).toEqual(["login"]);
  await session.execute("xca history");
  expect(JSON.stringify(session.entries)).toContain("login");
});

test("failed identity queries and logout preserve identity; confirmed guest clears it", async () => {
  const api = client();
  api.getSession = async () => ({ ok: true, value: identity });
  const session = sessionWith(createTerminalAuth(api));
  await session.execute("whoami");
  expect(session.identity().user).toBe("member");
  expect(session.entries.at(-1)).toMatchObject({ type: "line", text: "member" });
  api.getSession = async () => failure;
  await session.execute("whoami");
  expect(session.identity().user).toBe("member");
  expect(JSON.stringify(session.entries)).toContain("Authentication service is unavailable");
  api.logout = async () => failure;
  await session.execute("logout");
  expect(session.identity().user).toBe("member");
  api.getSession = async () => ({ ok: true, value: null });
  await session.execute("whoami");
  expect(session.identity().user).toBe("guest");
  expect(JSON.stringify(session.entries)).not.toContain("member");
});

test("a remote account switch drops private results and prompt identities, not public output", async () => {
  const api = client();
  api.getSession = async () => ({ ok: true, value: identity });
  const session = sessionWith(createTerminalAuth(api));
  session.syncIdentity(identity);
  await session.execute("echo public-message");
  await session.execute("login");
  await session.execute("whoami");
  session.syncIdentity({ ...identity });
  expect(JSON.stringify(session.entries)).toContain("Already signed in as @member.");
  const pending = session.execute("id");
  session.syncIdentity({ user_id: "another", user: identity.user });
  await pending;
  expect(JSON.stringify(session.entries)).not.toContain("member");
  expect(JSON.stringify(session.entries)).toContain("public-message");
  expect(session.history).toContain("whoami");
});

test("email corrections reuse one challenge and a repeated login does not repeat the welcome", async () => {
  const api = client();
  let sent = 0;
  const attempts: string[] = [];
  api.requestCode = async () => ({
    ok: true,
    value: { flow_id: `flow-${++sent}`, expires_at: new Date(Date.now() + 600_000).toISOString() },
  });
  api.verifyCode = async ({ code, flow_id }) => {
    attempts.push(flow_id);
    return code === "012345"
      ? { ok: true, value: identity }
      : { ok: false, code: "invalid_or_expired_code" };
  };
  const session = sessionWith(createTerminalAuth(api));
  const work = session.execute("login");
  await tick();
  menu(session).select("existing");
  await tick();
  prompt(session).submit("member@example.test");
  await tick();
  prompt(session).submit("123456");
  await tick();
  expect(prompt(session).error).toContain("invalid or expired");
  expect(session.identity().user).toBe("guest");
  expect(attempts).toEqual(["flow-1"]);
  prompt(session).submit("012345");
  await work;
  expect(sent).toBe(1);
  expect(attempts).toEqual(["flow-1", "flow-1"]);
  expect(session.history).toEqual(["login"]);
  expect(session.identity().user).toBe("member");
  api.getSession = async () => ({ ok: true, value: identity });
  const beforeLogin = session.entries.length;
  await session.execute("login");
  expect(session.interaction).toBeNull();
  expect(session.history).toEqual(["login", "login"]);
  expect(session.entries.slice(beforeLogin)).toMatchObject([
    { type: "command", source: "login", prompt: { user: "member" } },
    { type: "line", text: "Already signed in as @member." },
    { type: "line", text: "To switch accounts, run logout, then login." },
  ]);
  expect(sent).toBe(1);
  expect(session.persistedEntries()).toMatchObject([
    { type: "command", source: "login" },
    { type: "command", source: "login" },
  ]);
  expect(JSON.stringify(session.entries).match(/Welcome, member/g)?.length).toBe(1);
  expect(JSON.stringify(session.entries)).not.toContain(identity.label);
  await session.execute("echo public-message");
  await session.execute("logout");
  expect(session.identity().user).toBe("guest");
  expect(session.entries).toMatchObject([
    { type: "command", source: "login" },
    { type: "command", source: "login" },
    { type: "command", source: "echo public-message" },
    { type: "line", text: "public-message" },
    { type: "command", source: "logout" },
    { type: "line", tone: "success" },
  ]);
  expect(JSON.stringify(session.entries)).not.toContain("member");
});

test("email verification stops on expiry, exhaustion, rate limits and uncertain results", async () => {
  for (const reason of ["expired", "exhausted", "rate_limited", "service_unavailable"] as const) {
    const api = client();
    if (reason === "expired")
      api.requestCode = async () => ({
        ok: true,
        value: { flow_id: "expired", expires_at: new Date(0).toISOString() },
      });
    api.verifyCode = async () => ({
      ok: false,
      code: reason === "expired" || reason === "exhausted" ? "invalid_or_expired_code" : reason,
    });
    const session = sessionWith(createTerminalAuth(api));
    const login = session.execute("login");
    await tick();
    menu(session).select("existing");
    await tick();
    prompt(session).submit("member@example.test");
    await tick();
    for (let i = 0; i < (reason === "exhausted" ? 5 : 1); i++) {
      expect(prompt(session).kind).toBe("otp");
      prompt(session).submit("123456");
      await tick();
    }
    expect(session.interaction).toBeNull();
    await login;
    expect(session.identity().user).toBe("guest");
    expect(session.entries.at(-1)).toMatchObject({ type: "line", tone: "error" });
  }
});

test("a newer identity notification is not overwritten by an older query", async () => {
  const api = client();
  const pending = Promise.withResolvers<{ ok: true; value: typeof identity }>();
  api.getSession = () => pending.promise;
  const session = sessionWith(createTerminalAuth(api));
  const work = session.execute("whoami");
  session.syncIdentity({ user_id: "another", user: "newer" });
  pending.resolve({ ok: true, value: identity });
  await work;
  expect(session.identity().user).toBe("newer");
});

test("cancelling login prevents a late response from changing identity", async () => {
  const api = client();
  const pending = Promise.withResolvers<{ ok: true; value: typeof identity }>();
  api.verifyCode = () => pending.promise;
  const session = sessionWith(createTerminalAuth(api));
  const work = session.execute("login");
  await tick();
  menu(session).select("existing");
  await tick();
  prompt(session).submit("member@example.test");
  await tick();
  prompt(session).submit("123456");
  await tick();
  session.cancel();
  await work;
  pending.resolve({ ok: true, value: identity });
  await tick();
  expect(session.identity().user).toBe("guest");
  expect(JSON.stringify(session.entries)).not.toContain("Welcome, member");
});

test("ordinary, login and OTP deadlines interrupt their respective work", async () => {
  const original = globalThis.setTimeout;
  const timers: { delay: number; fire: () => void }[] = [];
  globalThis.setTimeout = ((callback: () => void, delay: number) => {
    timers.push({ delay, fire: callback });
    return 0;
  }) as typeof setTimeout;
  try {
    const session = sessionWith(createTerminalAuth(client()));
    session.registry.register({
      name: "slow",
      summary: "",
      usage: "slow",
      execute: () => Promise.withResolvers<undefined>().promise,
    });
    const slow = session.execute("slow");
    expect(timers.at(-1)?.delay).toBe(30_000);
    timers.at(-1)?.fire();
    await slow;
    const login = session.execute("login");
    expect(timers.at(-1)?.delay).toBe(12 * 60_000);
    await tick();
    menu(session).select("existing");
    await tick();
    prompt(session).submit("member@example.test");
    await tick();
    expect(timers.at(-1)?.delay).toBe(8 * 60_000);
    timers.at(-1)?.fire();
    await login;
    expect(session.running).toBe(false);
    expect(session.interaction).toBeNull();
    const expiredLogin = session.execute("login");
    expect(timers.at(-1)?.delay).toBe(12 * 60_000);
    timers.at(-1)?.fire();
    await expiredLogin;
    expect(session.interaction).toBeNull();
  } finally {
    globalThis.setTimeout = original;
  }
});

test("unavailable write coordination keeps terminal identity reads available without starting login", async () => {
  const api = client();
  api.canCoordinateWrites = async () => false;
  api.requestCode = async () => {
    throw new Error("OTP must not be sent");
  };
  const session = sessionWith(createTerminalAuth(api));
  await session.execute("login");
  expect(session.interaction).toBeNull();
  expect(JSON.stringify(session.entries)).toContain(
    "cannot safely coordinate account changes between tabs",
  );
  api.getSession = async () => ({ ok: true, value: identity });
  await session.execute("whoami");
  expect(session.identity().user).toBe("member");
});
