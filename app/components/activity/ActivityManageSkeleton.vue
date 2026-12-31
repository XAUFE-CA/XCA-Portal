<script setup lang="ts">
import { UiCard, UiSkeleton } from "@neoverse-ui/vue";
import AccountSkeletonBlocks from "~/components/account/AccountSkeletonBlocks.vue";
import CoverSkeleton from "~/features/media/CoverSkeleton.vue";

defineProps<{ cover: boolean }>();
</script>

<template>
  <UiCard class="activity-panel" surface="auto">
    <div class="activity-toolbar">
      <CoverSkeleton v-if="cover" class="activity-cover" />
      <div class="activity-heading">
        <UiSkeleton variant="title" width="min(16rem, 100%)" effect="none" />
        <UiSkeleton width="46%" effect="none" />
        <UiSkeleton width="78%" effect="none" />
      </div>
      <UiSkeleton
        variant="rect"
        width="6rem"
        height="var(--neoverse-button-height-md)"
        class="skeleton-button"
        effect="none"
      />
    </div>
    <div class="admin-actions admin-filter-actions">
      <UiSkeleton
        v-for="i in 2"
        :key="i"
        variant="rect"
        width="6rem"
        height="var(--neoverse-button-height-md)"
        class="skeleton-button"
        effect="none"
      />
    </div>
  </UiCard>
  <UiSkeleton
    class="skeleton-pill"
    variant="rect"
    height="var(--neoverse-form-control-min-height)"
    effect="none"
  />
  <UiCard class="admin-panel" surface="auto">
    <AccountSkeletonBlocks variant="table" :columns="3" action />
  </UiCard>
</template>

<style scoped>
.activity-heading {
  flex: 1 1 18rem;
}
</style>
