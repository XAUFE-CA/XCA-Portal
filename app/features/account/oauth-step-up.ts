import { computed, ref, shallowRef } from "vue";
import type { MessageKey } from "../../i18n";
import { createPasskeyBrowser } from "../auth/passkey/browser";
import type {
  OAuthBindings,
  OAuthChallenge,
  OAuthFailure,
  OAuthProof,
  OAuthProvider,
} from "../auth/session/oauth";
import type { OAuthVerifier } from "../auth/session/oauth-verification";

export type OAuthIntent = { provider: OAuthProvider } & (
  | { purpose: "start" }
  | { purpose: "bind"; handle: string }
  | { purpose: "unbind"; bindingId: string }
);

type Method = OAuthProof["method"];
type Phase = "send" | "prepare" | "verify" | "resume";
type Verification = OAuthBindings["verification"];
type Context = {
  verifier: OAuthVerifier;
  resendAt: Record<OAuthProvider, number>;
  current(): boolean;
  verified(): void;
  stop(code: OAuthFailure["code"]): void;
};

export class OAuthStepUp {
  readonly method = ref<Method>("email");
  readonly code = ref("");
  readonly error = ref<MessageKey>();
  readonly pending = ref<Phase>();
  readonly resendIn = ref(0);
  readonly retryIn = ref(0);
  readonly sent = ref(false);
  readonly passkey = shallowRef<Extract<OAuthChallenge, { method: "passkey" }>>();
  readonly browser = createPasskeyBrowser();
  readonly ready = computed(
    () =>
      this.method.value === "passkey" ||
      ((this.method.value === "totp" || this.sent.value) && /^\d{6}$/.test(this.code.value)),
  );
  private email?: { flow: string; expires: number };
  private retryAt = 0;
  private readonly deadline = Date.now() + 5 * 60_000;
  private readonly clock: number;
  private timeout?: number;
  private request?: AbortController;
  private closed = false;

  constructor(
    readonly target: OAuthIntent,
    private readonly context: Context,
  ) {
    this.clock = window.setInterval(this.tick, 1000);
    this.tick();
  }

  private tick = () => {
    if (this.closed) return;
    const now = Date.now();
    if (now >= this.deadline) {
      this.context.stop("invalid_or_expired_step_up");
      return;
    }
    const resendAt = this.context.resendAt[this.target.provider];
    this.resendIn.value = Math.max(0, Math.ceil((resendAt - now) / 1000));
    this.retryIn.value = Math.max(0, Math.ceil((this.retryAt - now) / 1000));
    if (this.email && now >= this.email.expires) {
      this.email = undefined;
      this.sent.value = false;
      if (this.method.value === "email" && !this.pending.value) {
        this.code.value = "";
        this.error.value = "oauth.codeExpired";
      }
    }
  };

  private cancelRequest() {
    clearTimeout(this.timeout);
    this.request?.abort();
    this.request = undefined;
    this.pending.value = undefined;
  }

  dispose() {
    this.closed = true;
    this.cancelRequest();
    clearInterval(this.clock);
    this.code.value = "";
    this.email = undefined;
    this.passkey.value = undefined;
  }

  choose(value: unknown, available: Verification) {
    if (this.closed || (this.pending.value && this.pending.value !== "prepare")) return;
    if (value !== "email" && value !== "passkey" && value !== "totp") return;
    if (value === this.method.value || (value !== "email" && !available[value])) return;
    this.cancelRequest();
    this.code.value = "";
    this.error.value = undefined;
    this.passkey.value = undefined;
    this.method.value = value;
    if (value === "passkey") void this.options();
  }

  edit = (value: string) => {
    if (this.closed || this.pending.value) return;
    this.code.value = value.trim();
    this.error.value = undefined;
  };

  private failed({ code, retryAfterSeconds }: OAuthFailure) {
    switch (code) {
      case "authentication_required":
      case "write_coordination_unavailable":
        return this.context.stop(code);
      case "invalid_or_expired_code":
        this.error.value =
          this.method.value === "email" && !this.sent.value
            ? "oauth.codeExpired"
            : "auth.retryCode";
        break;
      case "invalid_or_expired_step_up":
        this.error.value = "oauth.factorFailed";
        break;
      case "rate_limited":
        if (retryAfterSeconds) {
          const until = Date.now() + retryAfterSeconds * 1000;
          if (this.pending.value === "send") this.context.resendAt[this.target.provider] = until;
          else this.retryAt = until;
          this.tick();
        }
        this.error.value = "auth.rateLimited";
        break;
      default:
        this.error.value =
          this.pending.value === "send" ? "accountCenter.codeFailed" : "oauth.verifyFailed";
    }
  }

  private async run(phase: Phase, task: (signal: AbortSignal) => Promise<void>) {
    if (this.closed || this.request || !this.context.current()) return;
    const request = new AbortController();
    this.request = request;
    this.pending.value = phase;
    this.error.value = undefined;
    const browser = phase === "verify" && this.method.value === "passkey";
    this.timeout = window.setTimeout(
      () => {
        this.cancelRequest();
        this.error.value = "oauth.timedOut";
      },
      browser ? 120_000 : 45_000,
    );
    try {
      await task(request.signal);
    } catch (error) {
      if (!request.signal.aborted) throw error;
    } finally {
      if (this.request === request) {
        clearTimeout(this.timeout);
        this.request = undefined;
        if (this.pending.value !== "resume") this.pending.value = undefined;
      }
    }
  }

  options = () => {
    if (this.closed || this.pending.value) return;
    this.tick();
    const method = this.method.value;
    if (method === "totp" || (method === "email" ? this.resendIn.value : this.retryIn.value))
      return;
    if (method === "passkey" && !this.browser.supported()) {
      this.error.value = "passkey.error.unsupported";
      return;
    }
    return this.run(method === "email" ? "send" : "prepare", async (signal) => {
      const result = await this.context.verifier.options(method, signal);
      if (signal.aborted || !this.context.current()) return;
      if (!result.ok) return this.failed(result);
      const value = result.value;
      if (value.method === "passkey") this.passkey.value = value;
      else {
        this.code.value = "";
        this.email = { flow: value.flow_id, expires: Date.parse(value.expires_at) };
        this.sent.value = true;
        this.context.resendAt[this.target.provider] =
          Date.now() + (value.retryAfterSeconds ?? 0) * 1000;
        this.tick();
      }
    });
  };

  private async assert(signal: AbortSignal): Promise<OAuthProof | undefined> {
    const method = this.method.value;
    if (method === "passkey") {
      const challenge = this.passkey.value;
      if (!challenge) return;
      // The submit gesture opens WebAuthn directly, outside the cross-tab write lock.
      // 提交手势直接启动 WebAuthn，等待浏览器确认时不占用跨标签页写锁。
      const assertion = await this.browser.get(challenge.publicKey, signal);
      if (signal.aborted) return;
      if (!assertion.ok) {
        this.error.value = `passkey.error.${assertion.code}`;
        return;
      }
      this.passkey.value = undefined;
      return { method, flow_id: challenge.flow_id, credential: assertion.value };
    }
    const code = this.code.value;
    this.code.value = "";
    if (method === "totp") return { method, code };
    if (this.email) return { method, code, flow_id: this.email.flow };
  }

  submit = () => {
    if (this.closed || this.pending.value) return;
    this.tick();
    if (!this.ready.value || this.retryIn.value) return;
    if (this.method.value === "passkey" && !this.passkey.value) return this.options();
    return this.run("verify", async (signal) => {
      const proof = await this.assert(signal);
      if (!proof || signal.aborted || !this.context.current()) return;
      const result = await this.context.verifier.verify(proof, signal);
      if (signal.aborted || !this.context.current()) return;
      if (!result.ok) return this.failed(result);
      this.tick();
      if (this.closed) return;
      this.pending.value = "resume";
      this.context.verified();
    });
  };
}
