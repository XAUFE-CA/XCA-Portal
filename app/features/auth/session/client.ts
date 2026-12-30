import type { components } from "../../../../backend/api/openapi.generated";
import { DisplaySession } from "./display-session";
import {
  type GitHubChange,
  type GitHubCompletion,
  type GitHubFailure,
  type GitHubResult,
  githubOperation,
} from "./github";
import {
  type AcceptedCode,
  type AuthFailure,
  type AuthIdentity,
  type AuthResult,
  codeFailure,
  type Fetcher,
  failure,
  type HttpResponse,
  type PasskeyAuthResult,
  passkeyFailure,
  send,
  sendCode,
  sessionFrom,
} from "./http";
import { type SessionRead, SessionReads } from "./session-reads";
import { startTabSync, type TabSync } from "./tab-sync";
import type { AuthClient, AuthClientOptions, AuthSnapshot } from "./types";
import { OperationBarrier, WriteCoordinator } from "./write-coordination";

export type { AuthIdentity, AuthResult, PasskeyAuthResult } from "./http";
export type { AuthClient, AuthClientOptions, AuthSnapshot } from "./types";

class BrowserAuthClient implements AuthClient {
  private snapshot: AuthSnapshot = {
    status: "unknown",
    identity: null,
    needsReconciliation: false,
  };
  private readonly listeners = new Set<(snapshot: AuthSnapshot) => void>();
  private readonly reads = new SessionReads((version, signal) => this.readSession(version, signal));
  private readonly displaySession = new DisplaySession();
  private profileRevision = 0;
  private pendingWrite = false;
  private pendingCode = false;
  private readonly writes = new WriteCoordinator();
  private codeDeadline: { email: string; until: number } | undefined;
  // An interrupted write may commit after any single session query.
  // 中断的写入可能在任意一次会话查询后提交。
  private uncertainWrite = false;
  private readonly barrier: OperationBarrier;
  private users = 0;
  private lifecycle: AbortController | undefined;
  private suspended = false;
  private tabSync: TabSync | undefined;
  private readonly fetcher: Fetcher;
  private readonly timeoutMs: number;
  private readonly browserWindow: AuthClientOptions["window"];
  private readonly browserDocument: AuthClientOptions["document"];
  private readonly createChannel: AuthClientOptions["createChannel"];

  constructor(options: AuthClientOptions) {
    this.fetcher = options.fetch ?? ((input, init) => fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.browserWindow = options.window ?? (typeof window === "undefined" ? undefined : window);
    this.browserDocument =
      options.document ?? (typeof document === "undefined" ? undefined : document);
    this.barrier = new OperationBarrier(options.storage);
    this.uncertainWrite = this.snapshot.needsReconciliation = this.barrier.pending;
    this.createChannel =
      options.createChannel ??
      (this.browserWindow && typeof BroadcastChannel !== "undefined"
        ? () => new BroadcastChannel("xca-auth")
        : undefined);
  }

  getSnapshot(): AuthSnapshot {
    return {
      ...this.snapshot,
      needsReconciliation: this.pendingWrite || this.snapshot.needsReconciliation,
      identity: this.snapshot.identity && { ...this.snapshot.identity },
    };
  }

  subscribe(listener: (snapshot: AuthSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private update(patch?: Partial<AuthSnapshot>): void {
    if (patch) this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener(this.getSnapshot());
  }

  private refresh = (shared = false): void => {
    if (this.suspended) return;
    const task = shared ? this.revalidateSession() : this.getSession(this.lifecycle?.signal);
    void task.catch((error: unknown) => {
      if (!(error instanceof DOMException && error.name === "AbortError")) throw error;
    });
  };
  revalidateSession(): SessionRead {
    return this.reads.start(this.lifecycle?.signal, true);
  }
  private checkForeground = (): void => this.refresh(true);

  private visible = (): void => {
    if (this.browserDocument?.visibilityState === "visible") this.checkForeground();
  };
  private reconcileTab = (uncertain: boolean, profileChanged?: boolean): void => {
    if (profileChanged) this.profileRevision += 1;
    else {
      this.uncertainWrite ||= uncertain;
      this.update({ needsReconciliation: true });
    }
    this.refresh();
  };

  start(): () => void {
    this.users += 1;
    if (this.users === 1) {
      this.suspended = false;
      this.lifecycle = new AbortController();
      this.browserWindow?.addEventListener("focus", this.checkForeground);
      this.browserDocument?.addEventListener("visibilitychange", this.visible);
      this.tabSync = startTabSync(
        this.createChannel,
        this.browserWindow,
        this.barrier.storage,
        this.reconcileTab,
      );
      this.refresh();
    }
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      this.users -= 1;
      if (this.users === 0) {
        this.suspended = true;
        this.reads.invalidate();
        this.lifecycle?.abort();
        this.lifecycle = undefined;
        this.browserWindow?.removeEventListener("focus", this.checkForeground);
        this.browserDocument?.removeEventListener("visibilitychange", this.visible);
        this.tabSync?.stop();
        this.tabSync = undefined;
      }
    };
  }

  async getSessionForDisplay(signal?: AbortSignal): Promise<AuthResult<AuthIdentity | null>> {
    return this.displaySession.read(this.reads.version, this.getSnapshot(), signal, () =>
      this.getSession(signal),
    );
  }

  getSession(signal?: AbortSignal): SessionRead {
    if (signal?.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
    return this.reads.start(signal);
  }

  private async readSession(version: number, signal?: AbortSignal): SessionRead {
    const previousStatus = this.snapshot.status;
    if (
      previousStatus === "unknown" ||
      previousStatus === "error" ||
      this.snapshot.needsReconciliation
    )
      this.update({ status: "checking" });
    let response: HttpResponse;
    try {
      response = await send(
        this.fetcher,
        "/api/v1/auth/session",
        undefined,
        signal,
        this.timeoutMs,
      );
    } catch (error) {
      this.reads.received(version);
      if (version === this.reads.version)
        this.update({ status: previousStatus === "checking" ? "unknown" : previousStatus });
      throw error;
    }
    this.reads.received(version);
    if (version !== this.reads.version || this.pendingWrite)
      return { ok: false, code: "service_unavailable" };
    const identity = sessionFrom(response);
    if (identity !== undefined) {
      this.displaySession.confirmed(version);
      this.update({
        status: identity ? "authenticated" : "guest",
        identity,
        needsReconciliation: this.uncertainWrite,
        ...(this.profileRevision ? { profileRevision: this.profileRevision } : {}),
      });
      return { ok: true, value: identity };
    }
    this.update({ status: "error" });
    const result = failure(response, "session");
    this.displaySession.rejected(result);
    return result;
  }

  notifyPasskeyInventory(): void {
    this.tabSync?.notifyPasskeyInventory();
  }

  async refreshIdentityAfterProfileUpdate(signal?: AbortSignal): Promise<void> {
    // Signal invalidation only: other tabs fetch the authoritative session themselves.
    // 只广播失效信号，其他标签页自行从服务端读取会话。
    this.tabSync?.notify(false, true);
    await this.getSession(signal);
  }

  async requestCode(
    input: components["schemas"]["EmailCodeRequest"],
    signal?: AbortSignal,
  ): Promise<AuthResult<AcceptedCode>> {
    if (this.pendingCode) return { ok: false, code: "service_unavailable" };
    this.pendingCode = true;
    try {
      return await this.serializeWrite(async () => {
        const result = await this.guardLogin(signal);
        if (!result.ok) return result;
        const seconds = this.codeRetryAfter(input.email);
        if (seconds > 0) return { ok: false, code: "rate_limited", retryAfterSeconds: seconds };
        if (this.codeDeadline?.email !== input.email.trim().toLowerCase())
          this.codeDeadline = undefined;
        const reply = await sendCode(this.fetcher, input, signal, this.timeoutMs);
        if (!reply.ok && reply.code === "already_authenticated") this.refresh();
        this.rememberCodeCooldown(
          input.email,
          reply.ok ? reply.value.retryAfterSeconds : reply.retryAfterSeconds,
        );
        return reply;
      }, signal);
    } finally {
      this.pendingCode = false;
    }
  }

  codeRetryAfter(email: string): number {
    if (this.codeDeadline?.email !== email.trim().toLowerCase()) return 0;
    return Math.max(0, Math.ceil((this.codeDeadline.until - Date.now()) / 1000));
  }

  private rememberCodeCooldown(email: string, seconds: number | undefined): void {
    if (seconds === undefined) return;
    this.codeDeadline = { email: email.trim().toLowerCase(), until: Date.now() + seconds * 1000 };
  }

  private async guardLogin(signal?: AbortSignal): Promise<AuthResult<null>> {
    const settled = await this.settlePreviousWrite(signal);
    if (!settled.ok) return settled;
    if (typeof window === "undefined") return { ok: true, value: null };
    // Recheck the cookie under the shared write lock, even if another tab has not notified us.
    // 在共享写锁内重新核对 Cookie，不依赖其他标签页及时发送通知。
    const session = await this.getSession(signal);
    if (!session.ok) return session;
    return session.value ? { ok: false, code: "already_authenticated" } : { ok: true, value: null };
  }

  private async settlePreviousWrite(signal?: AbortSignal): Promise<AuthResult<null>> {
    if (this.pendingWrite) return { ok: false, code: "service_unavailable" };
    if (this.barrier.pending && !(await this.barrier.settle(this.fetcher, this.timeoutMs, signal)))
      return { ok: false, code: "service_unavailable" };
    this.uncertainWrite = false;
    if (this.snapshot.needsReconciliation) {
      const result = await this.getSession(signal);
      if (!result.ok) return result;
    }
    return { ok: true, value: null };
  }

  private beginWrite(signal?: AbortSignal): string | undefined {
    signal?.throwIfAborted();
    if (this.pendingWrite) return;
    const operation = this.barrier.begin();
    if (!operation) return;
    this.pendingWrite = true;
    this.reads.invalidate();
    this.update();
    return operation;
  }

  private finishWrite(uncertain: boolean, value?: AuthIdentity | null): void {
    this.pendingWrite = false;
    this.reads.invalidate();
    if (uncertain) {
      this.uncertainWrite = true;
      this.update({ needsReconciliation: true });
      this.tabSync?.notify(true);
    } else {
      this.barrier.clear();
    }
    if (!uncertain && value !== undefined) {
      this.update({ status: value ? "authenticated" : "guest", identity: value });
      this.tabSync?.notify(this.uncertainWrite);
    } else if (this.snapshot.status === "checking") {
      this.update({ status: this.snapshot.identity ? "authenticated" : "unknown" });
    } else if (!uncertain) this.update();
    if (this.snapshot.needsReconciliation) this.refresh();
  }

  private async serializeWrite<T>(
    task: () => Promise<AuthResult<T>>,
    signal?: AbortSignal,
  ): Promise<AuthResult<T>> {
    return this.serializeLocked(task, { ok: false, code: "service_unavailable" }, signal);
  }

  canCoordinateWrites(): Promise<boolean> {
    return this.writes.canWrite();
  }

  private serializeLocked<T>(
    task: () => Promise<T>,
    unavailable: T,
    signal?: AbortSignal,
  ): Promise<T | { ok: false; code: "write_coordination_unavailable" }> {
    return this.writes.run<T | { ok: false; code: "write_coordination_unavailable" }>(
      task,
      { ok: false, code: "write_coordination_unavailable" },
      unavailable,
      signal,
    );
  }

  verifyCode(
    input: components["schemas"]["EmailVerifyRequest"],
    signal?: AbortSignal,
  ): Promise<AuthResult<AuthIdentity>> {
    return this.verifyLogin("/api/v1/auth/email/verify", input, codeFailure, signal);
  }

  verifyTotp(
    input: components["schemas"]["TOTPLoginRequest"],
    signal?: AbortSignal,
  ): Promise<AuthResult<AuthIdentity>> {
    return this.verifyLogin("/api/v1/auth/totp/login", input, codeFailure, signal);
  }

  verifyPasskey(
    input: components["schemas"]["PasskeyAuthenticationRequest"],
    signal?: AbortSignal,
  ): Promise<PasskeyAuthResult<AuthIdentity>> {
    return this.verifyLogin(
      "/api/v1/auth/passkeys/authentication/verify",
      input,
      passkeyFailure,
      signal,
    );
  }

  private verifyLogin<F extends { ok: false; code: string }>(
    path: string,
    input: object,
    readFailure: (response: HttpResponse) => F,
    signal?: AbortSignal,
  ): Promise<AuthResult<AuthIdentity> | F> {
    return this.submitOperation<AuthIdentity, F>(path, input, null, signal, (reply) => {
      const identity = sessionFrom(reply);
      return identity ? { ok: true, value: identity, identity } : readFailure(reply);
    });
  }

  async finishGitHub(
    command: GitHubChange,
    signal: AbortSignal,
  ): Promise<GitHubResult<GitHubCompletion>> {
    const { path, body, expectedUser, read } = githubOperation(command);
    const result = await this.submitOperation<GitHubCompletion, GitHubFailure>(
      path,
      body,
      expectedUser,
      signal,
      read,
    );
    // A replacement cookie invalidates even an in-flight profile read for the same account.
    // 会话 Cookie 更换后，同一账号尚未完成的资料读取也不再有效。
    if (result.ok && command.purpose === "unbind") {
      this.profileRevision += 1;
      this.refresh(true);
    }
    return result;
  }

  private async guardOperation(
    expectedUser: string | null | undefined,
    signal?: AbortSignal,
  ): Promise<AuthResult<null>> {
    if (expectedUser === null) return this.guardLogin(signal);
    const settled = await this.settlePreviousWrite(signal);
    if (!settled.ok || expectedUser === undefined) return settled;
    const session = await this.getSession(signal);
    if (!session.ok) return session;
    return session.value?.user_id === expectedUser
      ? settled
      : { ok: false, code: "invalid_request" };
  }

  private submitOperation<T, F extends { ok: false; code: string }>(
    path: string,
    body: object,
    expectedUser: string | null | undefined,
    signal: AbortSignal | undefined,
    read: (reply: HttpResponse) => { ok: true; value: T; identity?: AuthIdentity | null } | F,
  ): Promise<AuthResult<T> | F> {
    return this.serializeLocked<AuthResult<T> | F>(
      async () => {
        const guard = await this.guardOperation(expectedUser, signal);
        if (!guard.ok) return guard;
        const operation = this.beginWrite(signal);
        if (!operation) return { ok: false, code: "service_unavailable" };
        try {
          const reply = await send(this.fetcher, path, body, signal, this.timeoutMs, {
            "X-XCA-Auth-Operation": operation,
            ...(expectedUser ? { "X-XCA-Expected-User": expectedUser } : {}),
          });
          signal?.throwIfAborted();
          const result = read(reply);
          if (result.ok) {
            this.finishWrite(false, result.identity);
            if (result.identity === undefined) this.tabSync?.notify(false);
            return { ok: true, value: result.value };
          }
          this.finishWrite(result.code === "service_unavailable");
          if (result.code === "already_authenticated" || result.code === "authentication_required")
            this.refresh();
          return result;
        } catch (error) {
          this.finishWrite(true);
          throw error;
        }
      },
      { ok: false, code: "service_unavailable" },
      signal,
    );
  }

  async coordinateSensitive<T>(
    task: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<AuthResult<T>> {
    return this.serializeLocked(
      async () => {
        const result = await this.settlePreviousWrite(signal);
        if (!result.ok) return result;
        return { ok: true, value: await task() };
      },
      { ok: false, code: "service_unavailable" },
      signal,
    );
  }

  notifySessionChange(): void {
    this.tabSync?.notify(false);
    this.reconcileTab(false);
  }

  logout(signal?: AbortSignal, expectedUser?: string): Promise<AuthResult<null>> {
    return this.submitOperation<null, AuthFailure>(
      "/api/v1/auth/logout",
      {},
      expectedUser,
      signal,
      (reply) =>
        reply?.response.status === 204
          ? { ok: true, value: null, identity: null }
          : failure(reply, "logout"),
    );
  }
}

export function createAuthClient(options: AuthClientOptions = {}): AuthClient {
  return new BrowserAuthClient(options);
}

let browserClient: AuthClient | undefined;
export function getAuthClient(): AuthClient {
  if (typeof window === "undefined") return createAuthClient();
  browserClient ??= createAuthClient();
  return browserClient;
}
