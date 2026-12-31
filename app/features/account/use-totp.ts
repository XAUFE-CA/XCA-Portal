import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import type { MessageKey } from "../../i18n";
import { type AuthSnapshot, getAuthClient } from "../auth/session/client";
import { manageTotp, type TotpCommand, type TotpResult } from "./totp";

type TotpError = Extract<TotpResult, { kind: "error" }>["code"];
const errors: Record<TotpError, MessageKey> = {
  authentication_required: "passkey.error.authenticationRequired",
  recent_otp_required: "accountTotp.recentEmail",
  invalid_or_expired_code: "accountTotp.invalidCode",
  totp_conflict: "accountTotp.conflict",
  rate_limited: "passkey.error.rateLimited",
  write_coordination_unavailable: "account.writeCoordinationUnavailable",
  service_unavailable: "accountTotp.unavailable",
};

class TotpController {
  readonly status = shallowRef<Extract<TotpResult, { kind: "status" }>>();
  readonly setup = shallowRef<Extract<TotpResult, { kind: "setup" }>>();
  readonly recovery = shallowRef<string[]>();
  readonly removing = ref(false);
  readonly verifying = ref<string>();
  readonly resendAt = ref(0);
  readonly code = ref("");
  readonly error = ref<MessageKey>();
  readonly removed = ref(false);
  readonly pending = ref<TotpCommand["action"]>();
  readonly editing = computed(() =>
    Boolean(this.verifying.value || this.setup.value || this.removing.value),
  );
  readonly busy = computed(
    () =>
      this.editing.value ||
      !!this.recovery.value ||
      (!!this.pending.value && this.pending.value !== "status"),
  );

  private readonly auth = getAuthClient();
  private owner?: string;
  private request?: AbortController;
  private expiry?: number;
  private unsubscribe?: () => void;

  constructor(private readonly readOnly: () => void) {}

  start(restore = false) {
    this.unsubscribe = this.auth.subscribe(this.sessionChanged);
    if (restore) void this.auth.revalidateSession();
    else this.sessionChanged(this.auth.getSnapshot());
  }

  stop = () => {
    this.unsubscribe?.();
    this.clear();
  };

  private sessionChanged = (snapshot: AuthSnapshot) => {
    const owner =
      snapshot.status === "authenticated" && !snapshot.needsReconciliation
        ? snapshot.identity?.user_id
        : undefined;
    if (owner === this.owner) return;
    this.clear();
    this.owner = owner;
    if (owner) void this.run({ action: "status" });
  };

  private clear() {
    this.request?.abort();
    this.request = undefined;
    this.pending.value = undefined;
    this.owner = undefined;
    this.resendAt.value = 0;
    this.status.value = undefined;
    this.dismiss();
  }

  dismiss = () => {
    clearTimeout(this.expiry);
    this.verifying.value = undefined;
    this.setup.value = undefined;
    this.recovery.value = undefined;
    this.code.value = "";
    this.removing.value = false;
    this.error.value = undefined;
    this.removed.value = false;
  };

  begin = () => {
    this.dismiss();
    if (!this.status.value?.email_verified) {
      this.verifying.value = this.owner;
      return;
    }
    if (this.status.value.bound) this.removing.value = true;
    else return this.run({ action: "setup" });
  };

  verified = () => {
    if (!this.verifying.value || !this.status.value) return;
    this.verifying.value = undefined;
    this.status.value = { ...this.status.value, email_verified: true };
    if (this.status.value.bound) this.removing.value = true;
    else if (!this.setup.value) return this.run({ action: "setup" });
  };

  edit = (code: string) => {
    this.code.value = code;
    this.error.value = undefined;
  };

  submit = () => {
    const code = this.code.value.trim().toUpperCase();
    if (!this.editing.value || this.pending.value) return;
    if (!/^[0-9]{6}$/.test(code) && !(this.removing.value && /^[0-9A-F]{20}$/.test(code))) {
      this.error.value = "accountTotp.invalidCode";
      return;
    }
    return this.run({ action: this.removing.value ? "disable" : "confirm", code });
  };

  private failed(code: TotpError) {
    if (code === "recent_otp_required" && this.status.value) {
      this.status.value = { ...this.status.value, email_verified: false };
      this.verifying.value = this.owner;
      return;
    }
    if (code !== "invalid_or_expired_code" && code !== "rate_limited") {
      this.dismiss();
      // A missing write response calls for a fresh status read, never a repeated write.
      // 写入结果不明时只允许重新查询状态，不自动重发写入请求。
      this.status.value = undefined;
    }
    this.error.value = errors[code];
    if (code === "write_coordination_unavailable") this.readOnly();
    if (code === "authentication_required") void this.auth.revalidateSession();
  }

  private accept(result: TotpResult) {
    if (result.kind === "error") return this.failed(result.code);
    this.dismiss();
    if (result.kind === "status") this.status.value = result;
    else if (result.kind === "setup") {
      this.setup.value = result;
      this.expiry = window.setTimeout(() => {
        this.dismiss();
        this.error.value = "accountTotp.expired";
      }, 10 * 60_000);
    } else {
      const bound = result.kind === "recovery";
      this.status.value = {
        kind: "status",
        enabled: true,
        bound,
        high_risk_ready: false,
        email_verified: true,
      };
      if (result.kind === "recovery") this.recovery.value = result.recovery_codes;
      else this.removed.value = true;
    }
  }

  run = async (command: TotpCommand) => {
    if (!this.owner || this.request) return;
    const request = new AbortController();
    this.request = request;
    this.pending.value = command.action;
    this.code.value = "";
    this.error.value = undefined;
    this.removed.value = false;
    try {
      const result = await manageTotp(this.auth, this.owner, command, request.signal);
      if (!request.signal.aborted) this.accept(result);
    } catch (error) {
      if (!request.signal.aborted) throw error;
    } finally {
      if (this.request === request) {
        this.request = undefined;
        this.pending.value = undefined;
      }
    }
  };
}

export function useTotp(readOnly: () => void) {
  const totp = new TotpController(readOnly);
  const restore = (event: PageTransitionEvent) => {
    if (event.persisted) totp.start(true);
  };
  onMounted(() => {
    totp.start();
    window.addEventListener("pagehide", totp.stop);
    window.addEventListener("pageshow", restore);
  });
  onBeforeUnmount(() => {
    window.removeEventListener("pagehide", totp.stop);
    window.removeEventListener("pageshow", restore);
    totp.stop();
  });
  return totp;
}
