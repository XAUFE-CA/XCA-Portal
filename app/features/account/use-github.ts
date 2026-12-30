import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import type { MessageKey } from "../../i18n";
import { getAuthClient } from "../auth/session/client";
import { type GitHubBindings, type GitHubFailure, getGitHubBindings } from "../auth/session/github";
import { startGitHub } from "../auth/session/github-start";
import { GitHubVerifier } from "../auth/session/github-verification";
import { type GitHubIntent, GitHubStepUp } from "./github-step-up";

type Confirmation = Exclude<GitHubIntent, { purpose: "start" }>;

function failureKey(code: GitHubFailure["code"]): MessageKey {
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
      return "github.conflict";
    case "invalid_request":
    case "invalid_or_expired_authentication":
      return "github.expired";
    default:
      return "github.checkFailed";
  }
}

class GitHubController {
  readonly status = shallowRef<GitHubBindings>();
  readonly confirmation = shallowRef<Confirmation>();
  readonly stepUp = shallowRef<GitHubStepUp>();
  readonly notice = ref<MessageKey>();
  readonly loading = ref(false);
  readonly pending = ref<"start" | "bind" | "unbind">();
  readonly busy = computed(
    () => !!this.pending.value || !!this.confirmation.value || !!this.stepUp.value,
  );
  private readonly auth = getAuthClient();
  private readonly verification;
  private read?: AbortController;
  private action?: AbortController;
  private navigation?: number;

  constructor(
    private readonly userId: string,
    private readonly readOnly: () => void,
  ) {
    this.verification = {
      verifier: new GitHubVerifier(this.auth, userId),
      resendAt: 0,
      current: () => this.current(),
      verified: () => void this.resume(),
      stop: (code: GitHubFailure["code"]) => {
        this.dismiss();
        this.failed(code);
      },
    };
  }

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

  private failed(code: GitHubFailure["code"]) {
    this.notice.value = failureKey(code);
    if (code === "write_coordination_unavailable") this.readOnly();
    if (code === "authentication_required") void this.auth.revalidateSession();
  }

  private reconcile(status: GitHubBindings) {
    const step = this.stepUp.value;
    const target = step?.target ?? this.confirmation.value;
    if (!target) return;
    if (target.purpose === "unbind" ? target.bindingId !== status.binding?.id : !!status.binding) {
      this.dismiss();
      this.notice.value = "github.changed";
    } else if (target.purpose !== "unbind" && !status.enabled) {
      this.dismiss();
      this.notice.value = "github.expired";
    } else if (step && step.method.value !== "email" && !status.verification[step.method.value]) {
      this.dismiss();
      this.notice.value = "github.factorFailed";
    }
  }

  refresh = async () => {
    if (this.action || !this.current()) return;
    this.read?.abort();
    const request = new AbortController();
    this.read = request;
    this.loading.value = true;
    try {
      const result = await getGitHubBindings(this.userId, request.signal);
      if (request.signal.aborted || !this.current()) return;
      if (!result.ok) {
        this.status.value = undefined;
        this.dismiss();
        return this.failed(result.code);
      }
      const status = result.value;
      this.status.value = status;
      if (this.notice.value === "github.checkFailed") this.notice.value = undefined;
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

  remove = () => {
    const binding = this.status.value?.binding;
    if (!binding || this.busy.value || this.loading.value || !this.current()) return;
    this.notice.value = undefined;
    this.confirmation.value = { purpose: "unbind", bindingId: binding.id };
  };

  submit = (start = false) => {
    if (this.stepUp.value) return;
    if (start) {
      if (!this.busy.value && this.status.value?.enabled && !this.status.value.binding)
        return this.execute({ purpose: "start" }, false);
    } else if (this.confirmation.value) return this.execute(this.confirmation.value, false);
  };

  private async resume() {
    const step = this.stepUp.value;
    if (!step) return;
    // Verification proves the user, not that the original link still exists.
    // 验证只确认本人身份，不代表原绑定仍然有效。
    await this.refresh();
    if (this.stepUp.value === step) await this.execute(step.target, true);
  }

  private endAction(target: GitHubIntent, navigating: boolean) {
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
      this.notice.value = "github.changeFailed";
    }, 15_000);
  }

  private async execute(target: GitHubIntent, resumed: boolean) {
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
          ? await startGitHub(this.auth, { purpose: "bind", userId }, request.signal)
          : await this.auth.finishGitHub({ ...target, userId }, request.signal);
      if (request.signal.aborted || !this.current()) return;
      if (!result.ok) {
        if (!resumed && result.code === "step_up_required")
          this.stepUp.value = new GitHubStepUp(target, this.verification);
        else if (result.code === "service_unavailable") this.notice.value = "github.changeFailed";
        else this.failed(result.code);
      } else if (result.value instanceof URL) {
        window.location.assign(result.value.href);
        navigating = true;
      } else if (target.purpose === "unbind") this.notice.value = "github.removed";
    } catch (error) {
      if (!request.signal.aborted) throw error;
      if (this.action === request) this.notice.value = "github.changeFailed";
    } finally {
      clearTimeout(timeout);
      if (this.action === request) this.endAction(target, navigating);
    }
  }
}

export function useGitHub(userId: string, readOnly: () => void) {
  const { $githubReturn } = useNuxtApp();
  const github = new GitHubController(userId, readOnly);
  const visible = () => {
    if (document.visibilityState === "visible" && github.stepUp.value?.pending.value !== "resume")
      void github.refresh();
  };
  const restore = (event: PageTransitionEvent) => {
    if (event.persisted) void github.refresh();
  };
  onMounted(() => {
    const flow = $githubReturn.value;
    if (flow?.purpose === "bind") {
      $githubReturn.value = undefined;
      if ("handle" in flow) github.confirmation.value = { purpose: "bind", handle: flow.handle };
      else
        github.notice.value = flow.error === "invalid" ? "github.expired" : `github.${flow.error}`;
    }
    void github.refresh();
    window.addEventListener("focus", visible);
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("pagehide", github.clear);
    window.addEventListener("pageshow", restore);
  });
  onBeforeUnmount(() => {
    window.removeEventListener("focus", visible);
    document.removeEventListener("visibilitychange", visible);
    window.removeEventListener("pagehide", github.clear);
    window.removeEventListener("pageshow", restore);
    github.clear();
  });
  return github;
}
