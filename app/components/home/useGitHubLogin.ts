import { onBeforeUnmount, onMounted, ref } from "vue";
import { onBeforeRouteLeave, onBeforeRouteUpdate } from "vue-router";
import { getAuthClient } from "~/features/auth/session/client";
import type { GitHubFailure } from "~/features/auth/session/github";
import type { MessageKey } from "~/i18n";
import { returnToConsent } from "./useOidcLogin";

function failureMessage(code: GitHubFailure["code"]): MessageKey {
  switch (code) {
    case "already_authenticated":
      return "account.alreadyAuthenticated";
    case "write_coordination_unavailable":
      return "account.writeCoordinationUnavailable";
    case "rate_limited":
      return "auth.rateLimited";
    case "service_unavailable":
      return "github.unavailable";
    default:
      return "github.invalid";
  }
}

export function useGitHubLogin() {
  const { $githubReturn } = useNuxtApp();
  const notice = ref<MessageKey>();
  const request = new AbortController();
  const stop = () => {
    request.abort();
    notice.value = undefined;
  };
  onBeforeRouteLeave(stop);
  onBeforeRouteUpdate(stop);
  onBeforeUnmount(() => {
    stop();
    window.removeEventListener("pagehide", stop);
  });
  onMounted(async () => {
    const flow = $githubReturn.value;
    if (flow?.purpose !== "login") return;
    window.addEventListener("pagehide", stop, { once: true });
    if ("error" in flow) {
      notice.value = `github.${flow.error}`;
      $githubReturn.value = undefined;
      return;
    }
    notice.value = "github.signingIn";
    const auth = getAuthClient();
    try {
      const result = await auth.finishGitHub(
        { purpose: "login", handle: flow.handle },
        request.signal,
      );
      if (request.signal.aborted || $githubReturn.value !== flow) return;
      const current = auth.getSnapshot();
      if (!result.ok) notice.value = failureMessage(result.code);
      else if (
        !result.value ||
        current.needsReconciliation ||
        current.identity?.user_id !== result.value.identity.user_id
      )
        notice.value = "github.invalid";
      else {
        notice.value = undefined;
        if (result.value.oidc_request) {
          returnToConsent(result.value.oidc_request);
          return;
        }
      }
      $githubReturn.value = undefined;
    } catch (error) {
      if (!request.signal.aborted) throw error;
    }
  });
  return notice;
}
