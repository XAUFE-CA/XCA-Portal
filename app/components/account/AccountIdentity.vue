<script setup lang="ts">
import { UiAction, UiCard, UiStatusIndicator } from "@neoverse-ui/vue";
import { NuxtLink } from "#components";
import AccountAvatar from "~/components/account/AccountAvatar.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import type { AccountOverview } from "~/features/account/client";
import { accountLink } from "~/features/account/sections";

defineProps<{ info: AccountOverview }>();
const { t } = useSiteLocale();
</script>

<template>
  <UiCard
    as="section"
    surface="auto"
    class="account-identity"
    :data-avatar-style="info.profile.avatar_style"
    data-testid="account-identity"
  >
    <AccountAvatar :name="info.profile.real_name || info.profile.login_name" />
    <div class="account-identity__body">
      <h2 class="account-identity__name">
        {{ info.profile.real_name || info.profile.login_name }}
      </h2>
      <p v-if="info.profile.real_name" class="account-identity__handle">
        @{{ info.profile.login_name }}
      </p>
      <UiStatusIndicator
        :status="info.account.status === 'active' ? 'success' : 'warning'"
        :title="t('accountCenter.accountStatus')"
      >
        {{ t(`accountCenter.account.${info.account.status}`) }}
      </UiStatusIndicator>
      <p class="account-identity__bio">{{ info.profile.bio || t("accountCenter.emptyBio") }}</p>
    </div>
    <UiAction :as="NuxtLink" :to="accountLink('profile')" variant="secondary" aria-current="false">
      {{ t("accountCenter.profile") }}
      <template #trailing><SiteIcon name="arrow" /></template>
    </UiAction>
  </UiCard>
</template>
