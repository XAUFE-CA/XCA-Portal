<script setup lang="ts">
import { UiCard, UiField, UiSkeleton } from "@neoverse-ui/vue";
import { avatarStyles } from "~/features/account/profile";
import { type AccountSection, accountSections } from "~/features/account/sections";
import AccountSkeletonBlocks from "./AccountSkeletonBlocks.vue";

defineProps<{ section: AccountSection; setup?: boolean; settings?: boolean }>();
const { t } = useSiteLocale();
const profileFields = [
  ["realName", "accountName"],
  ["college", "major", "classYear", "className"],
] as const;
</script>

<template>
  <template v-if="section === 'overview'">
    <UiCard surface="auto" class="account-identity">
      <UiSkeleton
        variant="avatar"
        width="calc(var(--neoverse-avatar-size-lg) + var(--neoverse-space-2))"
      />
      <div class="account-identity__body">
        <div class="account-actions">
          <UiSkeleton
            class="account-identity__name"
            variant="title"
            width="min(9rem, 55%)"
            height="1.2lh"
          />
          <UiSkeleton variant="rect" width="5.25rem" height="var(--neoverse-space-7)" />
        </div>
        <UiSkeleton width="min(9rem, 64%)" :lines="1" />
        <UiSkeleton class="account-identity__bio" width="min(18rem, 92%)" :lines="1" />
      </div>
      <UiSkeleton
        class="placeholder-edit"
        variant="rect"
        width="5rem"
        height="var(--neoverse-button-height-md)"
      />
    </UiCard>
    <UiCard v-if="settings" class="account-panel" surface="auto">
      <UiSkeleton
        v-for="item in accountSections"
        :key="item"
        width="52%"
        height="var(--neoverse-space-9)"
      />
    </UiCard>
    <div v-else class="account-overview">
      <UiCard v-for="panel in 2" :key="panel" class="account-panel" surface="auto">
        <UiSkeleton variant="title" width="35%" />
        <AccountSkeletonBlocks variant="details" />
      </UiCard>
      <UiCard class="account-panel account-panel--wide" surface="auto">
        <UiSkeleton variant="title" width="min(9rem, 40%)" />
        <div class="account-facts">
          <div v-for="item in 2" :key="item">
            <UiSkeleton width="30%" />
            <UiSkeleton width="42%" />
          </div>
        </div>
      </UiCard>
    </div>
  </template>
  <UiCard v-else-if="section === 'profile'" surface="auto" class="account-panel">
    <div class="account-profile__form">
      <div v-for="group in profileFields" :key="group[0]" class="account-profile__pair">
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
      </div>
      <fieldset v-if="!setup" class="account-profile__avatar">
        <legend class="account-panel__subtitle">{{ t("accountCenter.avatar") }}</legend>
        <UiSkeleton
          variant="avatar"
          width="calc(var(--neoverse-avatar-size-lg) + var(--neoverse-space-2))"
        />
        <UiSkeleton v-for="style in avatarStyles" :key="style" width="58%" :lines="1" />
      </fieldset>
      <UiField v-if="!setup" :label="t('accountCenter.bio')">
        <template #description><UiSkeleton width="6rem" :lines="1" /></template>
        <UiSkeleton
          variant="rect"
          height="calc(4lh + 2 * var(--neoverse-space-2))"
          radius="var(--neoverse-form-control-radius)"
        />
      </UiField>
      <UiSkeleton
        class="account-profile__actions"
        variant="rect"
        width="40%"
        height="var(--neoverse-button-height-md)"
      />
    </div>
  </UiCard>
  <template v-else-if="section === 'activities'">
    <div class="account-actions placeholder-toolbar">
      <UiSkeleton width="min(100%, 21rem)" :lines="2" />
      <UiSkeleton variant="rect" width="7rem" height="var(--neoverse-button-height-md)" />
    </div>
    <AccountSkeletonBlocks variant="cards" />
  </template>
  <template v-else>
    <UiSkeleton v-if="section === 'applications'" width="60%" :lines="1" />
    <UiCard v-if="section === 'security'" surface="auto" class="account-panel">
      <UiSkeleton variant="title" width="24%" />
      <UiSkeleton width="40%" :lines="1" />
    </UiCard>
    <UiCard surface="auto" class="account-panel">
      <UiSkeleton variant="title" width="min(12rem, 46%)" />
      <AccountSkeletonBlocks variant="details" />
      <template v-if="section === 'security'">
        <UiSkeleton variant="title" width="26%" />
        <UiSkeleton variant="rect" height="4lh" />
      </template>
    </UiCard>
  </template>
</template>

<style scoped>
.placeholder-edit {
  align-self: start;
}
.placeholder-toolbar {
  justify-content: space-between;
}
@media (max-width: 38rem) {
  .placeholder-edit {
    display: none;
  }
}
</style>
