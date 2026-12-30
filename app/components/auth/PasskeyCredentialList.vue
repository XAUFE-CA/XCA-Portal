<script setup lang="ts">
import {
  UiAction,
  UiBadge,
  UiButton,
  UiDivider,
  UiEmptyState,
  UiGrid,
  UiNotice,
  UiStack,
  UiStatusIndicator,
} from "@neoverse-ui/vue";
import AccountReveal from "~/components/account/AccountReveal.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import type { PasskeySummary } from "~/features/auth/passkey/workflow";

defineProps<{
  credentials?: readonly PasskeySummary[];
  running: boolean;
  readOnly: boolean;
  state: "idle" | "loading" | "ready" | "unavailable";
}>();
const emit = defineEmits<{ revoke: [id: string]; refresh: [] }>();
const { locale, t } = useSiteLocale();

function format(value: string | null): string {
  return value ? new Intl.DateTimeFormat(locale.value).format(new Date(value)) : t("passkey.never");
}

function backupLabel(credential: PasskeySummary): string {
  if (credential.backup_state) return t("passkey.backedUp");
  return credential.backup_eligible ? t("passkey.notBackedUp") : t("passkey.backupUnsupported");
}
</script>

<template>
  <UiStack as="section" :gap="3" aria-labelledby="auth-panel-credentials">
    <UiDivider decorative />
    <UiStack direction="row" align="center" justify="between" wrap="wrap" :gap="2">
      <div class="account-actions">
        <h3 id="auth-panel-credentials" class="account-panel__subtitle">
          {{ t("accountCenter.passkeyInventory") }}
        </h3>
        <UiBadge v-if="credentials?.length" variant="info" size="sm">
          {{ credentials.length }}
        </UiBadge>
      </div>
      <UiAction
        as="button"
        data-testid="qa-refresh"
        variant="ghost"
        size="sm"
        :disabled="running || state === 'loading'"
        @click="emit('refresh')"
      >
        <template #leading><SiteIcon name="reload" aria-hidden="true" /></template>
        {{ t("passkey.refresh") }}
      </UiAction>
    </UiStack>
    <AccountReveal
      :loading="state === 'idle' || state === 'loading'"
      :label="t('accountCenter.checkingPasskeys')"
      variant="credential"
    >
      <UiNotice v-if="!credentials" variant="warning" role="status">
        {{ t("accountCenter.passkeysUnavailable") }}
      </UiNotice>
      <UiEmptyState
        v-else-if="credentials.length === 0"
        variant="compact"
        :title="t('accountCenter.passkeyEmpty')"
        data-testid="qa-empty"
        role="status"
      />
      <UiGrid v-else as="ul" min-column-width="28rem" :gap="3" class="auth-panel__credentials">
        <li
          v-for="(credential, index) in credentials"
          :key="credential.id"
          data-testid="qa-credential"
        >
          <UiStack direction="row" wrap="wrap" align="center" :gap="3">
            <UiStack class="auth-panel__credential" :gap="2">
              <code :id="`auth-credential-${index}`">{{ credential.id }}</code>
              <div class="account-actions account-panel__hint">
                <span>{{ t("passkey.created") }} {{ format(credential.created_at) }}</span>
                <span>{{ t("passkey.lastUsed") }} {{ format(credential.last_used_at) }}</span>
                <UiStatusIndicator
                  :status="credential.backup_state ? 'success' : 'neutral'"
                  size="sm"
                >
                  {{ backupLabel(credential) }}
                </UiStatusIndicator>
              </div>
            </UiStack>
            <UiButton
              data-testid="qa-revoke"
              :data-credential="credential.id"
              :aria-describedby="`auth-credential-${index}`"
              variant="secondary"
              size="sm"
              :disabled="running || readOnly"
              @click="emit('revoke', credential.id)"
            >
              {{ t("passkey.revoke") }}
            </UiButton>
          </UiStack>
        </li>
      </UiGrid>
    </AccountReveal>
  </UiStack>
</template>

<style scoped>
.auth-panel__credentials {
  margin: 0;
  padding: 0;
  list-style: none;
}
.auth-panel__credentials > li {
  min-inline-size: 0;
  padding: var(--neoverse-space-3);
  background: var(--neoverse-surface-inset-plane-background);
  border-radius: var(--neoverse-radius-md);
}
</style>
