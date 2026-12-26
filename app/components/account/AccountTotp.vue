<script setup lang="ts">
import { UiBadge, UiButton, UiField, UiInput, UiNotice } from "@neoverse-ui/vue";
import { computed, watch } from "vue";
import PulseQRCode from "~/components/activity/PulseQRCode.vue";
import { useTotp } from "~/features/account/use-totp";

const props = defineProps<{ disabled: boolean }>();
const emit = defineEmits<{ busy: [value: boolean]; readOnly: []; recover: [] }>();
const { t } = useSiteLocale();
const {
  status,
  setup,
  recovery,
  removing,
  code,
  error,
  removed,
  pending,
  editing,
  busy,
  run,
  submit,
  edit,
  dismiss,
} = useTotp(() => emit("readOnly"));
const blocked = computed(() => props.disabled || !!pending.value);
const fieldError = computed(() => error.value === "accountTotp.invalidCode");
watch(busy, (value) => emit("busy", value), { flush: "sync" });
</script>

<template>
  <section
    v-if="status?.enabled || (!status && error)"
    class="auth-panel__section account-totp"
    data-testid="account-totp"
    aria-labelledby="account-totp-title"
    :aria-busy="!!pending"
  >
    <div class="auth-panel__section-heading">
      <div class="auth-panel__actions">
        <h2 id="account-totp-title">{{ t("accountTotp.title") }}</h2>
        <UiBadge v-if="status?.bound" variant="success">{{ t("accountTotp.bound") }}</UiBadge>
      </div>
      <template v-if="status && !editing && !recovery && error !== 'accountTotp.recentEmail'">
        <UiButton
          v-if="status.bound"
          variant="secondary"
          data-testid="totp-remove"
          :disabled="blocked"
          @click="
            dismiss();
            removing = true;
          "
        >
          {{ t("accountTotp.remove") }}
        </UiButton>
        <UiButton
          v-else
          data-testid="totp-setup"
          :disabled="blocked"
          :loading="pending === 'setup'"
          @click="run({ action: 'setup' })"
        >
          {{ t("accountTotp.setup") }}
        </UiButton>
      </template>
    </div>

    <template v-if="recovery">
      <h3 class="account-panel__subtitle" role="status">{{ t("accountTotp.recovery") }}</h3>
      <p class="auth-panel__hint">{{ t("accountTotp.save") }}</p>
      <ul class="account-totp__codes" data-testid="totp-recovery">
        <li v-for="(item, index) in recovery" :key="index"><code>{{ item }}</code></li>
      </ul>
      <div class="auth-panel__actions">
        <UiButton data-testid="totp-saved" @click="dismiss">{{ t("accountTotp.saved") }}</UiButton>
      </div>
    </template>
    <form
      v-else-if="editing"
      class="account-totp__form"
      novalidate
      @submit.prevent="!blocked && submit()"
    >
      <div v-if="setup" class="account-totp__setup">
        <PulseQRCode class="account-totp__qr" :value="setup.uri" :label="t('accountTotp.qr')" />
        <div class="account-totp__manual">
          <p>{{ t("accountTotp.scan") }}</p>
          <span class="auth-panel__hint">{{ t("accountTotp.key") }}</span>
          <code data-testid="totp-key">{{ setup.secret }}</code>
        </div>
      </div>
      <p v-else>{{ t("accountTotp.removeHint") }}</p>
      <UiField
        v-slot="{ controlAttrs }"
        control-id="account-totp-code"
        :label="t(removing ? 'accountTotp.removeCode' : 'accountTotp.code')"
        :validation="fieldError ? 'error' : 'none'"
        :message="fieldError ? t('accountTotp.invalidCode') : undefined"
        required
      >
        <UiInput
          v-bind="controlAttrs"
          data-testid="totp-code"
          :model-value="code"
          :type="removing ? 'password' : 'text'"
          :inputmode="removing ? 'text' : 'numeric'"
          autocomplete="one-time-code"
          autocorrect="off"
          :spellcheck="false"
          :disabled="blocked"
          :validation="fieldError ? 'error' : 'none'"
          @update:model-value="edit"
        />
      </UiField>
      <div class="auth-panel__actions">
        <UiButton
          type="submit"
          :variant="removing ? 'danger' : 'primary'"
          :data-testid="removing ? 'totp-disable' : 'totp-confirm'"
          :disabled="blocked"
          :loading="!!pending"
        >
          {{ t(removing ? "accountTotp.disable" : "accountTotp.confirm") }}
        </UiButton>
        <UiButton type="button" variant="ghost" :disabled="!!pending" @click="dismiss">
          {{ t("interaction.cancel") }}
        </UiButton>
      </div>
    </form>
    <template v-else-if="status">
      <p v-if="!status.bound" class="auth-panel__hint">{{ t("accountTotp.description") }}</p>
      <p v-else class="auth-panel__hint" data-testid="totp-readiness">
        {{ t(status.high_risk_ready ? "accountTotp.ready" : "accountTotp.wait") }}
      </p>
      <p v-if="error !== 'accountTotp.recentEmail'" class="auth-panel__hint">
        {{ t("accountTotp.recentEmail") }}
      </p>
      <UiNotice v-if="removed" variant="success" role="status">
        {{ t("accountTotp.removed") }}
      </UiNotice>
    </template>
    <UiNotice v-if="error && !(editing && fieldError)" variant="danger" role="alert">
      {{ t(error) }}
    </UiNotice>
    <div v-if="error && !status" class="auth-panel__actions">
      <UiButton variant="secondary" size="sm" @click="run({ action: 'status' })">
        {{ t("accountCenter.retry") }}
      </UiButton>
    </div>
    <div v-else-if="error === 'accountTotp.recentEmail'" class="auth-panel__actions">
      <UiButton variant="secondary" :disabled="blocked" @click="emit('recover')">
        {{ t("account.otpRecovery") }}
      </UiButton>
    </div>
  </section>
</template>

<style scoped>
.account-totp,
.account-totp__form,
.account-totp__setup,
.account-totp__manual {
  display: grid;
  min-inline-size: 0;
  gap: var(--neoverse-space-3);
  overflow-wrap: anywhere;
}
.account-totp__setup {
  grid-template-columns: repeat(auto-fit, minmax(min(16rem, 100%), 1fr));
  align-items: center;
}
.account-totp__qr {
  inline-size: min(100%, 16rem);
  justify-self: center;
}
.account-totp__qr :deep(svg) {
  display: block;
  inline-size: 100%;
  block-size: auto;
  shape-rendering: crispEdges;
}
.account-totp code {
  user-select: all;
  font-family: var(--neoverse-font-family-mono);
}
.account-totp__codes {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(23ch, 100%), 1fr));
  gap: var(--neoverse-space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}
</style>
