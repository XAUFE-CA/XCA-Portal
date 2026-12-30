<script setup lang="ts">
import { UiCard, UiDetailList, UiDivider, UiGrid } from "@neoverse-ui/vue";
import { onMounted, watch } from "vue";
import AccountMembership from "~/components/account/AccountMembership.vue";
import AccountPermissions from "~/components/account/AccountPermissions.vue";
import AccountReveal from "~/components/account/AccountReveal.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { usePasskeyInventory } from "~/composables/usePasskeyInventory";
import type { AccountOverview } from "~/features/account/client";
import type { PermissionController } from "~/features/authorization/controller";

const props = defineProps<{
  info: AccountOverview;
  management?: boolean;
  checkingCapabilities: boolean;
  permissions: PermissionController;
}>();
const inventory = usePasskeyInventory(
  () => props.info.account.id,
  () => props.management === true,
);
const { credentials, state } = inventory;
onMounted(() => {
  watch(
    () => [props.info.account.id, props.management] as const,
    () => {
      inventory.reset();
      if (props.management) void inventory.load();
    },
    { immediate: true },
  );
});
const { locale, t } = useSiteLocale();
function format(value: string) {
  return new Intl.DateTimeFormat(locale.value, { dateStyle: "medium" }).format(new Date(value));
}
</script>

<template>
  <UiGrid
    class="account-overview"
    data-testid="account-overview"
    responsive-to="container"
    :columns="{ base: 1, md: 2 }"
    :gap="4"
  >
    <UiCard as="section" surface="auto" class="account-panel">
      <h2 class="ui-section-title">
        <SiteIcon name="profile" />{{ t("accountCenter.accountSection") }}
      </h2>
      <UiDivider decorative />
      <UiDetailList>
        <div>
          <dt>{{ t("accountCenter.accountName") }}</dt>
          <dd>{{ info.profile.login_name }}</dd>
        </div>
        <div>
          <dt>{{ t("accountCenter.authenticationMethod") }}</dt>
          <dd>{{ t(`accountCenter.${info.account.authentication_method}`) }}</dd>
        </div>
        <div>
          <dt>{{ t("accountCenter.created") }}</dt>
          <dd>
            <time :datetime="info.account.created_at">{{ format(info.account.created_at) }}</time>
          </dd>
        </div>
      </UiDetailList>
    </UiCard>

    <AccountMembership :membership="info.membership" overview />

    <UiCard as="section" surface="auto" class="account-panel account-panel--wide">
      <h2 class="ui-section-title">
        <SiteIcon name="security" />{{ t("accountCenter.security") }}
      </h2>
      <UiDivider decorative />
      <UiDetailList variant="grid">
        <div>
          <dt>{{ t("accountCenter.passkeyInventory") }}</dt>
          <dd data-testid="account-passkey-status" :data-state="state">
            <AccountReveal
              role="status"
              variant="line"
              :label="t('accountCenter.checkingPasskeys')"
              :loading="
                checkingCapabilities ||
                state === 'loading' ||
                (management === true && state === 'idle')
              "
            >
              <template v-if="state === 'ready' && credentials">
                {{ t("accountCenter.passkeyCount", { count: credentials.length }) }}
              </template>
              <template v-else-if="management === false">
                {{ t("accountCenter.passkeyManagementOff") }}
              </template>
              <template v-else>{{ t("accountCenter.passkeysUnavailable") }}</template>
            </AccountReveal>
          </dd>
        </div>
        <AccountPermissions :controller="permissions" />
      </UiDetailList>
    </UiCard>
  </UiGrid>
</template>
