import type { components } from "../../../backend/api/openapi.generated";
import { createPasskeyBrowser, type PasskeyBrowser } from "../auth/passkey/browser";
import { type AuthClient, type AuthSnapshot, getAuthClient } from "../auth/session/client";
import { type Fetcher, send } from "../auth/session/http";
import {
  type StepUpCredentials,
  type StepUpMethod,
  stepUpCredentials,
} from "../authorization/step-up";
import type { MemberIntent } from "./member-intent";
import { membersPath } from "./member-records";
import {
  ensureStatus,
  MemberFailure,
  type MemberResult,
  type StepUpScope,
  stepUpOptions,
  verifyStepUp,
} from "./member-step-up";

type Session = Pick<AuthClient, "getSnapshot" | "subscribe" | "getSession" | "coordinateSensitive">;
type Browser = Pick<PasskeyBrowser, "get" | "supported">;
type DepartmentWrite = components["schemas"]["MemberDepartmentWrite"];
type WriteBody =
  | components["schemas"]["GalleryReview"]
  | components["schemas"]["GalleryPurgeRequest"]
  | components["schemas"]["InvitationCreateRequest"]
  | components["schemas"]["InvitationBatchRequest"]
  | components["schemas"]["InvitationRevokeRequest"]
  | components["schemas"]["MemberStatusWrite"]
  | (Omit<DepartmentWrite, "departments"> & {
      departments: Readonly<DepartmentWrite["departments"]>;
    });
function subject(snapshot: AuthSnapshot) {
  return snapshot.status === "authenticated" && !snapshot.needsReconciliation
    ? snapshot.identity?.user_id
    : undefined;
}

export abstract class SensitiveChange<I extends { readonly actor: string }, T = never> {
  private readonly controller = new AbortController();
  private readonly unsubscribe: () => void;
  private started = false;
  private dispatched = false;
  private interrupted: MemberResult = "cancelled";

  constructor(
    readonly intent: I,
    private readonly request: Fetcher,
    private readonly stillSelected: () => boolean,
    private readonly auth: Session = getAuthClient(),
    private readonly browser: Browser = createPasskeyBrowser(),
  ) {
    this.unsubscribe = auth.subscribe((snapshot) => {
      if (subject(snapshot) === intent.actor) return;
      this.interrupted = snapshot.status === "guest" ? "signIn" : "sessionChanged";
      this.cancel();
    });
  }

  cancel() {
    this.controller.abort();
    this.unsubscribe();
  }

  private check() {
    this.controller.signal.throwIfAborted();
    if (subject(this.auth.getSnapshot()) !== this.intent.actor)
      throw new MemberFailure("sessionChanged");
    if (!this.stillSelected()) throw new MemberFailure("cancelled");
  }

  protected async guarded<R>(task: () => Promise<R>) {
    const signal = this.controller.signal;
    const result = await this.auth.coordinateSensitive(async () => {
      this.check();
      const session = await this.auth.getSession(signal);
      if (!session.ok) throw new MemberFailure("unavailable");
      if (!session.value) throw new MemberFailure("signIn");
      if (session.value.user_id !== this.intent.actor) throw new MemberFailure("sessionChanged");
      this.check();
      return task();
    }, signal);
    if (!result.ok)
      throw new MemberFailure(
        result.code === "write_coordination_unavailable"
          ? "coordinationUnavailable"
          : "unavailable",
      );
    return result.value;
  }

  protected async write(
    method: "PUT" | "POST" | "DELETE",
    path: string,
    body: WriteBody,
    expectedStatus: 201 | 204,
    onConflict?: (data: unknown) => void,
  ) {
    this.check();
    const dispatch: Fetcher = (url, init) => this.request(url, { ...init, method });
    this.dispatched = true;
    const reply = await send(dispatch, path, body, this.controller.signal, 12_000);
    if (reply?.response.status === 409) onConflict?.(reply.body);
    ensureStatus(reply, expectedStatus, true);
    return reply?.body;
  }

  protected async withProof<R>(
    scope: StepUpScope,
    credentials: StepUpCredentials,
    apply: (proof: string) => Promise<R>,
  ) {
    const signal = this.controller.signal;
    const options = await this.guarded(() => {
      if (credentials.method === "passkey" && !this.browser.supported())
        throw new MemberFailure("passkeyUnavailable");
      return stepUpOptions(this.request, scope, credentials, signal);
    });
    this.check();
    if (options.method !== "passkey") return this.guarded(() => apply(options.proof));
    // Release the session write lock during the browser prompt; recheck the actor when it returns.
    // 认证器等待期间释放会话写锁，返回后重新核对操作者。
    const assertion = await this.browser.get(options.key, signal);
    this.check();
    if (!assertion.ok)
      throw new MemberFailure(assertion.code === "cancelled" ? "cancelled" : "passkeyUnavailable");
    return this.guarded(async () => {
      await verifyStepUp(this.request, scope, options.flow, assertion.value, signal);
      return apply(options.flow);
    });
  }

  protected abstract run(credentials: StepUpCredentials): Promise<T | "saved">;

  async submit(method: StepUpMethod = "passkey", code?: string): Promise<MemberResult | T> {
    if (this.started) return "alreadySubmitted";
    this.started = true;
    try {
      this.check();
      const credentials = stepUpCredentials(method, code);
      if (!credentials) return "invalidCode";
      const result = await this.run(credentials);
      if (
        this.controller.signal.aborted ||
        !this.stillSelected() ||
        subject(this.auth.getSnapshot()) !== this.intent.actor
      )
        return "uncertain";
      return result;
    } catch (error) {
      if (error instanceof MemberFailure) return error.result;
      if (this.dispatched) return "uncertain";
      return this.controller.signal.aborted ? this.interrupted : "unavailable";
    } finally {
      this.unsubscribe();
    }
  }
}

export class MemberChange extends SensitiveChange<MemberIntent> {
  protected run(credentials: StepUpCredentials) {
    const { intent } = this;
    const path = `${membersPath}/${intent.id}`;
    const { version, reason } = intent;
    if (intent.kind === "departments") {
      return this.guarded(async () => {
        const body = { version, departments: intent.departments, reason };
        await this.write("PUT", `${path}/departments`, body, 204);
        return "saved" as const;
      });
    }
    const target = { version, status: intent.status, reason };
    return this.withProof({ path, target }, credentials, async (step_up_id) => {
      await this.write("PUT", `${path}/status`, { ...target, step_up_id }, 204);
      return "saved" as const;
    });
  }
}
