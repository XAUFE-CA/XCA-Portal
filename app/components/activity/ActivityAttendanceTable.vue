<script setup lang="ts">
import { UiTable } from "@neoverse-ui/vue";
import { type AttendanceRecord, formatDateTime } from "~/features/activity/types";
import { adminIdentity } from "~/features/admin/identity";

defineProps<{ attendance: readonly AttendanceRecord[]; showCheckpoint?: boolean }>();
defineSlots<{ action?(props: { record: AttendanceRecord }): unknown }>();
const { locale, t } = useSiteLocale();
</script>

<template>
  <UiTable class="pulse-attendance" :aria-label="t('activity.admin.records')">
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
        <td v-if="$slots.action" class="attendance-action">
          <slot name="action" :record="record" />
        </td>
      </tr>
    </tbody>
  </UiTable>
</template>

<style>
.pulse-attendance {
  --neoverse-table-filter: none;
  width: 100%;
  overflow-wrap: anywhere;
}
.pulse-attendance :is(th, td) {
  vertical-align: middle;
  text-align: start;
}
.pulse-attendance :is(.attendance-state, .attendance-action) {
  text-align: center;
  white-space: nowrap;
}
.pulse-attendance .attendance-action button {
  vertical-align: middle;
}
@media (max-width: 54rem) {
  .pulse-attendance,
  .pulse-attendance tbody {
    display: block;
  }
  .pulse-attendance thead {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    clip-path: inset(50%);
    overflow: hidden;
  }
  .pulse-attendance tbody tr {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    padding: var(--neoverse-space-3);
  }
  .pulse-attendance tbody tr + tr {
    border-block-start: var(--neoverse-border-width-thin) solid var(--neoverse-table-grid-line);
  }
  .pulse-attendance td {
    display: block;
    grid-column: 1 / -1;
    padding: var(--neoverse-space-1) 0;
    border: none;
    box-shadow: none;
  }
  .pulse-attendance .attendance-state {
    grid-column: 1;
    text-align: start;
    white-space: normal;
  }
  .pulse-attendance .attendance-action {
    grid-column: 2;
  }
}
</style>
