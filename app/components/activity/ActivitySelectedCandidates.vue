<script setup lang="ts">
import { UiButton } from "@neoverse-ui/vue";
import type { ActivityParticipantCandidate } from "~/features/activity/types";
import { adminIdentity } from "~/features/admin/identity";

withDefaults(
  defineProps<{
    items: readonly ActivityParticipantCandidate[];
    disabled?: boolean;
  }>(),
  { disabled: false },
);
const emit = defineEmits<{
  remove: [userId: string];
  clear: [];
}>();
const { t } = useSiteLocale();
useScrollport("chips");
</script>

<template>
  <div
    v-if="items.length"
    class="manual-selected-panel activity-scroll-frame"
    data-testid="manual-selected-list"
  >
    <div class="manual-selected-header">
      <span class="activity-muted">
        {{ t("activity.manual.selectedCount", { count: items.length }) }}
      </span>
      <UiButton
        type="button"
        size="sm"
        variant="ghost"
        :disabled="disabled"
        data-testid="manual-selected-clear"
        @click="emit('clear')"
      >
        {{ t("activity.manual.clearSelection") }}
      </UiButton>
    </div>
    <ul ref="chips" class="manual-selected-chips activity-scroll-list">
      <li v-for="item in items" :key="item.user_id" class="manual-selected-chip">
        <span><bdi>{{ adminIdentity(item) }}</bdi></span>
        <UiButton
          type="button"
          size="sm"
          variant="ghost"
          :disabled="disabled"
          :aria-label="t('activity.manual.removeTarget', { name: adminIdentity(item) })"
          :data-testid="`manual-remove-${item.login_name}`"
          @click="emit('remove', item.user_id)"
        >
          ×
        </UiButton>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.manual-selected-panel {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--neoverse-space-2);
  padding: var(--neoverse-space-2);
  border: 1px solid var(--neoverse-color-border-subtle);
  border-radius: var(--neoverse-radius-sm, 0.375rem);
}
.manual-selected-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--neoverse-space-2);
}
.manual-selected-chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--neoverse-space-1);
  max-height: 7.5rem;
}
.manual-selected-chip {
  display: inline-flex;
  max-inline-size: 100%;
  align-items: center;
  gap: var(--neoverse-space-1);
  padding-inline-start: var(--neoverse-space-2);
  border: 1px solid var(--neoverse-color-border-subtle);
  border-radius: var(--neoverse-radius-sm, 0.375rem);
  font-size: 0.875rem;
}
</style>
