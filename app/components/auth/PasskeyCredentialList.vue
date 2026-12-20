<script setup lang="ts">
import { UiButton, UiTag } from "@neoverse-ui/vue";
import AccountReveal from "~/components/account/AccountReveal.vue";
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
  <section class="auth-panel__section" aria-labelledby="auth-panel-credentials">
    <div class="auth-panel__section-heading">
      <h2 id="auth-panel-credentials">
        {{ t("accountCenter.passkeyInventory") }}
      </h2>
      <UiButton
        data-testid="qa-refresh"
        variant="ghost"
        size="sm"
        :disabled="running || state === 'loading'"
        @click="emit('refresh')"
      >
        {{ t("passkey.refresh") }}
      </UiButton>
    </div>
    <AccountReveal
      :loading="state === 'idle' || state === 'loading'"
      :label="t('accountCenter.checkingPasskeys')"
      variant="details"
    >
      <p v-if="!credentials" class="auth-panel__hint" role="status">
        {{ t("accountCenter.passkeysUnavailable") }}
      </p>
      <p v-else-if="credentials.length === 0" class="auth-panel__hint" data-testid="qa-empty">
        {{ t("accountCenter.passkeyEmpty") }}
      </p>
      <ul v-else class="auth-panel__credentials">
        <li
          v-for="credential in credentials"
          :key="credential.id"
          class="auth-panel__credential"
          data-testid="qa-credential"
        >
          <div>
            <code class="auth-panel__id">{{ credential.id }}</code>
            <p class="auth-panel__meta">
              <span>{{ t("passkey.created") }} {{ format(credential.created_at) }}</span>
              <span>{{ t("passkey.lastUsed") }} {{ format(credential.last_used_at) }}</span>
              <UiTag :variant="credential.backup_state ? 'success' : 'neutral'" size="sm">
                {{ backupLabel(credential) }}
              </UiTag>
            </p>
          </div>
          <UiButton
            data-testid="qa-revoke"
            :data-credential="credential.id"
            variant="secondary"
            size="sm"
            :disabled="running || readOnly"
            @click="emit('revoke', credential.id)"
          >
            {{ t("passkey.revoke") }}
          </UiButton>
        </li>
      </ul>
    </AccountReveal>
  </section>
</template>

<style scoped>
.auth-panel__hint,
.auth-panel__meta {
  color: var(--neoverse-color-text-muted);
  font-size: var(--neoverse-font-size-sm);
}
.auth-panel__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--neoverse-space-1) var(--neoverse-space-3);
}
.auth-panel__credentials {
  display: grid;
  gap: var(--neoverse-space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}
.auth-panel__credential {
  display: flex;
  flex-wrap: wrap;
  gap: var(--neoverse-space-4);
  align-items: flex-start;
  justify-content: space-between;
  overflow-wrap: anywhere;
  padding: var(--neoverse-space-3);
  border: var(--neoverse-border-width-thin) solid var(--neoverse-color-border-default);
  border-radius: var(--neoverse-radius-md);
}
</style>
