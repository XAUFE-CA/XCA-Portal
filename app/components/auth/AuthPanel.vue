<script setup lang="ts">
import { UiButton, UiCard, UiNotice } from "@neoverse-ui/vue";
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import AccountReveal from "~/components/account/AccountReveal.vue";
import AccountTotp from "~/components/account/AccountTotp.vue";
import AuthSessionStatus from "~/components/auth/AuthSessionStatus.vue";
import PasskeyCredentialList from "~/components/auth/PasskeyCredentialList.vue";
import { usePasskeyInventory } from "~/composables/usePasskeyInventory";
import {
  getPasskeyWorkflow,
  type PasskeyManagementErrorCode,
  type PasskeyOperationOutcome,
  type PasskeyPhaseListener,
  type PasskeyWorkflow,
} from "~/features/auth/passkey/workflow";
import { type AuthSnapshot, getAuthClient } from "~/features/auth/session/client";
import type { MessageKey } from "~/i18n";
import "./auth-panel.css";

const { capabilities, checkingCapabilities, signedInWith } = defineProps<{
  capabilities?: { management: boolean; authentication: boolean };
  checkingCapabilities?: boolean;
  signedInWith?: string;
}>();

const emit = defineEmits<{ busy: [value: boolean]; recovery: [value: boolean]; retry: [] }>();
const { t } = useSiteLocale();
const snapshot = ref<AuthSnapshot>({
  status: "unknown",
  identity: null,
  needsReconciliation: false,
});
const inventory = usePasskeyInventory(
  () => (snapshot.value.status === "authenticated" ? snapshot.value.identity?.user_id : undefined),
  () => capabilities?.management === true,
);
const { credentials, state: credentialState } = inventory;
const supported = ref<boolean>();
const writesReady = ref<boolean>();
const running = ref("");
watch(running, (name) => emit("busy", Boolean(name)), { flush: "sync" });
const cancelable = ref(false);
const notice = ref<{ tone: "error" | "success" | "info"; key: MessageKey; code?: string }>();
const workflow = shallowRef<PasskeyWorkflow>();
const cancelController = shallowRef<AbortController>();
let unsubscribe = () => {};
let stop = () => {};

const errorKeys: Record<PasskeyManagementErrorCode, MessageKey> = {
  unsupported: "passkey.error.unsupported",
  cancelled: "passkey.error.cancelled",
  invalid: "passkey.error.invalid",
  security: "passkey.error.security",
  network: "passkey.error.network",
  already_authenticated: "account.alreadyAuthenticated",
  recovery_otp_required: "account.recoveryOtpRequired",
  authentication_required: "passkey.error.authenticationRequired",
  recent_otp_required: "passkey.error.recentOtpRequired",
  invalid_request: "passkey.error.invalidRequest",
  invalid_or_expired_code: "passkey.error.invalidCode",
  invalid_or_expired_registration: "passkey.error.invalidRegistration",
  invalid_or_expired_step_up: "account.invalidStepUp",
  invalid_or_expired_authentication: "passkey.error.invalidAuthentication",
  credential_exists: "passkey.error.credentialExists",
  credential_not_found: "passkey.error.credentialNotFound",
  operation_abandoned: "passkey.error.operationAbandoned",
  rate_limited: "passkey.error.rateLimited",
  service_unavailable: "passkey.error.unavailable",
  write_coordination_unavailable: "account.writeCoordinationUnavailable",
};

function showError(code: PasskeyManagementErrorCode) {
  if (code === "write_coordination_unavailable") {
    writesReady.value = false;
    return;
  }
  notice.value = { tone: "error", key: errorKeys[code], code };
}

function showNotice(key: MessageKey, tone: "success" | "info" = "success") {
  notice.value = { tone, key };
}

function outcomeNotice(outcome: PasskeyOperationOutcome | "failed") {
  if (outcome === "registration_revoked") showNotice("passkey.outcome.registrationRevoked", "info");
  else if (outcome === "revocation_committed")
    showNotice("passkey.outcome.revocationCommitted", "info");
  else if (outcome === "failed") showNotice("passkey.outcome.pending", "info");
}

async function loadCredentials(explicit = false) {
  const error = await inventory.load();
  if (explicit && error && error !== "authentication_required") showError(error);
}

async function withCeremony(
  name: string,
  task: (signal: AbortSignal, onPhase: PasskeyPhaseListener) => Promise<void>,
) {
  if (running.value || writesReady.value !== true) return;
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

async function register() {
  if (!workflow.value) return;
  await withCeremony("register", async (signal, onPhase) => {
    if (!workflow.value) return;
    let result = await workflow.value.register(signal, onPhase);
    if (
      !result.ok &&
      result.code === "recent_otp_required" &&
      (credentials.value?.length ?? 0) > 0
    ) {
      const grant = await workflow.value.stepUp("register", signal, onPhase);
      if (!grant.ok) return showError(grant.code);
      result = await workflow.value.register(signal, onPhase, grant.value);
    }
    if (!result.ok) return showError(result.code);
    showNotice("passkey.notice.registered");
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
      if ((credentials.value?.length ?? 0) === 1) return showError("recovery_otp_required");
      if (supported.value) {
        const grant = await workflow.value.stepUp("revoke", signal, onPhase);
        if (!grant.ok) return showError(grant.code);
        result = await workflow.value.revoke(id, signal, grant.value);
      }
    }
    if (!result.ok) return showError(result.code);
    showNotice("passkey.notice.revoked");
    await loadCredentials();
  });
}

async function logout(recover = false) {
  if (running.value || snapshot.value.status !== "authenticated") return;
  await withCeremony("logout", async (signal, phase) => {
    phase("submit");
    if (recover) emit("recovery", true);
    const result = await getAuthClient().logout(signal);
    if (!result.ok) {
      if (recover) emit("recovery", false);
      return showError(result.code);
    }
    inventory.reset();
    showNotice("passkey.notice.loggedOut");
  });
}

function cancel() {
  cancelController.value?.abort();
}

onMounted(async () => {
  const auth = getAuthClient();
  workflow.value = getPasskeyWorkflow();
  supported.value = workflow.value.supported();
  unsubscribe = auth.subscribe((next) => {
    const prior = snapshot.value.identity?.user_id;
    snapshot.value = next;
    if (next.status === "guest" || prior !== next.identity?.user_id) inventory.reset();
    if (next.status === "authenticated" && next.identity?.user_id !== prior) {
      void loadCredentials();
    }
  });
  snapshot.value = auth.getSnapshot();
  stop = auth.start();
  if (snapshot.value.status === "authenticated") void loadCredentials();
  writesReady.value = await auth.canCoordinateWrites();
  if (writesReady.value) outcomeNotice(await workflow.value.settle());
});

watch(
  () => capabilities?.management,
  (available) => {
    if (available) void loadCredentials();
    else inventory.reset();
  },
);

onBeforeUnmount(() => {
  emit("busy", false);
  cancelController.value?.abort();
  unsubscribe();
  stop();
});
</script>

<template>
  <section
    class="auth-panel"
    :data-web-authn="supported === undefined ? 'checking' : supported ? 'supported' : 'unsupported'"
  >
    <UiCard as="article" surface="auto" class="auth-panel__card" aria-labelledby="workspace-title">
      <UiNotice
        v-if="supported === false && (capabilities?.authentication || capabilities?.management)"
        class="auth-panel__unsupported"
        variant="danger"
        role="alert"
      >
        {{ t("passkey.error.unsupported") }}
      </UiNotice>

      <AuthSessionStatus
        :snapshot="snapshot"
        :signed-in-with="signedInWith"
        :running="Boolean(running)"
        :writes-ready="writesReady"
        @refresh="getAuthClient().getSession()"
        @logout="logout()"
      />

      <AccountTotp
        v-if="snapshot.status === 'authenticated'"
        :disabled="writesReady !== true || (running !== '' && running !== 'totp')"
        @busy="running = $event ? 'totp' : ''"
        @read-only="writesReady = false"
        @recover="logout(true)"
      />

      <AccountReveal
        v-if="snapshot.status === 'authenticated'"
        :loading="!!checkingCapabilities"
        :label="t('accountCenter.checkingPasskeys')"
        variant="details"
      >
        <section class="auth-panel__section" aria-labelledby="auth-panel-passkey">
          <div class="auth-panel__section-heading">
            <h2 id="auth-panel-passkey">
              {{ t("accountCenter.passkey") }}
            </h2>
            <UiButton
              v-if="capabilities?.management"
              data-testid="qa-register"
              :disabled="!supported || writesReady !== true || Boolean(running)"
              :loading="running === 'register'"
              @click="register"
            >
              {{ t("accountCenter.passkeyRegister") }}
            </UiButton>
          </div>
          <p v-if="capabilities?.management === false" class="auth-panel__hint" role="status">
            {{ t("accountCenter.passkeyManagementOff") }}
          </p>
          <div v-else-if="!capabilities?.management" class="auth-panel__actions">
            <span role="status">{{ t("accountCenter.passkeyCheckFailed") }}</span>
            <UiButton variant="secondary" size="sm" @click="emit('retry')">
              {{ t("accountCenter.retry") }}
            </UiButton>
          </div>
        </section>

        <PasskeyCredentialList
          v-if="capabilities?.management"
          :credentials="credentials"
          :state="credentialState"
          :running="Boolean(running)"
          :read-only="writesReady !== true"
          @refresh="loadCredentials(true)"
          @revoke="revoke"
        />
      </AccountReveal>

      <UiButton
        v-if="
          snapshot.status === 'authenticated' &&
          (notice?.code === 'recent_otp_required' || notice?.code === 'recovery_otp_required')
        "
        variant="secondary"
        :disabled="Boolean(running) || writesReady !== true"
        @click="logout(true)"
      >
        {{ t("account.otpRecovery") }}
      </UiButton>

      <UiButton
        v-if="running && cancelable && cancelController"
        data-testid="qa-cancel"
        variant="ghost"
        @click="cancel"
      >
        {{ t("passkey.cancel") }}
      </UiButton>

      <UiNotice
        v-if="notice"
        class="auth-panel__notice"
        data-testid="qa-message"
        :data-code="notice.code"
        :data-tone="notice.tone"
        :variant="notice.tone === 'error' ? 'danger' : notice.tone"
        :role="notice.tone === 'error' ? 'alert' : 'status'"
        aria-live="polite"
      >
        {{ t(notice.key) }}
      </UiNotice>
    </UiCard>
  </section>
</template>
