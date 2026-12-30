import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import type { MessageKey } from "../../i18n";
import { getAuthClient } from "../auth/session/client";
import {
  getOAuthBindings,
  type OAuthBindings,
  type OAuthFailure,
  type OAuthProvider,
} from "../auth/session/oauth";
import { startOAuth } from "../auth/session/oauth-start";
import { OAuthVerifier } from "../auth/session/oauth-verification";
import { type OAuthIntent, OAuthStepUp } from "./oauth-step-up";

type Confirmation = Exclude<OAuthIntent, { purpose: "start" }>;

function failureKey(code: OAuthFailure["code"]): MessageKey {
  switch (code) {
    case "step_up_required":
    case "invalid_or_expired_step_up":
      return "account.invalidStepUp";
    case "authentication_required":
      return "passkey.error.authenticationRequired";
    case "write_coordination_unavailable":
      return "account.writeCoordinationUnavailable";
    case "rate_limited":
      return "auth.rateLimited";
    case "oauth_conflict":
      return "oauth.conflict";
    case "invalid_request":
    case "invalid_or_expired_authentication":
      return "oauth.expired";
    default:
      return "oauth.checkFailed";
  }
}

class OAuthController {
  readonly status = shallowRef<OAuthBindings>();
  readonly active = ref<OAuthProvider>("github");
  readonly confirmation = shallowRef<Confirmation>();
  readonly stepUp = shallowRef<OAuthStepUp>();
  readonly notice = ref<MessageKey>();
  readonly loading = ref(false);
  readonly pending = ref<"start" | "bind" | "unbind">();
  readonly busy = computed(
    () => !!this.pending.value || !!this.confirmation.value || !!this.stepUp.value,
  );
  private readonly auth = getAuthClient();
  private readonly resendAt = { github: 0, qq: 0 };
  private read?: AbortController;
  private action?: AbortController;
  private navigation?: number;

  constructor(
    private readonly userId: string,
    private readonly readOnly: () => void,
  ) {}

  private verify(target: OAuthIntent) {
    this.stepUp.value = new OAuthStepUp(target, {
      verifier: new OAuthVerifier(this.auth, this.userId, target.provider),
      resendAt: this.resendAt,
      current: () => this.current(),
      verified: () => void this.resume(),
      stop: (code) => {
        this.dismiss();
        this.failed(code);
      },
    });
  }

  forProvider = (provider: OAuthProvider) =>
    provider === "github" ? this.status.value : this.status.value?.qq;

  private current() {
    const session = this.auth.getSnapshot();
    return session.status === "authenticated" && session.identity?.user_id === this.userId;
  }

  dismiss = () => {
    this.confirmation.value = undefined;
    this.stepUp.value?.dispose();
    this.stepUp.value = undefined;
  };

  clear = () => {
    clearTimeout(this.navigation);
    this.read?.abort();
    this.action?.abort();
    this.read = this.action = undefined;
    this.pending.value = undefined;
    this.loading.value = false;
    this.dismiss();
    this.notice.value = undefined;
    this.status.value = undefined;
  };

  private failed(code: OAuthFailure["code"]) {
    this.notice.value = failureKey(code);
    if (code === "write_coordination_unavailable") this.readOnly();
    if (code === "authentication_required") void this.auth.revalidateSession();
  }

  private reconcile(status: OAuthBindings) {
    const step = this.stepUp.value;
    const target = step?.target ?? this.confirmation.value;
    if (!target) return;
    const current = this.forProvider(target.provider);
    const binding = current?.binding;
    if (target.purpose === "unbind" ? target.bindingId !== binding?.id : !!binding) {
      this.dismiss();
      this.notice.value = "oauth.changed";
    } else if (target.purpose !== "unbind" && !current?.enabled) {
      this.dismiss();
      this.notice.value = "oauth.expired";
    } else if (step && step.method.value !== "email" && !status.verification[step.method.value]) {
      this.dismiss();
      this.notice.value = "oauth.factorFailed";
    }
  }

  refresh = async () => {
    if (this.action || !this.current()) return;
    this.read?.abort();
    const request = new AbortController();
    this.read = request;
    this.loading.value = true;
    try {
      const result = await getOAuthBindings(this.userId, request.signal);
      if (request.signal.aborted || !this.current()) return;
      if (!result.ok) {
        this.status.value = undefined;
        this.dismiss();
        return this.failed(result.code);
      }
      const status = result.value;
      this.status.value = status;
      if (this.notice.value === "oauth.checkFailed") this.notice.value = undefined;
      this.reconcile(status);
    } catch (error) {
      if (!request.signal.aborted) throw error;
    } finally {
      if (this.read === request) {
        this.read = undefined;
        this.loading.value = false;
      }
    }
  };

  select = (provider: OAuthProvider) => {
    const status = this.forProvider(provider);
    if (!status || this.busy.value || this.loading.value || !this.current()) return;
    this.active.value = provider;
    this.notice.value = undefined;
    if (status.binding)
      this.confirmation.value = { provider, purpose: "unbind", bindingId: status.binding.id };
    else if (status.enabled) return this.execute({ purpose: "start", provider }, false);
  };

  submit = () => {
    if (this.confirmation.value) return this.execute(this.confirmation.value, false);
  };

  private async resume() {
    const step = this.stepUp.value;
    if (!step) return;
    // Verification proves the user, not that the original link still exists.
    // 验证只确认本人身份，不代表原绑定仍然有效。
    await this.refresh();
    if (this.stepUp.value === step) await this.execute(step.target, true);
  }

  private endAction(target: OAuthIntent, navigating: boolean) {
    this.action = undefined;
    if (target.purpose !== "start" || this.stepUp.value) void this.refresh();
    if (!navigating) {
      this.pending.value = undefined;
      return;
    }
    // Keep the trigger locked until pagehide, unless the browser cancels navigation.
    // 浏览器离开页面前保持按钮锁定，若导航被取消则恢复操作。
    this.navigation = window.setTimeout(() => {
      this.pending.value = undefined;
      this.notice.value = "oauth.changeFailed";
    }, 15_000);
  }

  private async execute(target: OAuthIntent, resumed: boolean) {
    if (this.action || this.read || !this.status.value || !this.current()) return;
    const request = new AbortController();
    this.action = request;
    this.pending.value = target.purpose;
    this.dismiss();
    this.notice.value = undefined;
    const timeout = setTimeout(() => request.abort(), 45_000);
    const userId = this.userId;
    let navigating = false;
    try {
      const result =
        target.purpose === "start"
          ? await startOAuth(
              this.auth,
              { purpose: "bind", provider: target.provider, userId },
              request.signal,
            )
          : await this.auth.finishOAuth({ ...target, userId }, request.signal);
      if (request.signal.aborted || !this.current()) return;
      if (!result.ok) {
        if (!resumed && result.code === "step_up_required") this.verify(target);
        else if (result.code === "service_unavailable") this.notice.value = "oauth.changeFailed";
        else this.failed(result.code);
      } else if (result.value instanceof URL) {
        window.location.assign(result.value.href);
        navigating = true;
      } else if (target.purpose === "unbind") this.notice.value = "oauth.removed";
    } catch (error) {
      if (!request.signal.aborted) throw error;
      if (this.action === request) this.notice.value = "oauth.changeFailed";
    } finally {
      clearTimeout(timeout);
      if (this.action === request) this.endAction(target, navigating);
    }
  }
}

export function useOAuth(userId: string, readOnly: () => void) {
  const { $oauthReturn } = useNuxtApp();
  const oauth = new OAuthController(userId, readOnly);
  const visible = () => {
    if (document.visibilityState === "visible" && oauth.stepUp.value?.pending.value !== "resume")
      void oauth.refresh();
  };
  const restore = (event: PageTransitionEvent) => {
    if (event.persisted) void oauth.refresh();
  };
  onMounted(() => {
    const flow = $oauthReturn.value;
    if (flow?.purpose === "bind") {
      $oauthReturn.value = undefined;
      oauth.active.value = flow.provider;
      if ("handle" in flow)
        oauth.confirmation.value = {
          purpose: "bind",
          provider: flow.provider,
          handle: flow.handle,
        };
      else oauth.notice.value = flow.error === "invalid" ? "oauth.expired" : `oauth.${flow.error}`;
    }
    void oauth.refresh();
    window.addEventListener("focus", visible);
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("pagehide", oauth.clear);
    window.addEventListener("pageshow", restore);
  });
  onBeforeUnmount(() => {
    window.removeEventListener("focus", visible);
    document.removeEventListener("visibilitychange", visible);
    window.removeEventListener("pagehide", oauth.clear);
    window.removeEventListener("pageshow", restore);
    oauth.clear();
  });
  return oauth;
}
