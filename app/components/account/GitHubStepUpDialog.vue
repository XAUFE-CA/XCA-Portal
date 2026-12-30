<script setup lang="ts">
import {
  UiButton,
  UiDialog,
  UiField,
  UiInput,
  UiNotice,
  UiRadioGroup,
  UiStack,
} from "@neoverse-ui/vue";
import { computed, useId, watch } from "vue";
import type { GitHubStepUp } from "~/features/account/github-step-up";
import type { GitHubBindings } from "~/features/auth/session/github";

const props = defineProps<{
  step: GitHubStepUp;
  available: GitHubBindings["verification"];
  name: string;
  disabled: boolean;
}>();
const emit = defineEmits<{ cancel: [] }>();
const { t } = useSiteLocale();
const field = useId();
const form = useId();
const {
  method,
  pending,
  passkey,
  sent,
  code,
  resendIn,
  retryIn,
  ready,
  error,
  edit,
  options,
  submit,
} = props.step;
const methods = computed(() => {
  const items = [{ value: "email", label: t("github.emailMethod") }];
  if (props.available.passkey) items.push({ value: "passkey", label: t("accountCenter.passkey") });
  if (props.available.totp) items.push({ value: "totp", label: t("accountCenter.totp") });
  return items;
});
const initialEmail = computed(() => method.value === "email" && !sent.value);
const blocked = computed(() => props.disabled || !!pending.value);
const invalid = computed(() => error.value === "auth.retryCode");
const unsupported = computed(() => method.value === "passkey" && !props.step.browser.supported());
const sendLabel = computed(() =>
  resendIn.value
    ? t("account.resendIn", { seconds: resendIn.value })
    : t(sent.value ? "accountCenter.resendCode" : "auth.sendCode"),
);

watch(
  pending,
  (phase, previous) => {
    if (phase || (previous !== "send" && previous !== "verify")) return;
    if (method.value !== "passkey") document.getElementById(field)?.focus();
  },
  { flush: "post" },
);
</script>

<template>
  <UiDialog
    open
    :title="t('github.verifyTitle')"
    :description="t(`github.verify.${step.target.purpose}`, { name })"
    @update:open="!$event && emit('cancel')"
  >
    <form
      :id="form"
      data-testid="github-step-up"
      autocomplete="off"
      novalidate
      :aria-busy="!!pending"
      @submit.prevent="!blocked && !initialEmail && submit()"
    >
      <UiStack :gap="4">
        <UiRadioGroup
          v-if="methods.length > 1"
          name="github-verification-method"
          :aria-label="t('github.method')"
          :options="methods"
          :model-value="method"
          :disabled="disabled || (!!pending && pending !== 'prepare')"
          @update:model-value="step.choose($event, available)"
        />
        <p v-if="initialEmail" class="account-panel__hint">{{ t("github.emailHint") }}</p>
        <p v-else-if="method === 'passkey'" class="account-panel__hint" role="status">
          {{ t(pending === "prepare" ? "github.preparing" : "github.passkeyHint") }}
        </p>
        <UiField
          v-else
          v-slot="{ controlAttrs }"
          :control-id="field"
          :label="t(method === 'totp' ? 'accountTotp.code' : 'github.emailCode')"
          :validation="invalid ? 'error' : 'none'"
          :message="invalid ? t('auth.retryCode') : undefined"
          aria-live="polite"
          required
        >
          <UiStack direction="row" wrap="wrap" align="center" :gap="2">
            <UiInput
              v-bind="controlAttrs"
              class="github-code"
              data-testid="github-step-up-code"
              :model-value="code"
              type="password"
              autocomplete="one-time-code"
              autocorrect="off"
              :spellcheck="false"
              inputmode="numeric"
              maxlength="6"
              pattern="[0-9]{6}"
              :readonly="!!pending"
              :validation="invalid ? 'error' : 'none'"
              @update:model-value="edit"
            />
            <UiButton
              v-if="method === 'email'"
              type="button"
              variant="secondary"
              data-testid="github-step-up-send"
              :loading="pending === 'send'"
              :disabled="blocked || resendIn > 0"
              @click="options"
              >{{
                sendLabel
              }}</UiButton
            >
          </UiStack>
          <p v-if="method === 'email' && !error" class="account-panel__hint" role="status">
            {{ t("accountCenter.codeSent") }}
          </p>
        </UiField>
        <p v-if="retryIn" class="account-panel__hint">
          {{ t("account.rateLimited", { seconds: retryIn }) }}
        </p>
        <UiNotice v-else-if="error && !invalid" variant="warning" role="alert">
          {{ t(error) }}
        </UiNotice>
      </UiStack>
    </form>
    <template #footer>
      <UiButton variant="secondary" data-testid="github-step-up-cancel" @click="emit('cancel')">
        {{ t("interaction.cancel") }}
      </UiButton>
      <UiButton
        v-if="initialEmail"
        data-testid="github-step-up-send"
        :disabled="blocked || resendIn > 0"
        :loading="pending === 'send'"
        @click="options"
        >{{
          sendLabel
        }}</UiButton
      >
      <UiButton
        v-else
        type="submit"
        :form="form"
        data-testid="github-step-up-verify"
        :disabled="blocked || !ready || retryIn > 0 || unsupported"
        :loading="pending === 'verify' || pending === 'resume' || pending === 'prepare'"
      >
        {{
          t(method === "passkey" && !passkey && !pending ? "github.prepareAgain" : "github.verify")
        }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.github-code {
  flex: 1 1 10rem;
  min-inline-size: 0;
}
</style>
