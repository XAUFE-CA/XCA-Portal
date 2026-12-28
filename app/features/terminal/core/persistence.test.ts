import { expect, test } from "bun:test";
import { registerVirtualFiles } from "../client-session";
import { terminalCommands } from "../commands";
import { attachTranscriptStorage } from "./persistence";
import { TerminalSession } from "./session";

function memoryStorage() {
  let raw: string | null = null;
  return {
    getItem: () => raw,
    setItem: (_key: string, value: string) => {
      raw = value;
    },
  };
}

function terminal(storage: ReturnType<typeof memoryStorage>) {
  const session = new TerminalSession({
    getTheme: () => "system",
    navigate: () => undefined,
    setTheme: () => undefined,
    replayIntro: () => undefined,
  });
  for (const command of terminalCommands) session.registry.register(command);
  registerVirtualFiles(session);
  session.resetWelcome();
  attachTranscriptStorage(session, storage);
  return session;
}

test("restores normal output, history, directory and background without running past commands", async () => {
  const storage = memoryStorage();
  const initial = terminal(storage);
  await initial.execute("echo refresh-marker");
  await initial.execute("cd /etc");
  await initial.execute("xca background canvas");
  initial.draft = "unsent draft";
  await Promise.resolve();

  const restored = terminal(storage);
  const content = (session: TerminalSession) => session.entries.map(({ id: _id, ...row }) => row);
  expect(content(restored)).toEqual(content(initial));
  expect(restored.history).toEqual(initial.history);
  expect(restored.workspace.cwd).toBe("/etc");
  expect(restored.appearance.background).toBe("canvas");
  expect(restored.draft).toBe("");
  expect(restored.running).toBe(false);
  await restored.execute("pwd");
  const ids = restored.entries.map(({ id }) => id);
  expect(new Set(ids).size).toBe(ids.length);
});

test("never persists a sensitive interaction, its output, or current authentication", async () => {
  const storage = memoryStorage();
  const initial = terminal(storage);
  initial.registry.register({
    name: "sensitive-test",
    summary: "",
    usage: "sensitive-test",
    sensitive: true,
    execute: async (_, ctx) => {
      const value = await ctx.ask({ kind: "secret", label: "Test secret" });
      ctx.setIdentity({ user_id: "first", user: "test-identity" });
      return [{ type: "line", text: value, tone: "normal" }];
    },
  });
  const pending = initial.execute("sensitive-test");
  const prompt = initial.interaction;
  expect(prompt?.type).toBe("prompt");
  if (prompt?.type === "prompt") prompt.submit("not-for-storage");
  await pending;
  expect(initial.entries.some((row) => row.type === "line" && row.text === "not-for-storage")).toBe(
    true,
  );
  const restored = terminal(storage);
  expect(JSON.stringify(restored.entries)).not.toContain("not-for-storage");
  expect(restored.history).toEqual([]);
  expect(restored.identity().user).toBe("guest");
});

test("retains ordinary commands without storing the signed-in prompt or identity output", async () => {
  const storage = memoryStorage();
  const initial = terminal(storage);
  initial.syncIdentity({ user_id: "first", user: "private-user" });
  await initial.execute("whoami");
  await initial.execute("id");
  await initial.execute("env");
  await initial.execute("printenv USER");
  await initial.execute("echo public-message");
  const raw = storage.getItem();
  expect(raw).not.toContain("private-user");
  expect(raw).not.toContain('"user_id"');
  const restored = terminal(storage);
  expect(restored.history).toContain("whoami");
  expect(JSON.stringify(restored.entries)).toContain("public-message");
});

test("restores a bare login without replaying authentication or saving arguments", async () => {
  const storage = memoryStorage();
  const initial = terminal(storage);
  initial.syncIdentity({ user_id: "first", user: "private-user" });
  await initial.execute("login private-argument");
  await initial.execute("login");

  expect(storage.getItem()).not.toContain("private-argument");
  expect(storage.getItem()).not.toContain("private-user");
  const restored = terminal(storage);
  expect(restored.history).toEqual(["login"]);
  expect(restored.entries.filter((entry) => entry.type === "command")).toMatchObject([
    { source: "login", prompt: { user: "guest" } },
  ]);
  expect(restored.interaction).toBeNull();
  expect(restored.running).toBe(false);
});

test("rejected input remains editable across refresh without exposing authentication arguments", async () => {
  const storage = memoryStorage();
  const session = terminal(storage);
  const rejected = ['echo "hello', "echo unfinished\\", "ls | grep test", "echo hi && clear"];
  for (const source of rejected) {
    await session.execute(source);
    expect(session.status).toBe(2);
    expect(session.entries.slice(-2)).toMatchObject([
      { type: "command", source },
      { type: "line", tone: "error" },
    ]);
  }
  for (const source of [
    'LOGIN "private-argument',
    "lo\\gin private-argument | cat",
    "echo public && 'lo'gin private-argument",
    '"login private-argument',
  ]) {
    await session.execute(source);
    expect(session.status).toBe(2);
  }
  expect(JSON.stringify(session.entries)).not.toContain("private-argument");
  expect(session.history).toEqual(rejected);
  expect(storage.getItem()).not.toContain("private-argument");
  const restored = terminal(storage);
  expect(restored.history).toEqual(rejected);
  const commands = restored.entries.filter((entry) => entry.type === "command");
  expect(commands.map((entry) => entry.source)).toEqual(rejected);
});

test("preserves deliberate clear; corrupt storage falls back to the welcome", async () => {
  const storage = memoryStorage();
  const initial = terminal(storage);
  await initial.execute("echo disposable-marker");
  await initial.execute("clear");
  expect(terminal(storage).entries).toEqual([]);
  storage.setItem("", "{invalid");
  const fallback = terminal(storage);
  expect(fallback.entries.some((entry) => entry.type === "banner")).toBe(true);
  await fallback.execute("echo new-marker");
  expect(JSON.stringify(terminal(storage).entries)).toContain("new-marker");
});
