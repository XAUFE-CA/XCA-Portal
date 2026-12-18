<script setup lang="ts">
import { UiAction, UiButton, UiCard, UiField, UiNotice, UiSelect } from "@neoverse-ui/vue";
import { computed, shallowRef, watch } from "vue";
import AccountReveal from "~/components/account/AccountReveal.vue";
import type { ActivityDetail, AttendancePage } from "~/features/activity/types";
import { useAdmin } from "~/features/admin/context";
import { useAdminQuery } from "~/features/admin/query";
import ActivityAttendanceTable from "./ActivityAttendanceTable.vue";

const props = defineProps<{ detail: ActivityDetail }>();
const { t } = useSiteLocale();
const admin = useAdmin();
const selection = shallowRef({ checkpoint: "", cursors: [] as string[] });
const options = computed(() => [
  { value: "", label: t("activity.admin.allCheckpoints") },
  ...props.detail.checkpoints.map((cp) => ({ value: cp.id, label: cp.title })),
]);
const { data, state, refresh } = useAdminQuery<AttendancePage>(() => {
  if (!admin.can("activity.attendance.manage")) return;
  const params = new URLSearchParams();
  const { checkpoint, cursors } = selection.value;
  if (checkpoint) params.set("checkpoint_id", checkpoint);
  const cursor = cursors.at(-1);
  if (cursor) params.set("cursor", cursor);
  return `/api/v1/admin/activities/${props.detail.id}/attendance${params.size ? `?${params}` : ""}`;
});
function select(value: string | number) {
  selection.value = { checkpoint: String(value), cursors: [] };
}
function page(next: boolean) {
  const { checkpoint, cursors } = selection.value;
  const cursor = data.value?.next_cursor;
  if (next && cursor) selection.value = { checkpoint, cursors: [...cursors, cursor] };
  if (!next && cursors.length) selection.value = { checkpoint, cursors: cursors.slice(0, -1) };
}
watch(
  () => props.detail,
  () => {
    const { checkpoint, cursors } = selection.value;
    if (!options.value.some((item) => item.value === checkpoint)) select("");
    else if (cursors.length) select(checkpoint);
    else void refresh();
  },
);
</script>

<template>
  <UiCard class="admin-panel admin-stack" surface="auto">
    <div class="activity-toolbar">
      <UiField
        v-slot="{ controlAttrs }"
        control-id="attendance-checkpoint"
        :label="t('activity.admin.manageCheckpoints')"
      >
        <UiSelect
          v-bind="controlAttrs"
          :aria-label="t('activity.admin.manageCheckpoints')"
          :model-value="selection.checkpoint"
          :options="options"
          @update:model-value="select"
        />
      </UiField>
      <UiAction
        variant="secondary"
        :href="`/api/v1/admin/activities/${detail.id}/export?kind=attendance`"
      >
        {{ t("activity.console.exportAttendance") }}
      </UiAction>
    </div>
    <AccountReveal :loading="state === 'loading'" :label="t('activity.loading')" variant="table">
      <template v-if="data">
        <ActivityAttendanceTable
          v-if="data.attendance.length"
          :attendance="data.attendance"
          show-checkpoint
        />
        <p v-else class="activity-muted" role="status">{{ t("activity.admin.noAttendance") }}</p>
        <nav
          v-if="selection.cursors.length || data.next_cursor"
          class="admin-actions"
          :aria-label="t('activity.admin.records')"
        >
          <UiButton
            variant="secondary"
            :disabled="!selection.cursors.length"
            @click="page(false)"
            >{{
              t("adminMembers.previous")
            }}</UiButton
          >
          <span role="status">{{
            t("adminMembers.page", { page: selection.cursors.length + 1 })
          }}</span>
          <UiButton variant="secondary" :disabled="!data.next_cursor" @click="page(true)">{{
            t("adminMembers.next")
          }}</UiButton>
        </nav>
      </template>
      <UiNotice v-else-if="state === 'error'" role="alert" variant="warning">
        {{ t("activity.error.service_unavailable") }}
        <UiButton size="sm" variant="secondary" @click="refresh()">{{
          t("activity.refreshStatus")
        }}</UiButton>
      </UiNotice>
      <UiNotice v-else role="alert" variant="warning">{{
        t("activity.error.permission_denied")
      }}</UiNotice>
    </AccountReveal>
  </UiCard>
</template>
