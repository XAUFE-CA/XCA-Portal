<script setup lang="ts">
import { UiButton, UiCard, UiNotice, UiSpinner } from "@neoverse-ui/vue";
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import AuthEmailForm from "~/components/auth/AuthEmailForm.vue";
import PasskeyCredentialList from "~/components/auth/PasskeyCredentialList.vue";
import {
  getPasskeyWorkflow,
  type PasskeyManagementErrorCode,
  type PasskeyOperationOutcome,
  type PasskeyPhaseListener,
  type PasskeySummary,
  type PasskeyWorkflow,
} from "~/features/auth/passkey/workflow";
import { type AuthSnapshot, getAuthClient } from "~/features/auth/session/client";
import type { MessageKey } from "~/i18n";

const { capabilities, qa = false } = defineProps<{
  capabilities?: { management: boolean; authentication: boolean };
  qa?: boolean;
}>();

const { t } = useSiteLocale();
const email = ref("");
const invitation = ref("");
const code = ref("");
const snapshot = ref<AuthSnapshot>({
  status: "unknown",
  identity: null,
  needsReconciliation: false,
});
const credentials = ref<PasskeySummary[]>([]);
const supported = ref<boolean>();
const conditionalAvailable = ref(false);
const loginMethod = ref<"choice" | "email">("choice");
const cooldown = ref(0);
const activationGuide = ref(false);
let cooldownTimer: ReturnType<typeof setInterval> | undefined;
const running = ref("");
const cancelable = ref(false);
const notice = ref<{ tone: "error" | "success" | "info"; key: MessageKey; code?: string }>();
const workflow = shallowRef<PasskeyWorkflow>();
const cancelController = shallowRef<AbortController>();
let unsubscribe = () => {};
let stop = () => {};

const errorKeys: Record<PasskeyManagementErrorCode, MessageKey> = {
  unsupported: "passkeyQa.error.unsupported",
  cancelled: "passkeyQa.error.cancelled",
  invalid: "passkeyQa.error.invalid",
  security: "passkeyQa.error.security",
  network: "passkeyQa.error.network",
  already_authenticated: "account.alreadyAuthenticated",
  recovery_otp_required: "account.recoveryOtpRequired",
  authentication_required: "passkeyQa.error.authenticationRequired",
  recent_otp_required: "passkeyQa.error.recentOtpRequired",
  invalid_request: "passkeyQa.error.invalidRequest",
  invalid_or_expired_code: "passkeyQa.error.invalidCode",
  invalid_or_expired_registration: "passkeyQa.error.invalidRegistration",
  invalid_or_expired_step_up: "account.invalidStepUp",
  invalid_or_expired_authentication: "passkeyQa.error.invalidAuthentication",
  credential_exists: "passkeyQa.error.credentialExists",
  credential_not_found: "passkeyQa.error.credentialNotFound",
  operation_abandoned: "passkeyQa.error.operationAbandoned",
  rate_limited: "passkeyQa.error.rateLimited",
  service_unavailable: "passkeyQa.error.unavailable",
};

function showError(code: PasskeyManagementErrorCode) {
  notice.value = { tone: "error", key: errorKeys[code], code };
}

function showNotice(key: MessageKey, tone: "success" | "info" = "success") {
  notice.value = { tone, key };
}

function outcomeNotice(outcome: PasskeyOperationOutcome | "failed") {
  if (outcome === "registration_revoked")
    showNotice("passkeyQa.outcome.registrationRevoked", "info");
  else if (outcome === "revocation_committed")
    showNotice("passkeyQa.outcome.revocationCommitted", "info");
  else if (outcome === "failed") showNotice("passkeyQa.outcome.pending", "info");
}

async function loadCredentials(explicit = false) {
  const identity = snapshot.value.identity?.user;
  if (!capabilities?.management || !workflow.value || !identity) return;
  const result = await workflow.value.list();
  if (identity !== snapshot.value.identity?.user) return;
  if (result.ok) {
    credentials.value = result.value;
    return;
  }
  if (explicit && result.code !== "authentication_required") showError(result.code);
  if (result.code === "authentication_required") credentials.value = [];
}

async function withCeremony(
  name: string,
  task: (signal: AbortSignal, onPhase: PasskeyPhaseListener) => Promise<void>,
) {
  if (running.value) return;
  running.value = name;
  cancelable.value = true;
  notice.value = undefined;
  const controller = new AbortController();
  cancelController.value = controller;
  try {
    await task(controller.signal, (phase) => {
      cancelable.value = phase !== "submit";
    });
  } catch (error) {
    showError(
      error instanceof DOMException && error.name === "AbortError" ? "cancelled" : "network",
    );
  } finally {
    if (cancelController.value === controller) cancelController.value = undefined;
    running.value = "";
    cancelable.value = false;
  }
}

function syncCooldown() {
  cooldown.value = getAuthClient().codeRetryAfter(email.value);
}

watch(email, syncCooldown);

async function requestCodeWithFlow() {
  if (!email.value.trim()) return showError("invalid_request");
  if (running.value || cooldown.value || snapshot.value.status !== "guest") return;
  await withCeremony("request", async (signal, phase) => {
    phase("submit");
    const result = await getAuthClient().requestCode(
      {
        email: email.value.trim(),
        ...(invitation.value.trim() ? { invitation: invitation.value.trim() } : {}),
      },
      signal,
    );
    syncCooldown();
    if (!result.ok) return showError(result.code);
    flowForActivation = Boolean(invitation.value.trim());
    currentFlow.value = result.value.flow_id;
    code.value = "";
    showNotice("auth.codeSent", "info");
  });
}

async function verifyCode() {
  if (running.value || snapshot.value.status !== "guest") return;
  if (!currentFlow.value || !/^\d{6}$/.test(code.value.trim())) {
    return showError("invalid_request");
  }
  await withCeremony("verify", async (signal, phase) => {
    phase("submit");
    const result = await getAuthClient().verifyCode(
      {
        flow_id: currentFlow.value,
        code: code.value.trim(),
      },
      signal,
    );
    if (!result.ok) return showError(result.code);
    activationGuide.value =
      flowForActivation && Boolean(capabilities?.management && supported.value);
    flowForActivation = false;
    currentFlow.value = "";
    code.value = "";
    invitation.value = "";
    email.value = "";
    showNotice("passkeyQa.notice.otpLoggedIn");
  });
}

// Keep the opaque request ID in memory for the current tab only.
// 不透明的请求 ID 只保留在当前标签页内存中。
const currentFlow = ref("");
let flowForActivation = false;

async function register() {
  if (!workflow.value) return;
  await withCeremony("register", async (signal, onPhase) => {
    if (!workflow.value) return;
    let result = await workflow.value.register(signal, onPhase);
    if (!result.ok && result.code === "recent_otp_required" && credentials.value.length > 0) {
      const grant = await workflow.value.stepUp("register", signal, onPhase);
      if (!grant.ok) return showError(grant.code);
      result = await workflow.value.register(signal, onPhase, grant.value);
    }
    if (!result.ok) return showError(result.code);
    showNotice("passkeyQa.notice.registered");
    await loadCredentials();
  });
}

async function login(conditional = false) {
  if (!workflow.value || snapshot.value.status !== "guest" || !supported.value) return;
  await withCeremony("login", async (signal, onPhase) => {
    if (conditional) document.getElementById("qa-email")?.focus();
    const result = await workflow.value?.login(
      signal,
      onPhase,
      conditional ? "conditional" : undefined,
    );
    if (!result) return;
    if (!result.ok) {
      if (result.code === "already_authenticated") await getAuthClient().getSession(signal);
      return showError(result.code);
    }
    showNotice("passkeyQa.notice.loggedIn");
    await loadCredentials();
  });
}

async function revoke(id: string) {
  if (!workflow.value) return;
  await withCeremony("revoke", async (signal, onPhase) => {
    if (!workflow.value) return;
    onPhase("submit");
    let result = await workflow.value.revoke(id, signal);
    if (!result.ok && result.code === "recent_otp_required") {
      if (credentials.value.length === 1) return showError("recovery_otp_required");
      if (supported.value) {
        const grant = await workflow.value.stepUp("revoke", signal, onPhase);
        if (!grant.ok) return showError(grant.code);
        result = await workflow.value.revoke(id, signal, grant.value);
      }
    }
    if (!result.ok) return showError(result.code);
    showNotice("passkeyQa.notice.revoked");
    await loadCredentials();
  });
}

async function logout(next: "choice" | "email" = "choice") {
  if (running.value || snapshot.value.status !== "authenticated") return;
  await withCeremony("logout", async (signal, phase) => {
    phase("submit");
    const result = await getAuthClient().logout(signal);
    if (!result.ok) return showError(result.code);
    credentials.value = [];
    loginMethod.value = next;
    activationGuide.value = false;
    showNotice("passkeyQa.notice.loggedOut");
  });
}

function cancel() {
  cancelController.value?.abort();
}

onMounted(async () => {
  const auth = getAuthClient();
  workflow.value = getPasskeyWorkflow();
  supported.value = workflow.value.supported();
  void workflow.value.conditionalAvailable().then((available) => {
    conditionalAvailable.value = available;
  });
  unsubscribe = auth.subscribe((next) => {
    const prior = snapshot.value.identity?.user;
    snapshot.value = next;
    if (next.status === "guest") credentials.value = [];
    if (next.status === "authenticated" && next.identity?.user !== prior) {
      // A sibling tab may have completed authentication while this ceremony was idle.
      // 另一标签页可能在本标签页等待期间完成认证。
      if (running.value === "login" && cancelable.value) cancel();
      if (running.value !== "verify" && running.value !== "login") {
        currentFlow.value = "";
        flowForActivation = false;
        code.value = "";
        invitation.value = "";
        email.value = "";
      }
      void loadCredentials();
    }
  });
  snapshot.value = auth.getSnapshot();
  stop = auth.start();
  cooldownTimer = setInterval(syncCooldown, 250);
  const outcome = await workflow.value.settle();
  outcomeNotice(outcome);
  if (snapshot.value.status === "authenticated") void loadCredentials();
  syncCooldown();
});

watch(
  () => capabilities?.management,
  (available) => {
    if (available) void loadCredentials();
  },
);

onBeforeUnmount(() => {
  if (cooldownTimer !== undefined) clearInterval(cooldownTimer);
  cancelController.value?.abort();
  unsubscribe();
  stop();
});

useSeoMeta({
  title: () => t(qa ? "passkeyQa.title" : "account.title"),
  robots: "noindex,nofollow",
});
</script>

<template>
  <section
    class="passkey-qa page-container"
    :data-web-authn="supported === undefined ? 'checking' : supported ? 'supported' : 'unsupported'"
  >
    <UiCard as="article" surface="auto" class="passkey-qa__card" aria-labelledby="passkey-qa-title">
      <header class="passkey-qa__header">
        <p v-if="qa" class="passkey-qa__flag">{{ t("passkeyQa.optIn") }}</p>
        <h1 id="passkey-qa-title">{{ t(qa ? "passkeyQa.title" : "account.title") }}</h1>
        <p class="passkey-qa__hint">
          {{ t(qa ? "passkeyQa.description" : "account.description") }}
        </p>
      </header>

      <UiNotice
        v-if="supported === false && (qa || capabilities?.authentication)"
        class="passkey-qa__unsupported"
        variant="danger"
        role="alert"
      >
        {{ t("passkeyQa.error.unsupported") }}
      </UiNotice>

      <section class="passkey-qa__section" aria-labelledby="passkey-qa-session">
        <h2 id="passkey-qa-session">{{ t("passkeyQa.session") }}</h2>
        <p class="passkey-qa__status" data-testid="qa-status" :data-status="snapshot.status">
          <template v-if="snapshot.status === 'authenticated' && snapshot.identity">
            {{ t("passkeyQa.authenticated") }}
            <strong data-testid="qa-identity">{{ snapshot.identity.user }}</strong>
          </template>
          <template v-else-if="snapshot.status === 'guest'">{{ t("passkeyQa.guest") }}</template>
          <template v-else-if="snapshot.status === 'error'">
            {{ t("passkeyQa.error.unavailable") }}
            <UiButton variant="ghost" @click="getAuthClient().getSession()">
              {{ t("passkeyQa.refresh") }}
            </UiButton>
          </template>
          <template v-else>
            <UiSpinner size="sm" :label="t('passkeyQa.checking')" />
          </template>
        </p>
        <UiNotice
          v-if="snapshot.needsReconciliation"
          class="passkey-qa__warning"
          variant="warning"
          role="status"
        >
          {{ t("passkeyQa.reconcile") }}
        </UiNotice>
        <div v-if="snapshot.status === 'authenticated'" class="passkey-qa__actions">
          <UiButton
            data-testid="qa-logout"
            variant="secondary"
            :disabled="Boolean(running)"
            @click="logout()"
          >
            {{ t(qa ? "passkeyQa.logout" : "account.changeAccount") }}
          </UiButton>
        </div>
      </section>

      <section
        v-if="snapshot.status === 'guest'"
        class="passkey-qa__section"
        aria-labelledby="auth-method-title"
      >
        <h2 id="auth-method-title">{{ t("account.method") }}</h2>
        <div class="passkey-qa__actions">
          <UiButton
            v-if="capabilities?.authentication && supported"
            data-testid="qa-login"
            :disabled="Boolean(running)"
            :loading="running === 'login'"
            @click="login()"
          >
            {{ t("passkeyQa.login") }}
          </UiButton>
          <UiButton
            v-if="loginMethod !== 'email'"
            data-testid="qa-choose-email"
            variant="secondary"
            :disabled="Boolean(running)"
            @click="loginMethod = 'email'"
          >
            {{ t("account.emailMethod") }}
          </UiButton>
        </div>
      </section>

      <AuthEmailForm
        v-if="snapshot.status === 'guest' && loginMethod === 'email'"
        v-model:email="email"
        v-model:invitation="invitation"
        v-model:code="code"
        :running="running"
        :cooldown="cooldown"
        :current-flow="currentFlow"
        :allow-conditional="Boolean(capabilities?.authentication && conditionalAvailable)"
        @request="requestCodeWithFlow"
        @verify="verifyCode"
        @conditional="login(true)"
      />

      <section
        v-if="snapshot.status === 'authenticated' && capabilities?.management"
        class="passkey-qa__section"
        aria-labelledby="passkey-qa-passkey"
      >
        <h2 id="passkey-qa-passkey">{{ t("passkeyQa.passkeyTitle") }}</h2>
        <UiNotice v-if="activationGuide" variant="info">{{
          t("account.activationGuide")
        }}</UiNotice>
        <div class="passkey-qa__actions">
          <UiButton
            v-if="capabilities?.management"
            data-testid="qa-register"
            :disabled="!supported || Boolean(running)"
            :loading="running === 'register'"
            @click="register"
          >
            {{ t("passkeyQa.register") }}
          </UiButton>
        </div>
        <p class="passkey-qa__hint">{{ t("passkeyQa.cancelHint") }}</p>
      </section>

      <section
        v-if="snapshot.status === 'authenticated' && capabilities?.management"
        class="passkey-qa__section"
        aria-labelledby="passkey-qa-credentials"
      >
        <div class="passkey-qa__section-heading">
          <h2 id="passkey-qa-credentials">{{ t("passkeyQa.credentials") }}</h2>
          <UiButton
            data-testid="qa-refresh"
            variant="ghost"
            size="sm"
            :disabled="Boolean(running)"
            @click="loadCredentials(true)"
          >
            {{ t("passkeyQa.refresh") }}
          </UiButton>
        </div>
        <PasskeyCredentialList
          :credentials="credentials"
          :running="Boolean(running)"
          @revoke="revoke"
        />
      </section>

      <UiButton
        v-if="
          snapshot.status === 'authenticated' &&
          (notice?.code === 'recent_otp_required' || notice?.code === 'recovery_otp_required')
        "
        variant="secondary"
        :disabled="Boolean(running)"
        @click="logout('email')"
      >
        {{ t("account.otpRecovery") }}
      </UiButton>

      <UiButton
        v-if="running && cancelable && cancelController"
        data-testid="qa-cancel"
        variant="ghost"
        @click="cancel"
      >
        {{ t("passkeyQa.cancel") }}
      </UiButton>

      <UiNotice
        v-if="notice"
        class="passkey-qa__notice"
        data-testid="qa-message"
        :data-code="notice.code"
        :data-tone="notice.tone"
        :variant="
          notice.tone === 'error' ? 'danger' : notice.tone === 'success' ? 'success' : 'info'
        "
        :role="notice.tone === 'error' ? 'alert' : 'status'"
        aria-live="polite"
      >
        {{ t(notice.key) }}
      </UiNotice>
    </UiCard>
  </section>
</template>

<style src="./auth-panel.css"></style>
