<script setup lang="ts">
import { UiButton, UiDivider, UiField, UiInput, UiNotice } from "@neoverse-ui/vue";
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { type ManagementScope, managementEmail } from "~/features/account/management-email";
import { getAuthClient } from "~/features/auth/session/client";
import type { AcceptedCode } from "~/features/auth/session/http";
import type { MessageKey } from "~/i18n";

const props = defineProps<{
  purpose: ManagementScope;
  userId: string;
  hint: MessageKey;
  revoke?: boolean;
  disabled: boolean;
}>();
const emit = defineEmits<{ verified: []; cancel: []; readOnly: [] }>();
const resendAt = defineModel<number>("resendAt", { required: true });
const { t } = useSiteLocale();
const challenge = shallowRef<AcceptedCode>();
const code = ref("");
const error = ref<MessageKey>();
const pending = ref<"send" | "verify">();
const blocked = computed(() => props.disabled || !!pending.value);
const resendIn = ref(0);
const ready = computed(() => !!challenge.value && /^\d{6}$/.test(code.value.trim()));
const life = new AbortController();
let clock: number;

function tick() {
  const now = Date.now();
  resendIn.value = Math.max(0, Math.ceil((resendAt.value - now) / 1000));
  if (challenge.value && Date.parse(challenge.value.expires_at) <= now && !pending.value) {
    challenge.value = undefined;
    code.value = "";
    error.value = "oauth.codeExpired";
  }
}

function readOnly() {
  if (props.purpose === "admin") error.value = "account.writeCoordinationUnavailable";
  else {
    emit("cancel");
    emit("readOnly");
  }
}

async function run(action: "send" | "verify") {
  tick();
  if (blocked.value || (action === "send" ? resendIn.value : !ready.value)) return;
  const proof =
    action === "verify" && challenge.value
      ? { flow_id: challenge.value.flow_id, code: code.value.trim() }
      : undefined;
  pending.value = action;
  code.value = "";
  error.value = undefined;
  try {
    const result = await managementEmail(props.purpose, props.userId, proof, life.signal);
    if (life.signal.aborted) return;
    if (result.ok) {
      if (!result.challenge) return emit("verified");
      challenge.value = result.challenge;
      resendAt.value = Date.now() + (result.challenge.retryAfterSeconds ?? 0) * 1000;
    } else if (result.code === "authentication_required") {
      emit("cancel");
      void getAuthClient().revalidateSession();
    } else if (result.code === "write_coordination_unavailable") {
      readOnly();
    } else if (result.code === "rate_limited") {
      if (!proof && result.retryAfterSeconds)
        resendAt.value = Date.now() + result.retryAfterSeconds * 1000;
      error.value = "auth.rateLimited";
    } else if (result.code === "invalid_or_expired_code") error.value = "auth.retryCode";
    else error.value = proof ? "oauth.verifyFailed" : "accountCenter.codeFailed";
  } catch (cause) {
    if (!life.signal.aborted) throw cause;
  } finally {
    pending.value = undefined;
    tick();
  }
}

watch(resendAt, tick, { immediate: true });
onMounted(() => {
  clock = window.setInterval(tick, 1000);
});
onBeforeUnmount(() => {
  life.abort();
  clearInterval(clock);
});
</script>

<template>
  <div class="management-email" :aria-busy="!!pending">
    <UiDivider decorative />
    <p class="account-panel__hint" role="status">
      {{ t(challenge ? "accountCenter.codeSent" : hint) }}
    </p>
    <UiField
      v-if="challenge"
      v-slot="{ controlAttrs }"
      :control-id="`account-${purpose}-email-code`"
      :label="t('oauth.emailCode')"
      required
    >
      <UiInput
        v-bind="controlAttrs"
        v-model="code"
        :data-testid="`${purpose}-email-code`"
        inputmode="numeric"
        autocomplete="one-time-code"
        :disabled="blocked"
        :validation="error === 'auth.retryCode' ? 'error' : 'none'"
        @update:model-value="error = undefined"
        @keydown.enter.stop.prevent="run('verify')"
      />
    </UiField>
    <UiNotice v-if="error" variant="danger" role="alert">{{ t(error) }}</UiNotice>
    <div class="management-email__actions" data-neoverse-locale-group>
      <UiButton
        v-if="challenge"
        type="button"
        @click="run('verify')"
        :variant="revoke ? 'danger' : 'primary'"
        :data-testid="`${purpose}-email-verify`"
        :disabled="blocked || !ready"
        :loading="pending === 'verify'"
      >
        {{ t(revoke ? "passkey.verifyRevoke" : "oauth.verify") }}
      </UiButton>
      <UiButton
        type="button"
        :data-testid="`${purpose}-email-send`"
        :variant="challenge ? 'secondary' : 'primary'"
        :loading="pending === 'send'"
        :disabled="blocked || resendIn > 0"
        @click="run('send')"
      >
        {{
          resendIn
            ? t("account.resendIn", { seconds: resendIn })
            : t(challenge ? "accountCenter.resendCode" : "auth.sendCode")
        }}
      </UiButton>
      <UiButton
        type="button"
        variant="ghost"
        :data-testid="`${purpose}-email-cancel`"
        :disabled="!!pending"
        @click="emit('cancel')"
      >
        {{ t("interaction.cancel") }}
      </UiButton>
    </div>
  </div>
</template>

<style scoped>
.management-email {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--neoverse-space-4);
}
.management-email__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--neoverse-space-3);
}
</style>
