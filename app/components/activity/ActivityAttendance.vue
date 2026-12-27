<script setup lang="ts">
import {
  UiAction,
  UiButton,
  UiCard,
  UiEmptyState,
  UiField,
  UiNotice,
  UiSelect,
} from "@neoverse-ui/vue";
import { computed, ref, shallowRef, watch } from "vue";
import AccountReveal from "~/components/account/AccountReveal.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { revokeActivityAttendance } from "~/features/activity/api";
import {
  type ActivityDetail,
  type AttendancePage,
  activityErrorKey,
} from "~/features/activity/types";
import { useAdmin } from "~/features/admin/context";
import { useAdminQuery } from "~/features/admin/query";
import type { MessageKey } from "~/i18n";
import ActivityAttendanceTable from "./ActivityAttendanceTable.vue";
import ActivityManualCheckInDialog from "./ActivityManualCheckInDialog.vue";
import ActivityStepUpDialog from "./ActivityStepUpDialog.vue";

const props = defineProps<{ detail: ActivityDetail; actorId?: string }>();
const emit = defineEmits<{ refresh: [] }>();
const { t } = useSiteLocale();
const admin = useAdmin();
const selection = shallowRef({ checkpoint: "", cursors: [] as string[] });
const checkInOpen = ref(false);
const revokeId = ref<string>();
const actionError = ref<MessageKey>();
const options = computed(() => [
  { value: "", label: t("activity.admin.allCheckpoints") },
  ...props.detail.checkpoints.map((cp) => ({ value: cp.id, label: cp.title })),
]);
const revokeTarget = computed(() => {
  if (!revokeId.value) return undefined;
  return {
    activity_id: props.detail.id,
    action: "revoke",
    attendance_id: revokeId.value,
  };
});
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

async function onRevokeVerified(payload: { reason: string; stepUpId: string }) {
  const id = revokeId.value;
  revokeId.value = undefined;
  actionError.value = undefined;
  if (!id) return;
  const res = await revokeActivityAttendance(
    props.detail.id,
    id,
    payload.reason,
    payload.stepUpId,
    props.actorId,
  );
  if (!res.ok) actionError.value = activityErrorKey(res.code);
  void refresh();
  emit("refresh");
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
    <div class="activity-toolbar attendance-tools">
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
      <div class="activity-inline-actions">
        <UiButton
          variant="secondary"
          :disabled="!detail.checkpoints.length"
          data-testid="admin-manual-checkin-btn"
          @click="checkInOpen = true"
        >
          <template #leading><SiteIcon name="scan" aria-hidden="true" /></template>
          {{ t("activity.console.manualCheckIn") }}
        </UiButton>
        <UiAction
          variant="secondary"
          :href="`/api/v1/admin/activities/${detail.id}/export?kind=attendance`"
        >
          {{ t("activity.console.exportAttendance") }}
        </UiAction>
      </div>
    </div>
    <UiNotice v-if="actionError" variant="warning" role="alert">{{ t(actionError) }}</UiNotice>
    <AccountReveal
      :loading="state === 'loading'"
      :label="t('activity.loading')"
      variant="table"
      :columns="5"
      action
    >
      <template v-if="data">
        <ActivityAttendanceTable
          v-if="data.attendance.length"
          :attendance="data.attendance"
          show-checkpoint
        >
          <template #action="{ record }">
            <UiButton
              v-if="record.status === 'valid'"
              size="sm"
              variant="ghost"
              @click="revokeId = record.id"
            >
              {{ t("activity.console.revokeAttendance") }}
            </UiButton>
          </template>
        </ActivityAttendanceTable>
        <UiEmptyState
          v-else
          variant="compact"
          role="status"
          :title="t('activity.admin.noAttendance')"
        />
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
    <ActivityManualCheckInDialog
      :open="checkInOpen"
      :activity-id="detail.id"
      :activity-status="detail.status"
      :checkpoints="detail.checkpoints"
      :checkpoint-id="selection.checkpoint || undefined"
      :actor-id="actorId"
      @close="checkInOpen = false"
      @done="
        refresh();
        emit('refresh');
      "
    />
    <ActivityStepUpDialog
      v-if="revokeId && revokeTarget"
      open
      purpose="activity_attendance_override"
      :actor-id="actorId"
      :target="revokeTarget"
      @close="revokeId = undefined"
      @verified="onRevokeVerified"
    />
  </UiCard>
</template>

<style scoped>
.attendance-tools {
  align-items: end;
}
.attendance-tools > :first-child {
  flex: 1 1 13rem;
}
</style>
