<script setup lang="ts">
import {
  UiCard,
  UiDivider,
  UiField,
  UiGrid,
  UiNotice,
  UiSkeleton,
  UiStack,
  UiStatusIndicator,
} from "@neoverse-ui/vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { avatarStyles } from "~/features/account/profile";
import type { AccountSection } from "~/features/account/sections";
import AccountNavigation from "./AccountNavigation.vue";
import AccountSkeletonBlocks from "./AccountSkeletonBlocks.vue";
import AccountSkeletonHeading from "./AccountSkeletonHeading.vue";

defineProps<{ section: AccountSection; setup?: boolean; settings?: boolean }>();
const { t } = useSiteLocale();
const avatarSize = "calc(var(--neoverse-avatar-size-lg) + var(--neoverse-space-2))";
const overviewPanels = ["profile", "organization", "security"] as const;
const profileFields = [
  ["realName", "accountName"],
  ["college", "major", "classYear", "className"],
] as const;
</script>

<template>
  <template v-if="section === 'overview'">
    <UiGrid :columns="{ base: 1, lg: 3 }" responsive-to="container" :gap="4">
      <UiCard as="section" surface="auto" class="account-identity">
        <UiSkeleton variant="avatar" :width="avatarSize" />
        <div class="account-identity__body">
          <h2 class="account-identity__name"><UiSkeleton width="100%" :lines="1" /></h2>
          <p class="account-identity__handle"><UiSkeleton :lines="1" /></p>
          <UiStatusIndicator loading><UiSkeleton width="8ch" :lines="1" /></UiStatusIndicator>
          <p class="account-identity__bio"><UiSkeleton :lines="1" /></p>
        </div>
        <UiSkeleton
          v-if="!settings"
          class="placeholder-edit"
          variant="rect"
          width="var(--neoverse-space-24)"
          height="var(--neoverse-button-height-md)"
        />
      </UiCard>
      <UiGrid
        v-if="!settings"
        class="account-overview"
        :columns="{ base: 1, md: 2 }"
        responsive-to="container"
        :gap="4"
      >
        <UiCard
          v-for="panel in overviewPanels"
          :key="panel"
          as="section"
          class="account-panel"
          :class="{ 'account-panel--wide': panel === 'security' }"
          surface="auto"
        >
          <h2 class="account-panel__title">
            <SiteIcon :name="panel" aria-hidden="true" />
            <UiSkeleton width="8ch" :lines="1" />
          </h2>
          <UiDivider decorative />
          <AccountSkeletonBlocks
            variant="details"
            :access="panel === 'security'"
            :membership="panel === 'organization'"
          />
        </UiCard>
      </UiGrid>
    </UiGrid>
    <AccountNavigation v-if="settings" settings loading />
  </template>
  <UiCard v-else-if="section === 'profile'" surface="auto" class="account-panel">
    <div class="account-profile__form">
      <UiGrid
        v-for="group in profileFields"
        :key="group[0]"
        class="account-profile__pair"
        :columns="{ base: 1, md: 2 }"
        align="start"
        :gap="4"
      >
        <UiField
          v-for="field in group"
          :key="field"
          :label="t(`accountCenter.${field}`)"
          :required="field !== 'realName' || setup"
          :message="
            field === 'realName'
              ? t('accountCenter.nameHint')
              : field === 'accountName'
                ? t('accountCenter.usernameHint')
                : undefined
          "
        >
          <UiSkeleton
            variant="rect"
            height="var(--neoverse-form-control-min-height)"
            radius="var(--neoverse-form-control-radius)"
          />
        </UiField>
      </UiGrid>
      <fieldset v-if="!setup" class="account-profile__avatar">
        <legend class="account-panel__subtitle">{{ t("accountCenter.avatar") }}</legend>
        <UiStack direction="row" align="center" :gap="3">
          <UiSkeleton variant="avatar" :width="avatarSize" />
          <UiSkeleton
            variant="rect"
            width="6ch"
            height="1lh"
            radius="var(--neoverse-radius-pill)"
          />
        </UiStack>
        <UiStack v-for="style in avatarStyles" :key="style" direction="row" align="center" :gap="2">
          <UiSkeleton variant="circle" width="1em" />
          <UiSkeleton width="8ch" :lines="1" />
        </UiStack>
      </fieldset>
      <UiField v-if="!setup" :label="t('accountCenter.bio')">
        <template #description><UiSkeleton width="var(--neoverse-space-24)" :lines="1" /></template>
        <UiSkeleton
          variant="rect"
          height="calc(4lh + 2 * var(--neoverse-space-2))"
          radius="var(--neoverse-form-control-radius)"
        />
      </UiField>
      <UiStack
        class="account-profile__actions"
        :direction="{ base: 'column', sm: 'row' }"
        :align="{ base: 'stretch', sm: 'center' }"
        wrap="wrap"
        :gap="3"
      >
        <UiSkeleton
          v-for="action in 2"
          :key="action"
          variant="rect"
          height="var(--neoverse-button-height-md)"
        />
      </UiStack>
    </div>
  </UiCard>
  <UiCard v-else-if="section === 'organization'" surface="auto" class="account-panel">
    <UiNotice variant="info">{{ t("accountCenter.organizationHint") }}</UiNotice>
    <AccountSkeletonBlocks variant="details" membership />
  </UiCard>
  <UiStack v-else-if="section === 'activities'" :gap="4">
    <UiStack direction="row" align="center" justify="between" wrap="wrap" :gap="3">
      <UiStack :gap="1">
        <AccountSkeletonHeading />
        <UiSkeleton width="min(100%, 36ch)" class="account-panel__hint" :lines="1" />
      </UiStack>
      <UiSkeleton
        variant="rect"
        width="var(--neoverse-space-28)"
        height="var(--neoverse-button-height-md)"
      />
    </UiStack>
    <AccountSkeletonBlocks variant="passport" />
  </UiStack>
  <template v-else-if="section === 'applications'">
    <UiStack direction="row" align="center" justify="between" wrap="wrap" :gap="3">
      <p class="account-panel__hint">{{ t("accountApps.hint") }}</p>
      <UiSkeleton variant="rect" width="10ch" height="var(--neoverse-button-height-md)" />
    </UiStack>
    <AccountSkeletonBlocks variant="applications" />
  </template>
  <template v-else>
    <UiCard
      v-for="panel in ['email', 'session', 'totp', 'passkey']"
      :key="panel"
      surface="auto"
      class="account-panel"
    >
      <AccountSkeletonHeading action />
      <template v-if="panel === 'passkey'">
        <UiDivider decorative />
        <UiSkeleton width="12ch" :lines="1" />
        <AccountSkeletonBlocks variant="credential" />
      </template>
      <UiSkeleton v-else-if="panel !== 'totp'" width="min(60%, 26ch)" :lines="1" />
    </UiCard>
  </template>
</template>

<style scoped>
.account-identity h2 {
  inline-size: min(11ch, 75%);
}
.account-identity p:first-of-type {
  inline-size: min(16ch, 64%);
}
.account-identity p:last-of-type {
  inline-size: min(24ch, 92%);
}
@media (max-width: 38rem) {
  .placeholder-edit {
    display: none;
  }
}
@media (min-width: 40rem) {
  .account-profile__actions > * {
    width: var(--neoverse-space-24);
  }
}
</style>
