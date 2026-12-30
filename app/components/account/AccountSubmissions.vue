<script setup lang="ts">
import { UiButton, UiNotice } from "@neoverse-ui/vue";
import GalleryMine from "~/features/vibe-hall/GalleryMine.vue";
import { useGalleryAccount } from "~/features/vibe-hall/useGalleryAccount";
import AccountReveal from "./AccountReveal.vue";
import AccountSectionSkeleton from "./AccountSectionSkeleton.vue";

defineProps<{ userId: string }>();
const { t } = useSiteLocale();
const { account, refreshing, refresh } = useGalleryAccount();
</script>

<template>
  <AccountReveal :loading="account.state === 'loading'" :label="t('vibe.loading')">
    <template #skeleton><AccountSectionSkeleton section="submissions" /></template>
    <GalleryMine
      v-if="account.state === 'ready' && account.session.userId === userId"
      :session="account.session"
      :mine="account.mine"
      :refreshing="refreshing"
      @refresh="refresh"
    />
    <UiNotice v-else variant="warning" role="alert">
      {{ t("vibe.accountError") }}
      <UiButton variant="ghost" size="sm" @click="refresh">{{ t("vibe.retry") }}</UiButton>
    </UiNotice>
  </AccountReveal>
</template>
