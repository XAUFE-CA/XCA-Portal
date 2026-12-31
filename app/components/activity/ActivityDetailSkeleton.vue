<script setup lang="ts">
import { UiCard, UiSkeleton } from "@neoverse-ui/vue";
import { activityCoverSource } from "~/features/activity/presentation";
import type { ActivityDetail } from "~/features/activity/types";
import CoverSkeleton from "~/features/media/CoverSkeleton.vue";

defineProps<{ detail?: ActivityDetail }>();
</script>

<template>
  <UiCard as="header" class="activity-panel activity-detail-feature" surface="auto">
    <CoverSkeleton v-if="!detail || activityCoverSource(detail)" class="activity-cover" />
    <div class="activity-heading activity-skeleton-lines">
      <div class="activity-meta"><UiSkeleton width="28%" effect="none" /></div>
      <h1><UiSkeleton variant="rect" height="0.9em" width="62%" effect="none" /></h1>
      <p v-if="!detail || (detail.summary && detail.description_md)">
        <UiSkeleton width="72%" effect="none" />
      </p>
      <div class="activity-meta"><UiSkeleton width="44%" effect="none" /></div>
    </div>
  </UiCard>
  <div class="activity-detail-grid">
    <aside class="activity-stack">
      <UiCard class="activity-panel" surface="auto">
        <div class="activity-section activity-skeleton-lines">
          <h2><UiSkeleton variant="title" width="58%" effect="none" /></h2>
          <div class="activity-heading activity-skeleton-lines">
            <p><UiSkeleton width="32%" effect="none" /></p>
            <p class="activity-muted"><UiSkeleton width="72%" effect="none" /></p>
          </div>
          <UiSkeleton
            class="skeleton-button"
            variant="rect"
            height="var(--neoverse-button-height-md)"
            effect="none"
          />
        </div>
        <div
          v-if="!detail || detail.status === 'published'"
          class="activity-section activity-skeleton-lines"
        >
          <h3><UiSkeleton width="48%" effect="none" /></h3>
          <UiSkeleton :lines="2" width="90%" effect="none" />
          <UiSkeleton
            variant="rect"
            height="var(--neoverse-button-height-sm)"
            class="skeleton-button"
            width="5rem"
            effect="none"
          />
        </div>
      </UiCard>
    </aside>
    <UiCard class="activity-panel activity-detail-reading" surface="auto">
      <UiSkeleton
        variant="rect"
        height="var(--neoverse-form-control-min-height)"
        radius="var(--neoverse-control-segmented-rounded-corner-radius)"
        effect="none"
      />
      <UiSkeleton variant="title" width="42%" effect="none" />
      <UiSkeleton :lines="4" width="92%" effect="none" />
    </UiCard>
  </div>
</template>
