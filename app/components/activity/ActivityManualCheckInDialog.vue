<script setup lang="ts">
import { UiButton, UiCheckbox, UiDialog, UiField, UiNotice, UiSelect } from "@neoverse-ui/vue";
import { computed, ref, useId, watch } from "vue";
import { manualActivityAttendance, manualActivityAttendanceBatch } from "~/features/activity/api";
import {
  buildManualCheckInTargets,
  canManuallyRegister,
  isRegistrationRequiredForCheckIn,
  type ManualCheckInAnyTarget,
  mergeSelectedCandidates,
  summarizeRegistrationNeeds,
} from "~/features/activity/manual";
import {
  type ActivityCheckpoint,
  type ActivityParticipantCandidate,
  type ActivityStatus,
  activityErrorKey,
} from "~/features/activity/types";
import type { MessageKey } from "~/i18n";
import ActivityParticipantPicker from "./ActivityParticipantPicker.vue";
import ActivitySelectedCandidates from "./ActivitySelectedCandidates.vue";
import ActivityStepUpDialog from "./ActivityStepUpDialog.vue";

const props = withDefaults(
  defineProps<{
    open: boolean;
    activityId: string;
    activityStatus: ActivityStatus;
    checkpoints: readonly ActivityCheckpoint[];
    checkpointId?: string;
    lockCheckpoint?: boolean;
    actorId?: string;
  }>(),
  { checkpointId: undefined, lockCheckpoint: false, actorId: undefined },
);
const emit = defineEmits<{ close: []; done: [] }>();
const { t } = useSiteLocale();

const nodeControlId = useId();
const pickerControlId = "manual-checkin-candidate-search";
const selectedCpId = ref("");
const selected = ref<ActivityParticipantCandidate[]>([]);
const isLate = ref(false);
const register = ref(true);
const stepUpOpen = ref(false);
const pendingTarget = ref<ManualCheckInAnyTarget>();
const busy = ref(false);
const errorKey = ref<MessageKey>();

const effectiveCpId = computed(() =>
  props.lockCheckpoint ? (props.checkpointId ?? "") : selectedCpId.value,
);
const selectedCheckpoint = computed(() =>
  props.checkpoints.find((cp) => cp.id === effectiveCpId.value),
);
const checkpointOptions = computed(() =>
  props.checkpoints.map((cp) => ({ value: cp.id, label: cp.title })),
);
const selectedIds = computed(() => selected.value.map((item) => item.user_id));
const regSummary = computed(() => summarizeRegistrationNeeds(selected.value));
const requireReg = computed(() => isRegistrationRequiredForCheckIn(selectedCheckpoint.value));
const effectiveRegister = computed(() =>
  regSummary.value.someUnregistered ? requireReg.value || register.value : false,
);
const targetResult = computed(() =>
  buildManualCheckInTargets({
    activityId: props.activityId,
    activityStatus: props.activityStatus,
    checkpoint: selectedCheckpoint.value,
    candidates: selected.value,
    isLate: isLate.value,
    register: effectiveRegister.value,
  }),
);

watch(
  () => [props.open, props.checkpointId],
  () => {
    if (!props.open) return;
    selectedCpId.value = props.checkpointId ?? props.checkpoints[0]?.id ?? "";
    selected.value = [];
    isLate.value = false;
    register.value = true;
    stepUpOpen.value = false;
    pendingTarget.value = undefined;
    busy.value = false;
    errorKey.value = undefined;
  },
  { immediate: true },
);

function selectNode(value: string | number) {
  selectedCpId.value = String(value);
  selected.value = [];
  errorKey.value = undefined;
}

function toggleCandidate(item: ActivityParticipantCandidate) {
  errorKey.value = undefined;
  if (selected.value.some((entry) => entry.user_id === item.user_id)) {
    selected.value = selected.value.filter((entry) => entry.user_id !== item.user_id);
    return;
  }
  const merged = mergeSelectedCandidates(selected.value, [item]);
  selected.value = merged.items;
  if (merged.limitReached) errorKey.value = "activity.manual.batchLimit";
  else register.value = true;
}

function toggleMany(candidates: ActivityParticipantCandidate[], shouldSelect: boolean) {
  errorKey.value = undefined;
  if (!shouldSelect) {
    const drop = new Set(candidates.map((item) => item.user_id));
    selected.value = selected.value.filter((item) => !drop.has(item.user_id));
    return;
  }
  const merged = mergeSelectedCandidates(selected.value, candidates);
  selected.value = merged.items;
  if (merged.limitReached) errorKey.value = "activity.manual.batchLimit";
  else register.value = true;
}

function removeCandidate(userId: string) {
  selected.value = selected.value.filter((item) => item.user_id !== userId);
  errorKey.value = undefined;
}

function startStepUp() {
  if (!targetResult.value.ok || busy.value) return;
  pendingTarget.value = targetResult.value.target;
  stepUpOpen.value = true;
}

async function onVerified(payload: { reason: string; stepUpId: string }) {
  const target = pendingTarget.value;
  if (!target) return;
  busy.value = true;
  errorKey.value = undefined;
  const res =
    target.action === "manual_batch"
      ? await manualActivityAttendanceBatch(
          props.activityId,
          {
            checkpoint_id: target.checkpoint_id,
            user_ids: target.user_ids,
            is_late: target.is_late,
            register: target.register,
            reason: payload.reason,
            step_up_id: payload.stepUpId,
          },
          props.actorId,
        )
      : await manualActivityAttendance(
          props.activityId,
          {
            checkpoint_id: target.checkpoint_id,
            user_id: target.user_id,
            is_late: target.is_late,
            register: target.register,
            reason: payload.reason,
            step_up_id: payload.stepUpId,
          },
          props.actorId,
        );
  busy.value = false;
  stepUpOpen.value = false;
  pendingTarget.value = undefined;
  if (!res.ok) {
    errorKey.value = activityErrorKey(res.code, "manual_checkin");
    return;
  }
  emit("done");
  emit("close");
}
</script>

<template>
  <UiDialog
    :open="open && !stepUpOpen"
    :title="t('activity.console.manualCheckIn')"
    :description="t('activity.manual.checkInDesc')"
    @update:open="!$event && emit('close')"
  >
    <div class="activity-stack" data-testid="manual-checkin-dialog">
      <UiField
        v-if="!lockCheckpoint"
        v-slot="{ controlAttrs }"
        :control-id="nodeControlId"
        :label="t('activity.admin.manageCheckpoints')"
        required
      >
        <UiSelect
          v-bind="controlAttrs"
          :model-value="effectiveCpId"
          :disabled="busy"
          :aria-label="t('activity.admin.manageCheckpoints')"
          :options="checkpointOptions"
          data-testid="manual-checkin-node"
          @update:model-value="selectNode"
        />
      </UiField>

      <ActivityParticipantPicker
        mode="checkin"
        multiple
        :activity-id="activityId"
        :actor-id="actorId"
        :checkpoint-id="effectiveCpId || undefined"
        :control-id="pickerControlId"
        :selected-user-ids="selectedIds"
        :disabled="busy || !selectedCheckpoint"
        @toggle="toggleCandidate"
        @toggle-many="toggleMany"
      />

      <ActivitySelectedCandidates
        :items="selected"
        :disabled="busy"
        @remove="removeCandidate"
        @clear="
          selected = [];
          errorKey = undefined;
        "
      />

      <UiCheckbox v-model="isLate" :disabled="busy">{{ t("activity.pass.late") }}</UiCheckbox>

      <template v-if="regSummary.someUnregistered">
        <template v-if="requireReg">
          <UiCheckbox :model-value="true" disabled>
            {{ t("activity.manual.ensureReg") }}
          </UiCheckbox>
          <p class="activity-muted">
            {{
              selected.length > 1
                ? t("activity.manual.ensureRegRequiredBatch", {
                    count: regSummary.unregisteredCount,
                  })
                : t("activity.manual.ensureRegRequired")
            }}
          </p>
        </template>
        <template v-else-if="canManuallyRegister(activityStatus)">
          <UiCheckbox v-model="register" :disabled="busy" data-testid="manual-checkin-register">
            {{ t("activity.manual.ensureReg") }}
          </UiCheckbox>
          <p class="activity-muted">
            {{
              selected.length > 1
                ? t("activity.manual.ensureRegOptionalBatch", {
                    count: regSummary.unregisteredCount,
                  })
                : t("activity.manual.ensureRegOptional")
            }}
          </p>
        </template>
      </template>
      <p v-else-if="regSummary.allRegistered" class="activity-muted">
        {{
          selected.length > 1
            ? t("activity.manual.alreadyRegisteredHintBatch")
            : t("activity.manual.alreadyRegisteredHint")
        }}
      </p>

      <UiNotice v-if="errorKey" variant="warning" role="alert">{{ t(errorKey) }}</UiNotice>
      <p v-else-if="selected.length && !targetResult.ok" class="activity-muted" role="status">
        {{ t(targetResult.key) }}
      </p>
    </div>
    <template #footer>
      <UiButton variant="secondary" :disabled="busy" @click="emit('close')">
        {{ t("activity.admin.cancelBtn") }}
      </UiButton>
      <UiButton
        variant="primary"
        :disabled="!targetResult.ok || busy"
        :loading="busy"
        data-testid="manual-checkin-confirm"
        @click="startStepUp"
      >
        {{
          selected.length > 1
            ? t("activity.manual.checkInSubmitCount", { count: selected.length })
            : t("activity.console.manualCheckIn")
        }}
      </UiButton>
    </template>
  </UiDialog>

  <ActivityStepUpDialog
    v-if="stepUpOpen && pendingTarget"
    open
    purpose="activity_attendance_override"
    :actor-id="actorId"
    :target="pendingTarget"
    :default-reason="t('activity.manual.checkInDefaultReason')"
    :title="t('activity.console.manualCheckIn')"
    @close="
      stepUpOpen = false;
      pendingTarget = undefined;
    "
    @verified="onVerified"
  />
</template>
