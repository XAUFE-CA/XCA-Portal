<script setup lang="ts">
import { UiProgress } from "@neoverse-ui/vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import type { ActivitySummary } from "~/features/activity/types";

defineProps<{ item: ActivitySummary; compact?: boolean; block?: boolean }>();
const { t } = useSiteLocale();
</script>

<template>
  <span
    class="activity-capacity activity-muted"
    :class="{ 'has-limit': item.capacity, 'is-block': block }"
  >
    <SiteIcon v-if="compact" name="members" aria-hidden="true" />
    <UiProgress
      v-else-if="item.capacity"
      size="sm"
      :value="item.registered_count"
      :max="item.capacity"
      :tone="item.registered_count >= item.capacity ? 'warning' : 'accent'"
      aria-hidden="true"
    />
    {{
      item.capacity
        ? t("activity.capacitySeats", {
            registered: item.registered_count,
            capacity: item.capacity,
          })
        : t("activity.capacityUnlimited", { registered: item.registered_count })
    }}
  </span>
</template>

<style scoped>
.activity-capacity {
  display: inline-flex;
  align-items: center;
  gap: var(--neoverse-space-2);
  font-variant-numeric: tabular-nums;
}
.activity-capacity.is-block {
  flex-direction: column-reverse;
  align-items: stretch;
  font-size: var(--neoverse-font-size-lg);
  font-weight: var(--neoverse-font-weight-semibold);
  color: var(--neoverse-color-text-primary);
}
.activity-capacity:not(.is-block).has-limit {
  white-space: nowrap;
}
.activity-capacity:not(.is-block) > :not([data-icon]) {
  inline-size: clamp(3rem, 5vw, 5rem);
}
</style>
