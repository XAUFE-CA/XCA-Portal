<script setup lang="ts">
import { UiTable } from "@neoverse-ui/vue";
import { type AttendanceRecord, formatDateTime } from "~/features/activity/types";
import { adminIdentity } from "~/features/admin/identity";

defineProps<{ attendance: readonly AttendanceRecord[]; showCheckpoint?: boolean }>();
defineSlots<{ action?(props: { record: AttendanceRecord }): unknown }>();
const { locale, t } = useSiteLocale();
</script>

<template>
  <UiTable
    class="pulse-attendance"
    stacked
    glass-nesting="inherit"
    :aria-label="t('activity.admin.records')"
  >
    <thead>
      <tr>
        <th scope="col">{{ t("activity.pass.participant") }}</th>
        <th v-if="showCheckpoint" scope="col">{{ t("activity.admin.manageCheckpoints") }}</th>
        <th scope="col">{{ t("activity.console.methodTime") }}</th>
        <th scope="col" class="attendance-state">{{ t("adminRoles.state") }}</th>
        <th v-if="$slots.action" scope="col" class="attendance-action">
          {{ t("adminRoles.action") }}
        </th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="record in attendance" :key="record.id">
        <td><bdi>{{ adminIdentity(record) }}</bdi></td>
        <td v-if="showCheckpoint">{{ record.checkpoint_title }}</td>
        <td>
          {{ t(`activity.method.${record.verification_method}`) }} ·
          <time :datetime="record.checked_in_at">{{
            formatDateTime(record.checked_in_at, locale)
          }}</time>
        </td>
        <td class="attendance-state">
          {{ t(`activity.mark.${record.status}`) }}
          <template v-if="record.is_late"> · {{ t("activity.pass.late") }}</template>
        </td>
        <td v-if="$slots.action" class="attendance-action" data-table-action>
          <slot name="action" :record="record" />
        </td>
      </tr>
    </tbody>
  </UiTable>
</template>

<style scoped>
td {
  overflow-wrap: anywhere;
}
@container ui-table (width > 48rem) {
  :is(.attendance-state, .attendance-action) {
    text-align: center;
    white-space: nowrap;
  }
}
.attendance-action :deep(button) {
  vertical-align: middle;
}
</style>
