<script setup lang="ts">
import { UiButton, UiCard, UiNotice, UiStack } from "@neoverse-ui/vue";
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import AccountOAuth from "~/components/account/AccountOAuth.vue";
import AccountReveal from "~/components/account/AccountReveal.vue";
import AccountTotp from "~/components/account/AccountTotp.vue";
import ManagementEmailForm from "~/components/account/ManagementEmailForm.vue";
import AuthSessionStatus from "~/components/auth/AuthSessionStatus.vue";
import PasskeyCredentialList from "~/components/auth/PasskeyCredentialList.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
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

const emit = defineEmits<{
  busy: [value: boolean];
  retry: [];
  totpRemoved: [];
}>();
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
type PasskeyAction = { action: "register" } | { action: "revoke"; id: string };
const emailIntent = shallowRef<{ userId: string; target: PasskeyAction }>();
const resendAt = ref(0);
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
    running.value = emailIntent.value ? "email" : "";
    cancelable.value = false;
  }
}

function cancelEmail() {
  emailIntent.value = undefined;
  if (running.value === "email") running.value = "";
}

function resumePasskey() {
  const intent = emailIntent.value;
  cancelEmail();
  if (intent && snapshot.value.identity?.user_id === intent.userId)
    void managePasskey(intent.target, true);
}

function canStepUp(target: PasskeyAction) {
  const count = credentials.value?.length ?? 0;
  return supported.value && count >= (target.action === "register" ? 1 : 2);
}

async function managePasskey(target: PasskeyAction, verified = false) {
  const client = workflow.value;
  const userId = snapshot.value.identity?.user_id;
  if (!client || !userId || snapshot.value.needsReconciliation) return;
  await withCeremony(target.action, async (signal, onPhase) => {
    const perform = (grant?: string) => {
      if (target.action === "register") return client.register(signal, onPhase, grant);
      onPhase("submit");
      return client.revoke(target.id, signal, grant);
    };
    const askEmail = () => {
      if (!signal.aborted && snapshot.value.identity?.user_id === userId)
        emailIntent.value = { userId, target };
    };
    let result = await perform();
    if (!verified && !result.ok && result.code === "recent_otp_required" && canStepUp(target)) {
      const grant = await client.stepUp(target.action, signal, onPhase);
      if (!grant.ok) {
        if (
          !signal.aborted &&
          [
            "cancelled",
            "unsupported",
            "recent_otp_required",
            "invalid_or_expired_step_up",
          ].includes(grant.code)
        )
          return askEmail();
        return showError(grant.code);
      }
      result = await perform(grant.value);
    }
    if (!result.ok) {
      if (
        !verified &&
        (result.code === "recovery_otp_required" || result.code === "recent_otp_required")
      )
        return askEmail();
      return showError(result.code);
    }
    showNotice(
      target.action === "register" ? "passkey.notice.registered" : "passkey.notice.revoked",
    );
    await loadCredentials();
  });
}

async function logout() {
  if (running.value || snapshot.value.status !== "authenticated") return;
  await withCeremony("logout", async (signal, phase) => {
    phase("submit");
    const result = await getAuthClient().logout(signal, snapshot.value.identity?.user_id);
    if (!result.ok) return showError(result.code);
    inventory.reset();
    showNotice("passkey.notice.loggedOut");
  });
}

function cancel() {
  cancelController.value?.abort();
}

onMounted(async () => {
  const auth = getAuthClient();
  window.addEventListener("pagehide", cancelEmail);
  workflow.value = getPasskeyWorkflow();
  supported.value = workflow.value.supported();
  unsubscribe = auth.subscribe((next) => {
    const prior = snapshot.value.identity?.user_id;
    snapshot.value = next;
    if (
      next.status !== "authenticated" ||
      next.needsReconciliation ||
      prior !== next.identity?.user_id
    ) {
      cancelEmail();
      resendAt.value = 0;
    }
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
    else {
      cancelEmail();
      inventory.reset();
    }
  },
);

onBeforeUnmount(() => {
  window.removeEventListener("pagehide", cancelEmail);
  emit("busy", false);
  cancelController.value?.abort();
  unsubscribe();
  stop();
});
</script>

<template>
  <article
    class="auth-panel account-security"
    aria-labelledby="workspace-title"
    :data-web-authn="supported === undefined ? 'checking' : supported ? 'supported' : 'unsupported'"
  >
    <slot />
    <AuthSessionStatus
      :snapshot="snapshot"
      :signed-in-with="signedInWith"
      :running="Boolean(running)"
      :writes-ready="writesReady"
      @refresh="getAuthClient().getSession()"
      @logout="logout()"
    />

    <AccountOAuth
      v-if="snapshot.status === 'authenticated' && snapshot.identity"
      :key="snapshot.identity.user_id"
      :identity="snapshot.identity"
      :disabled="writesReady !== true || (running !== '' && running !== 'oauth')"
      @busy="running = $event ? 'oauth' : ''"
      @read-only="writesReady = false"
    />

    <AccountTotp
      v-if="snapshot.status === 'authenticated'"
      :disabled="writesReady !== true || (running !== '' && running !== 'totp')"
      @busy="running = $event ? 'totp' : ''"
      @removed="emit('totpRemoved')"
      @read-only="writesReady = false"
    />

    <UiNotice
      v-if="supported === false && (capabilities?.authentication || capabilities?.management)"
      variant="danger"
      role="alert"
    >
      {{ t("passkey.error.unsupported") }}
    </UiNotice>
    <UiNotice
      v-if="notice"
      data-testid="qa-message"
      :data-code="notice.code"
      :data-tone="notice.tone"
      :variant="notice.tone === 'error' ? 'danger' : notice.tone"
      :role="notice.tone === 'error' ? 'alert' : 'status'"
      aria-live="polite"
    >
      {{ t(notice.key) }}
    </UiNotice>
    <div v-if="running && cancelable && cancelController" class="account-actions">
      <UiButton data-testid="qa-cancel" variant="ghost" @click="cancel">
        {{ t("passkey.cancel") }}
      </UiButton>
    </div>

    <UiCard
      v-if="snapshot.status === 'authenticated'"
      as="section"
      surface="auto"
      class="account-panel account-panel--wide"
      aria-labelledby="auth-panel-passkey"
    >
      <UiStack direction="row" align="center" justify="between" wrap="wrap" :gap="3">
        <h2 id="auth-panel-passkey" class="ui-section-title">
          <SiteIcon name="roles" aria-hidden="true" />
          {{ t("accountCenter.passkey") }}
        </h2>
        <UiButton
          v-if="!checkingCapabilities && capabilities?.management"
          data-testid="qa-register"
          :disabled="!supported || writesReady !== true || Boolean(running)"
          :loading="running === 'register'"
          @click="managePasskey({ action: 'register' })"
        >
          {{ t("accountCenter.passkeyRegister") }}
        </UiButton>
      </UiStack>
      <ManagementEmailForm
        v-if="emailIntent"
        v-model:resend-at="resendAt"
        purpose="passkeys"
        :user-id="emailIntent.userId"
        :hint="
          emailIntent.target.action === 'register'
            ? 'passkey.verifyRegister'
            : 'account.recoveryOtpRequired'
        "
        :revoke="emailIntent.target.action === 'revoke'"
        :disabled="writesReady !== true"
        @verified="resumePasskey"
        @cancel="cancelEmail"
        @read-only="writesReady = false"
      />
      <AccountReveal
        :loading="!!checkingCapabilities"
        :label="t('accountCenter.checkingPasskeys')"
        variant="credential"
      >
        <PasskeyCredentialList
          v-if="capabilities?.management"
          :credentials="credentials"
          :state="credentialState"
          :running="Boolean(running)"
          :read-only="writesReady !== true"
          @refresh="loadCredentials(true)"
          @revoke="managePasskey({ action: 'revoke', id: $event })"
        />
        <UiNotice v-else-if="capabilities?.management === false" variant="info" role="status">
          {{ t("accountCenter.passkeyManagementOff") }}
        </UiNotice>
        <UiNotice v-else variant="warning" role="status">
          {{ t("accountCenter.passkeyCheckFailed") }}
          <template #action>
            <UiButton variant="secondary" size="sm" @click="emit('retry')">
              {{ t("accountCenter.retry") }}
            </UiButton>
          </template>
        </UiNotice>
      </AccountReveal>
    </UiCard>
  </article>
</template>
