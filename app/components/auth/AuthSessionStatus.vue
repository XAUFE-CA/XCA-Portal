<script setup lang="ts">
import { UiBadge, UiButton, UiCard, UiNotice, UiStack, UiStatusIndicator } from "@neoverse-ui/vue";
import AccountReveal from "~/components/account/AccountReveal.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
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
  <UiCard as="section" surface="auto" class="account-panel" aria-labelledby="auth-panel-session">
    <UiStack direction="row" align="center" justify="between" wrap="wrap" :gap="3">
      <div class="account-actions">
        <h2 id="auth-panel-session" class="account-panel__title">
          <SiteIcon name="system" aria-hidden="true" />
          {{ t("passkey.session") }}
        </h2>
        <UiStatusIndicator v-if="snapshot.status === 'authenticated'" status="success" size="sm">
          {{ t("passkey.authenticated") }}
        </UiStatusIndicator>
      </div>
      <UiButton
        v-if="snapshot.status === 'authenticated'"
        data-testid="qa-logout"
        variant="secondary"
        :disabled="running || writesReady !== true"
        @click="$emit('logout')"
      >
        {{ t("account.changeAccount") }}
      </UiButton>
    </UiStack>
    <AccountReveal
      data-testid="qa-status"
      :data-status="snapshot.status"
      :loading="snapshot.status === 'checking' || snapshot.status === 'unknown'"
      :label="t('passkey.checking')"
      variant="line"
    >
      <UiStack
        v-if="snapshot.status === 'authenticated' && snapshot.identity"
        direction="row"
        align="center"
        wrap="wrap"
        :gap="3"
      >
        <strong data-testid="qa-identity"><bdi>{{ snapshot.identity.user }}</bdi></strong>
        <UiStack v-if="signedInWith" direction="row" align="center" wrap="wrap" :gap="2">
          <span class="account-panel__hint">{{ t("accountCenter.authenticationMethod") }}</span>
          <UiBadge variant="info" size="sm">{{ signedInWith }}</UiBadge>
        </UiStack>
      </UiStack>
      <p v-else-if="snapshot.status === 'guest'" class="account-panel__hint">
        {{ t("passkey.guest") }}
      </p>
      <UiNotice v-else-if="snapshot.status === 'error'" variant="warning" role="status">
        {{ t("passkey.error.unavailable") }}
        <template #action>
          <UiButton variant="ghost" size="sm" @click="$emit('refresh')">
            {{ t("passkey.refresh") }}
          </UiButton>
        </template>
      </UiNotice>
    </AccountReveal>
    <UiNotice
      v-if="writesReady === false"
      variant="warning"
      role="status"
      data-testid="auth-read-only"
    >
      {{ t("account.writeCoordinationUnavailable") }}
    </UiNotice>
    <UiNotice v-if="snapshot.needsReconciliation" variant="warning" role="status">
      {{ t("passkey.reconcile") }}
    </UiNotice>
  </UiCard>
</template>
