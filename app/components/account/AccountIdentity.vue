<script setup lang="ts">
import { UiAction, UiProfileCard, UiStatusIndicator } from "@neoverse-ui/vue";
import { NuxtLink } from "#components";
import SiteIcon from "~/components/site/SiteIcon.vue";
import type { AccountOverview } from "~/features/account/client";
import { accountLink } from "~/features/account/sections";
import { avatarTone } from "./avatar-tone";

defineProps<{ info: AccountOverview; settings: boolean }>();
const { t } = useSiteLocale();
</script>

<template>
  <UiProfileCard
    layout="responsive"
    :name="info.profile.real_name || info.profile.login_name"
    :subtitle="info.profile.real_name ? `@${info.profile.login_name}` : undefined"
    :description="info.profile.bio || t('accountCenter.emptyBio')"
    :tone="avatarTone[info.profile.avatar_style]"
    data-testid="account-identity"
  >
    <template #status>
      <UiStatusIndicator
        :status="info.account.status === 'active' ? 'success' : 'warning'"
        :title="t('accountCenter.accountStatus')"
      >
        {{ t(`accountCenter.account.${info.account.status}`) }}
      </UiStatusIndicator>
    </template>
    <template v-if="!settings" #actions>
      <UiAction :as="NuxtLink" :to="accountLink('profile')" variant="secondary">
        {{ t("accountCenter.profile") }}
        <template #trailing><SiteIcon name="arrow" /></template>
      </UiAction>
    </template>
  </UiProfileCard>
</template>
