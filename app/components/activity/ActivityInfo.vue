<script setup lang="ts">
import { UiBadge } from "@neoverse-ui/vue";
import { NuxtLink } from "#components";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { useActivityCategories } from "~/features/activity/categories";
import { liveActivity } from "~/features/activity/schedule";
import {
  type ActivitySummary,
  formatDateRange,
  registrationBadgeVariant,
  statusBadgeVariant,
} from "~/features/activity/types";

import ActivityCapacity from "./ActivityCapacity.vue";

defineProps<{
  item: ActivitySummary;
  now?: number;
  variant?: "preview" | "detail";
  compact?: boolean;
}>();
const { categoryNames } = useActivityCategories();
const { locale, t } = useSiteLocale();
</script>

<template>
  <div class="activity-heading activity-info">
    <div class="activity-meta activity-labels">
      <UiBadge
        v-if="item.status !== 'published'"
        :variant="statusBadgeVariant(item.status)"
        size="sm"
      >
        {{ t(`activity.status.${item.status}`) }}
      </UiBadge>
      <UiBadge
        v-else-if="now === undefined ? item.ongoing : liveActivity(item, now)"
        variant="success"
        size="sm"
      >
        {{ t("activity.scope.ongoing") }}
      </UiBadge>
      <UiBadge v-if="item.featured" size="sm" variant="info" data-testid="activity-featured-item">{{
        t("activity.featured")
      }}</UiBadge>
      <span class="activity-category">{{ categoryNames(item.categories) }}</span>
      <template v-if="variant">
        <span>{{ t(`activity.format.${item.format}`) }}</span>
        <span v-if="variant === 'detail'">{{ t(`activity.visibility.${item.visibility}`) }}</span>
      </template>
      <span v-else-if="item.my_registration_status === 'registered'" class="activity-confirmed">
        <SiteIcon name="check" aria-hidden="true" />{{ t("activity.reg.registered") }}
      </span>
      <UiBadge
        v-else-if="item.my_registration_status"
        :variant="registrationBadgeVariant(item.my_registration_status)"
        size="sm"
      >
        {{ t(`activity.reg.${item.my_registration_status}`) }}
      </UiBadge>
    </div>
    <h1 v-if="variant === 'detail'">{{ item.title }}</h1>
    <h2 v-else-if="variant === 'preview'">{{ item.title }}</h2>
    <h3 v-else><NuxtLink :to="`/activities/${item.slug}`">{{ item.title }}</NuxtLink></h3>
    <slot />
    <div class="activity-meta activity-facts">
      <span v-if="variant"
        ><SiteIcon name="clock" aria-hidden="true" />{{
          formatDateRange(item.starts_at, item.ends_at, locale)
        }}</span
      >
      <span v-if="item.format !== 'online' && item.location">
        <SiteIcon name="location" aria-hidden="true" />{{ item.location }}
      </span>
      <span v-if="!variant && (item.format !== 'offline' || !item.location)">
        <SiteIcon name="system" aria-hidden="true" />{{ t(`activity.format.${item.format}`) }}
      </span>
      <ActivityCapacity v-if="compact" :item="item" compact />
      <span v-else-if="item.organizer_label"
        ><SiteIcon name="members" aria-hidden="true" />{{ item.organizer_label }}</span
      >
    </div>
  </div>
</template>

<style scoped>
.activity-facts span {
  display: inline-flex;
  min-inline-size: 0;
  gap: var(--neoverse-space-1);
}
.activity-facts :deep([data-icon]) {
  flex: none;
  inline-size: 1rem;
  block-size: 1rem;
  margin-block-start: calc(0.5lh - 0.5rem);
}
.activity-labels {
  gap: var(--neoverse-space-2);
  font-size: var(--neoverse-font-size-xs);
}
.activity-category:not(:empty) {
  color: var(--neoverse-effect-status-info-text);
  background: var(--neoverse-badge-info-background);
  padding: 0.16em 0.6em;
  border-radius: var(--neoverse-radius-sm);
  font-weight: var(--neoverse-font-weight-semibold);
}
</style>
