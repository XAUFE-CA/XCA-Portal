<script setup lang="ts">
import { UiAction, UiButton, UiCard, UiNotice } from "@neoverse-ui/vue";
import { computed, ref } from "vue";
import { revokeActivityAttendance } from "~/features/activity/api";
import {
  type ActivityCheckpoint,
  type ActivityStatus,
  type AttendanceRecord,
  activityErrorKey,
} from "~/features/activity/types";
import ActivityAttendanceTable from "./ActivityAttendanceTable.vue";
import ActivityManualCheckInDialog from "./ActivityManualCheckInDialog.vue";
import ActivityManualRegisterDialog from "./ActivityManualRegisterDialog.vue";
import ActivityStepUpDialog from "./ActivityStepUpDialog.vue";

const props = defineProps<{
  activityId: string;
  activityStatus: ActivityStatus;
  checkpointId: string;
  checkpoints: readonly ActivityCheckpoint[];
  actorId?: string;
  attendance: readonly AttendanceRecord[];
}>();
const emit = defineEmits<{ refresh: [] }>();
const { t } = useSiteLocale();

const manualOpen = ref(false);
const registerOpen = ref(false);
const errorText = ref("");
const revokeId = ref<string>();

const stepUpTarget = computed(() => {
  if (!revokeId.value) return undefined;
  return {
    activity_id: props.activityId,
    action: "revoke",
    attendance_id: revokeId.value,
  };
});

async function onRevokeVerified(payload: { reason: string; stepUpId: string }) {
  const id = revokeId.value;
  revokeId.value = undefined;
  errorText.value = "";
  if (!id) return;
  const res = await revokeActivityAttendance(
    props.activityId,
    id,
    payload.reason,
    payload.stepUpId,
    props.actorId,
  );
  if (!res.ok) {
    errorText.value = t(
      res.code === "activity_not_found"
        ? "activity.console.alreadyRevoked"
        : activityErrorKey(res.code),
    );
  }
  emit("refresh");
}
</script>

<template>
  <UiCard class="activity-panel" surface="auto">
    <div class="activity-toolbar">
      <h2>{{ t("activity.admin.records") }}</h2>
      <div class="activity-inline-actions" data-neoverse-locale-group>
        <UiButton
          size="sm"
          variant="secondary"
          data-testid="pulse-register-btn"
          @click="registerOpen = true"
        >
          {{ t("activity.manual.register") }}
        </UiButton>
        <UiButton
          size="sm"
          variant="secondary"
          data-testid="pulse-manual-btn"
          @click="manualOpen = true"
        >
          {{ t("activity.console.manualCheckIn") }}
        </UiButton>
        <UiAction
          size="sm"
          variant="ghost"
          :href="`/api/v1/admin/activities/${activityId}/export?kind=registrations`"
        >
          {{ t("activity.console.exportRegistrations") }}
        </UiAction>
        <UiAction
          size="sm"
          variant="ghost"
          :href="`/api/v1/admin/activities/${activityId}/export?kind=attendance`"
        >
          {{ t("activity.console.exportAttendance") }}
        </UiAction>
        <UiAction
          size="sm"
          variant="ghost"
          :href="`/api/v1/admin/activities/${activityId}/export?kind=summary`"
        >
          {{ t("activity.console.exportSummary") }}
        </UiAction>
      </div>
    </div>

    <UiNotice v-if="errorText" variant="warning" role="status">{{ errorText }}</UiNotice>

    <ActivityAttendanceTable v-if="attendance.length" :attendance="attendance">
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
    <p v-else class="activity-muted">{{ t("activity.console.noAttendance") }}</p>

    <ActivityManualRegisterDialog
      :open="registerOpen"
      :activity-id="activityId"
      :activity-status="activityStatus"
      :actor-id="actorId"
      @close="registerOpen = false"
      @done="emit('refresh')"
    />
    <ActivityManualCheckInDialog
      :open="manualOpen"
      :activity-id="activityId"
      :activity-status="activityStatus"
      :checkpoints="checkpoints"
      :checkpoint-id="checkpointId"
      lock-checkpoint
      :actor-id="actorId"
      @close="manualOpen = false"
      @done="emit('refresh')"
    />

    <ActivityStepUpDialog
      v-if="revokeId && stepUpTarget"
      open
      purpose="activity_attendance_override"
      :actor-id="actorId"
      :target="stepUpTarget"
      @close="revokeId = undefined"
      @verified="onRevokeVerified"
    />
  </UiCard>
</template>
