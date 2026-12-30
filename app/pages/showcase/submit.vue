<script setup lang="ts">
import { UiAction, UiButton, UiEmptyState } from "@neoverse-ui/vue";
import { NuxtLink } from "#components";
import SiteIcon from "~/components/site/SiteIcon.vue";
import SkeletonReveal from "~/components/site/SkeletonReveal.vue";
import { SITE } from "~/config/site";
import { useGalleryAccount } from "~/features/vibe-hall/useGalleryAccount";
import { useVibeContent } from "~/features/vibe-hall/useVibeContent";
import VibeSubmission from "~/features/vibe-hall/VibeSubmission.vue";
import VibeSubmissionSkeleton from "~/features/vibe-hall/VibeSubmissionSkeleton.vue";

const { t } = useSiteLocale();
const route = useRoute();
const editId = computed(() => {
  const id = route.query.edit;
  if (id !== undefined) return typeof id === "string" ? id : "";
});
const title = computed(() => t(editId.value === undefined ? "vibe.submit" : "vibe.edit"));
const { account, refresh: refreshAccount } = useGalleryAccount();
const { data, status, refresh } = await useVibeContent();
const loading = computed(() =>
  data.value
    ? account.value.state === "loading"
    : status.value === "idle" || status.value === "pending",
);
useSeoMeta({ title });
</script>

<template>
  <div class="page-container vibe-submission">
    <header class="vibe-submission__header">
      <h1>{{ title }}</h1>
      <UiAction :as="NuxtLink" :to="SITE.routes.vibe" variant="ghost">
        <template #leading>
          <SiteIcon class="vibe-submission__back" name="arrow" aria-hidden="true" />
        </template>
        {{ t("vibe.returnToHall") }}
      </UiAction>
    </header>
    <SkeletonReveal :loading="loading" :label="t('vibe.loading')">
      <template #skeleton><VibeSubmissionSkeleton /></template>
      <VibeSubmission
        v-if="data"
        :key="
          editId === undefined ? account.session?.userId : `${account.session?.userId}:${editId}`
        "
        :account="account"
        :edit-id="editId"
        :categories="data.catalogue.categories"
        @refresh="refreshAccount"
      />
      <UiEmptyState v-else :title="t('vibe.unavailable')">
        <template #action>
          <UiButton variant="secondary" @click="refresh()">{{ t("vibe.retry") }}</UiButton>
        </template>
      </UiEmptyState>
    </SkeletonReveal>
  </div>
</template>

<style scoped>
.vibe-submission {
  padding-block: var(--neoverse-space-4) var(--neoverse-space-5);
}

.vibe-submission__header {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: var(--neoverse-space-2);
  margin-block-end: var(--neoverse-space-4);
}

.vibe-submission__header h1 {
  font-size: var(--neoverse-typography-display-md-size);
  line-height: var(--neoverse-typography-display-md-line-height);
  font-weight: var(--neoverse-typography-display-md-weight);
}

.vibe-submission__back {
  inline-size: var(--neoverse-icon-size-md);
  block-size: var(--neoverse-icon-size-md);
  rotate: 180deg;
}
</style>
