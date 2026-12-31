<script setup lang="ts">
import {
  UiBadge,
  UiButton,
  UiCard,
  UiDetailList,
  UiDialog,
  UiDivider,
  UiEmptyState,
  UiGrid,
  UiNotice,
  UiStack,
  UiTag,
} from "@neoverse-ui/vue";
import { computed, type Ref, watch } from "vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { useApplications } from "~/features/account/use-applications";
import AccountReveal from "./AccountReveal.vue";

const props = defineProps<{ userId: string; writesReady: Ref<boolean | undefined> }>();
const emit = defineEmits<{ busy: [value: boolean] }>();
const { locale, t } = useSiteLocale();
const dates = computed(
  () => new Intl.DateTimeFormat(locale.value, { dateStyle: "medium", timeStyle: "short" }),
);
const { state, target, notice, revoking, writesReady, refresh, select, confirm } = useApplications(
  () => props.userId,
  props.writesReady,
);
watch(revoking, (busy) => emit("busy", busy), { flush: "sync" });
</script>

<template>
  <div class="account-content" data-testid="account-applications" :data-state="state.status">
    <div class="account-actions account-apps__toolbar">
      <p class="account-panel__hint">{{ t("accountApps.hint") }}</p>
      <UiButton
        variant="secondary"
        data-testid="oidc-refresh"
        :loading="state.status === 'loading'"
        :disabled="revoking || state.status === 'loading'"
        @click="refresh"
      >
        <template #leading><SiteIcon name="reload" aria-hidden="true" /></template>
        {{ t(state.status === "unavailable" ? "accountCenter.retry" : "accountApps.refresh") }}
      </UiButton>
    </div>
    <UiNotice v-if="writesReady === false" variant="warning" role="status">
      {{ t("accountApps.readOnly") }}
    </UiNotice>
    <UiNotice v-if="notice" :variant="notice === 'revoked' ? 'success' : 'warning'" role="status">
      {{ t(`accountApps.${notice}`) }}
    </UiNotice>
    <AccountReveal
      :loading="state.status === 'loading'"
      :label="t('accountApps.loading')"
      variant="applications"
    >
      <UiNotice v-if="state.status === 'disabled'" variant="info" role="status">
        {{ t("accountApps.disabled") }}
      </UiNotice>
      <UiNotice v-else-if="state.status !== 'ready'" variant="warning" role="status">
        {{ t("accountApps.unavailable") }}
      </UiNotice>
      <UiCard v-else-if="!state.items.length" surface="auto" class="account-panel">
        <UiEmptyState
          :title="t('accountApps.empty')"
          role="status"
          data-testid="oidc-applications-empty"
        >
          <template #icon><SiteIcon name="applications" aria-hidden="true" /></template>
        </UiEmptyState>
      </UiCard>
      <UiGrid v-else min-column-width="25rem" :gap="4">
        <UiCard
          v-for="(app, index) in state.items"
          :key="app.client_id"
          as="section"
          surface="auto"
          class="account-panel account-app"
          data-testid="oidc-application"
          :aria-labelledby="`account-app-${index}`"
        >
          <UiStack
            direction="row"
            align="center"
            justify="between"
            wrap="wrap"
            :gap="3"
            data-neoverse-material="solid"
          >
            <h2 :id="`account-app-${index}`" class="ui-section-title">
              <SiteIcon name="applications" aria-hidden="true" />
              <bdi>{{ app.name }}</bdi>
            </h2>
            <UiButton
              variant="secondary"
              size="sm"
              data-testid="oidc-revoke"
              :aria-describedby="`account-app-${index}`"
              :disabled="!writesReady || revoking"
              @click="select(app)"
            >
              {{ t("accountApps.revoke") }}
            </UiButton>
          </UiStack>
          <p v-if="app.description" class="account-panel__hint" dir="auto">{{ app.description }}</p>
          <UiDivider decorative />
          <UiDetailList variant="grid" data-neoverse-material="solid">
            <div>
              <dt>{{ t("accountApps.clientId") }}</dt>
              <dd><code>{{ app.client_id }}</code></dd>
            </div>
            <div>
              <dt>{{ t("accountApps.grantedAt") }}</dt>
              <dd>
                <time :datetime="app.granted_at">{{ dates.format(new Date(app.granted_at)) }}</time>
              </dd>
            </div>
            <div>
              <dt>{{ t("accountApps.sessions") }}</dt>
              <dd data-testid="oidc-sessions">
                <UiBadge :variant="app.sessions ? 'info' : 'neutral'">{{ app.sessions }}</UiBadge>
              </dd>
            </div>
          </UiDetailList>
          <UiDivider decorative />
          <h3 class="account-panel__subtitle">{{ t("accountApps.scopes") }}</h3>
          <UiGrid
            as="ul"
            min-column-width="20rem"
            :gap="2"
            class="account-app__scopes"
            data-neoverse-material="solid"
            data-testid="oidc-scopes"
          >
            <li v-for="scope in app.scopes" :key="scope">
              <UiStack direction="row" align="center" wrap="wrap" :gap="2">
                <UiTag variant="info" size="sm"><code>{{ scope }}</code></UiTag>
                <span class="account-panel__hint">{{ t(`oidc.scope.${scope}`) }}</span>
              </UiStack>
            </li>
          </UiGrid>
        </UiCard>
      </UiGrid>
    </AccountReveal>
    <UiDialog
      :open="!!target"
      :title="t('accountApps.confirmTitle')"
      :description="t('accountApps.confirmBody')"
      role="alertdialog"
      @update:open="!$event && (target = undefined)"
    >
      <p v-if="target" class="account-app__target">
        <bdi>{{ target.name }}</bdi> · <code>{{ target.client_id }}</code>
      </p>
      <template #footer>
        <UiButton variant="secondary" @click="target = undefined">{{
          t("interaction.cancel")
        }}</UiButton>
        <UiButton
          variant="danger"
          data-testid="oidc-confirm-revoke"
          :disabled="!target || !writesReady || revoking"
          @click="confirm"
        >
          {{ t("accountApps.confirm") }}
        </UiButton>
      </template>
    </UiDialog>
  </div>
</template>

<style scoped>
.account-apps__toolbar > p {
  flex: 1 1 24rem;
}
.account-app,
.account-app__target {
  overflow-wrap: anywhere;
}
.account-app__scopes {
  margin: 0;
  padding: 0;
  list-style: none;
}
</style>
