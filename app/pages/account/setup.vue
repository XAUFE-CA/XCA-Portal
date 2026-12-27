<script setup lang="ts">
import { UiAction, UiButton, UiNotice, UiStack } from "@neoverse-ui/vue";
import { computed, watch } from "vue";
import { NuxtLink } from "#components";
import AccountDraftGuard from "~/components/account/AccountDraftGuard.vue";
import AccountProfileForm from "~/components/account/AccountProfileForm.vue";
import AccountReveal from "~/components/account/AccountReveal.vue";
import AccountSectionSkeleton from "~/components/account/AccountSectionSkeleton.vue";
import { ACCOUNT_ROUTE } from "~/config/site";
import { accountLink } from "~/features/account/sections";
import type { AccountController } from "~/features/account/use-account";
import "~/components/account/account-center.css";

const props = defineProps<{ account: AccountController }>();
const { t } = useSiteLocale();
const router = useRouter();
const { status, info, draft, retry, setupRequired, dirty } = props.account;
const showForm = computed(
  () =>
    status.value === "ready" &&
    !!info.value &&
    !!draft.value &&
    (setupRequired.value || dirty.value),
);
watch(
  [status, setupRequired, dirty],
  ([state, required, editing]) => {
    if (state === "guest" || (state === "ready" && !required && !editing)) {
      void router.replace(ACCOUNT_ROUTE);
    }
  },
  { immediate: true },
);
</script>

<template>
  <section class="profile-setup" aria-labelledby="setup-title" data-testid="profile-setup">
    <UiStack as="header" :gap="2">
      <h1 id="setup-title">{{ t("accountCenter.setupTitle") }}</h1>
      <p class="account-panel__hint">{{ t("accountCenter.setupHint") }}</p>
    </UiStack>
    <AccountReveal
      :loading="!showForm && status !== 'unavailable'"
      :label="t('accountCenter.checking')"
    >
      <template #skeleton><AccountSectionSkeleton section="profile" setup /></template>
      <template v-if="showForm && info && draft">
        <AccountProfileForm
          :account="account"
          :profile="draft"
          :latest="info.profile"
          @change="draft = $event"
        />
        <UiAction :as="NuxtLink" variant="ghost" :to="accountLink('security')">
          {{ t("accountCenter.security") }}
        </UiAction>
      </template>
      <template v-else-if="status === 'unavailable'">
        <UiNotice variant="warning" role="status">{{ t("accountCenter.unavailable") }}</UiNotice>
        <UiButton variant="secondary" @click="retry">{{ t("accountCenter.retry") }}</UiButton>
      </template>
    </AccountReveal>
    <AccountDraftGuard :account="account" />
  </section>
</template>

<style scoped>
.profile-setup {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--neoverse-space-5);
  inline-size: min(var(--neoverse-layout-reading-width), 100% - 2 * var(--neoverse-space-4));
  margin-inline: auto;
  padding-block: var(--neoverse-layout-page-padding-block);
}
.profile-setup h1 {
  margin: 0;
  font-size: var(--neoverse-font-size-2xl);
  font-weight: var(--neoverse-font-weight-semibold);
  line-height: var(--neoverse-line-height-snug);
}
</style>
