import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { onBeforeRouteLeave, onBeforeRouteUpdate } from "vue-router";
import { getAuthClient } from "~/features/auth/session/client";
import type { OAuthFailure, OAuthProvider } from "~/features/auth/session/oauth";
import { loginCapabilities } from "~/features/terminal/client-auth";
import type { TerminalSession } from "~/features/terminal/core/session";
import type { MessageKey } from "~/i18n";
import { returnToConsent } from "./useOidcLogin";

function failureMessage(code: OAuthFailure["code"]): MessageKey {
  switch (code) {
    case "already_authenticated":
      return "account.alreadyAuthenticated";
    case "write_coordination_unavailable":
      return "account.writeCoordinationUnavailable";
    case "rate_limited":
      return "auth.rateLimited";
    case "service_unavailable":
      return "oauth.unavailable";
    default:
      return "oauth.invalid";
  }
}

export function useOAuthLogin() {
  const { $oauthReturn } = useNuxtApp();
  const notice = ref<MessageKey>();
  const provider = ref<OAuthProvider>();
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
    const flow = $oauthReturn.value;
    if (flow?.purpose !== "login") return;
    provider.value = flow.provider;
    window.addEventListener("pagehide", stop, { once: true });
    if ("error" in flow) {
      notice.value = `oauth.${flow.error}`;
      $oauthReturn.value = undefined;
      return;
    }
    notice.value = "oauth.signingIn";
    const auth = getAuthClient();
    try {
      const result = await auth.finishOAuth(
        { provider: flow.provider, purpose: "login", handle: flow.handle },
        request.signal,
      );
      if (request.signal.aborted || $oauthReturn.value !== flow) return;
      const current = auth.getSnapshot();
      if (!result.ok) notice.value = failureMessage(result.code);
      else if (
        !result.value ||
        current.needsReconciliation ||
        current.identity?.user_id !== result.value.identity.user_id
      )
        notice.value = "oauth.invalid";
      else {
        notice.value = undefined;
        if (result.value.oidc_request) {
          returnToConsent(result.value.oidc_request);
          return;
        }
      }
      $oauthReturn.value = undefined;
    } catch (error) {
      if (!request.signal.aborted) throw error;
    }
  });
  return { notice, provider };
}

export function useQQShortcut(session: TerminalSession) {
  const guest = ref(false);
  const enabled = ref(false);
  let selected: OAuthProvider | undefined;
  watch(guest, async (available, _, cleanup) => {
    enabled.value = false;
    if (!available) return;
    const request = new AbortController();
    cleanup(() => request.abort());
    try {
      const capabilities = await loginCapabilities(request.signal);
      if (!request.signal.aborted) enabled.value = capabilities?.qq === true;
    } catch (error) {
      if (!request.signal.aborted) throw error;
    }
  });
  const suspend = () => {
    guest.value = false;
  };
  const restore = (event: PageTransitionEvent) => {
    if (event.persisted) void getAuthClient().revalidateSession();
  };
  onMounted(() => {
    window.addEventListener("pagehide", suspend);
    window.addEventListener("pageshow", restore);
  });
  onBeforeUnmount(() => {
    window.removeEventListener("pagehide", suspend);
    window.removeEventListener("pageshow", restore);
  });
  onBeforeRouteUpdate(() => {
    if (selected) session.cancel();
  });
  async function activate() {
    if (!enabled.value || !guest.value || session.running || session.application) return;
    selected = "qq";
    try {
      await session.execute("login");
    } finally {
      selected = undefined;
    }
  }
  return { enabled, guest, activate, shortcut: () => selected };
}
