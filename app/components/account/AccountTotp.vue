<script setup lang="ts">
import {
  UiButton,
  UiCard,
  UiDivider,
  UiField,
  UiGrid,
  UiInput,
  UiNotice,
  UiSkeleton,
  UiStack,
  UiStatusIndicator,
} from "@neoverse-ui/vue";
import { computed, watch } from "vue";
import ManagementEmailForm from "~/components/account/ManagementEmailForm.vue";
import PulseQRCode from "~/components/activity/PulseQRCode.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { useTotp } from "~/features/account/use-totp";

const props = defineProps<{ disabled: boolean }>();
const emit = defineEmits<{ busy: [value: boolean]; readOnly: []; removed: [] }>();
const { t } = useSiteLocale();
const {
  status,
  setup,
  recovery,
  removing,
  verifying,
  verified,
  resendAt,
  begin,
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
watch(removed, (value) => {
  if (value) emit("removed");
});

function downloadRecoveryCodes() {
  const codes = recovery.value;
  if (!codes) return;
  const file = new Blob([codes.join("\r\n"), "\r\n"], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = "xca-recovery-codes.txt";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}
</script>

<template>
  <UiCard
    v-if="status?.enabled || (!status && (error || pending === 'status'))"
    as="section"
    surface="auto"
    class="account-panel account-totp"
    data-testid="account-totp"
    aria-labelledby="account-totp-title"
    :aria-busy="!!pending"
  >
    <UiStack direction="row" align="center" justify="between" wrap="wrap" :gap="3">
      <div class="account-actions">
        <h2 id="account-totp-title" class="ui-section-title">
          <SiteIcon name="security" aria-hidden="true" />
          {{ t("accountTotp.title") }}
        </h2>
        <UiStatusIndicator v-if="status?.bound" status="success" size="sm">
          {{ t("accountTotp.bound") }}
        </UiStatusIndicator>
      </div>
      <template v-if="status && !editing && !recovery">
        <UiButton
          v-if="status.bound"
          variant="secondary"
          data-testid="totp-remove"
          :disabled="blocked"
          @click="begin"
        >
          {{ t("accountTotp.remove") }}
        </UiButton>
        <UiButton
          v-else
          data-testid="totp-setup"
          :disabled="blocked"
          :loading="pending === 'setup'"
          @click="begin"
        >
          {{ t("accountTotp.setup") }}
        </UiButton>
      </template>
    </UiStack>

    <UiSkeleton v-if="pending === 'status'" />
    <template v-else-if="recovery">
      <UiDivider decorative />
      <h3 class="account-panel__subtitle" role="status">{{ t("accountTotp.recovery") }}</h3>
      <UiNotice variant="warning">{{ t("accountTotp.save") }}</UiNotice>
      <UiGrid
        as="ul"
        min-column-width="14rem"
        :gap="2"
        class="account-totp__codes"
        data-testid="totp-recovery"
      >
        <li v-for="(item, index) in recovery" :key="index"><code>{{ item }}</code></li>
      </UiGrid>
      <div class="account-actions" data-neoverse-locale-group>
        <UiButton type="button" data-testid="totp-download" @click="downloadRecoveryCodes">
          {{ t("accountTotp.download") }}
        </UiButton>
        <UiButton type="button" variant="secondary" data-testid="totp-saved" @click="dismiss">
          {{ t("accountTotp.saved") }}
        </UiButton>
      </div>
    </template>
    <ManagementEmailForm
      v-else-if="verifying"
      v-model:resend-at="resendAt"
      purpose="totp"
      :user-id="verifying"
      hint="accountTotp.recentEmail"
      :disabled="blocked"
      @cancel="dismiss"
      @read-only="emit('readOnly')"
      @verified="verified"
    />
    <form
      v-else-if="editing"
      class="account-totp__form"
      novalidate
      @submit.prevent="!blocked && submit()"
    >
      <UiDivider decorative />
      <UiGrid v-if="setup" min-column-width="16rem" align="center" :gap="4">
        <PulseQRCode class="account-totp__qr" :value="setup.uri" :label="t('accountTotp.qr')" />
        <UiStack :gap="2">
          <span>{{ t("accountTotp.scan") }}</span>
          <span class="account-panel__hint">{{ t("accountTotp.key") }}</span>
          <code data-testid="totp-key">{{ setup.secret }}</code>
        </UiStack>
      </UiGrid>
      <UiNotice v-else variant="warning">{{ t("accountTotp.removeHint") }}</UiNotice>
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
      <div class="account-actions" data-neoverse-locale-group>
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
      <p v-if="!status.bound" class="account-panel__hint">{{ t("accountTotp.description") }}</p>
      <p v-else class="account-panel__hint" data-testid="totp-readiness">
        {{ t(status.high_risk_ready ? "accountTotp.ready" : "accountTotp.wait") }}
      </p>
      <UiNotice v-if="removed" variant="success" role="status">
        {{ t("accountTotp.removed") }}
      </UiNotice>
    </template>
    <UiNotice v-if="error && !(editing && fieldError)" variant="danger" role="alert">
      {{ t(error) }}
    </UiNotice>
    <div v-if="error && !status" class="account-actions">
      <UiButton variant="secondary" size="sm" @click="run({ action: 'status' })">
        {{ t("accountCenter.retry") }}
      </UiButton>
    </div>
  </UiCard>
</template>

<style scoped>
.account-totp__form {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--neoverse-space-4);
}
.account-totp__qr {
  inline-size: min(100%, 16rem);
  justify-self: center;
  shape-rendering: crispEdges;
}
.account-totp code {
  user-select: all;
  font-family: var(--neoverse-font-family-mono);
}
.account-totp__codes {
  margin: 0;
  padding: 0;
  list-style: none;
}
</style>
