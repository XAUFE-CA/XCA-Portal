<script setup lang="ts">
import { UiDetailList, UiSkeleton } from "@neoverse-ui/vue";
import { directoryStatuses, type MemberPage } from "~/features/admin/member-records";

defineProps<{ statuses?: MemberPage["statuses"] }>();
const { t } = useSiteLocale();
</script>

<template>
  <UiDetailList variant="grid" class="membership-strip" :aria-label="t('adminMembers.stats')">
    <div>
      <dt>{{ t("adminMembers.total") }}</dt>
      <dd v-if="statuses">{{ statuses.active + statuses.suspended }}</dd>
      <dd v-else aria-hidden="true"><UiSkeleton width="3ch" :lines="1" /></dd>
    </div>
    <div v-for="key in directoryStatuses" :key="key">
      <dt>{{ t(`adminMembers.status.${key}`) }}</dt>
      <dd v-if="statuses">{{ statuses[key] }}</dd>
      <dd v-else aria-hidden="true"><UiSkeleton width="3ch" :lines="1" /></dd>
    </div>
  </UiDetailList>
</template>

<style scoped>
.membership-strip {
  --neoverse-detail-list-grid-min-width: var(--neoverse-space-32);
}
</style>
