<script setup lang="ts">
import { UiBadge, UiButton, UiNotice } from "@neoverse-ui/vue";
import AccountReveal from "~/components/account/AccountReveal.vue";
import type { AuthSnapshot } from "~/features/auth/session/client";

defineProps<{
  snapshot: AuthSnapshot;
  signedInWith?: string;
  running: boolean;
  writesReady?: boolean;
}>();
defineEmits<{ refresh: []; logout: [] }>();
const { t } = useSiteLocale();
</script>

<template>
  <section class="auth-panel__section auth-panel__session" aria-labelledby="auth-panel-session">
    <h2 id="auth-panel-session">{{ t("passkey.session") }}</h2>
    <AccountReveal
      class="auth-panel__summary"
      data-testid="qa-status"
      :data-status="snapshot.status"
      :loading="snapshot.status === 'checking' || snapshot.status === 'unknown'"
      :label="t('passkey.checking')"
      variant="line"
    >
      <p class="auth-panel__status">
        <template v-if="snapshot.status === 'authenticated' && snapshot.identity">
          <strong data-testid="qa-identity">{{ snapshot.identity.user }}</strong>
          <UiBadge variant="success">{{ t("passkey.authenticated") }}</UiBadge>
          <span v-if="signedInWith" class="auth-panel__method">
            {{ t("accountCenter.authenticationMethod") }} · {{ signedInWith }}
          </span>
        </template>
        <template v-else-if="snapshot.status === 'guest'">{{ t("passkey.guest") }}</template>
        <template v-else-if="snapshot.status === 'error'">
          {{ t("passkey.error.unavailable") }}
          <UiButton variant="ghost" @click="$emit('refresh')">
            {{ t("passkey.refresh") }}
          </UiButton>
        </template>
      </p>
    </AccountReveal>
    <UiNotice
      v-if="writesReady === false"
      variant="warning"
      role="status"
      data-testid="auth-read-only"
    >
      {{ t("account.writeCoordinationUnavailable") }}
    </UiNotice>
    <UiNotice
      v-if="snapshot.needsReconciliation"
      class="auth-panel__warning"
      variant="warning"
      role="status"
    >
      {{ t("passkey.reconcile") }}
    </UiNotice>
    <div v-if="snapshot.status === 'authenticated'" class="auth-panel__actions">
      <UiButton
        data-testid="qa-logout"
        variant="secondary"
        :disabled="running || writesReady !== true"
        @click="$emit('logout')"
      >
        {{ t("account.changeAccount") }}
      </UiButton>
    </div>
  </section>
</template>
