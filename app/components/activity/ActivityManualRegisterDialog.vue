<script setup lang="ts">
import { UiButton, UiDialog, UiField, UiInput, UiNotice } from "@neoverse-ui/vue";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { adjustActivityRegistration } from "~/features/activity/api";
import {
  canManuallyRegister,
  manualRegistrationDelay,
  mergeSelectedCandidates,
} from "~/features/activity/manual";
import {
  type ActivityParticipantCandidate,
  type ActivityStatus,
  activityErrorKey,
} from "~/features/activity/types";
import { adminIdentity } from "~/features/admin/identity";
import { validAdminReason } from "~/features/authorization/reason";
import type { MessageKey } from "~/i18n";
import ActivityParticipantPicker from "./ActivityParticipantPicker.vue";
import ActivitySelectedCandidates from "./ActivitySelectedCandidates.vue";

const props = defineProps<{
  open: boolean;
  activityId: string;
  activityStatus: ActivityStatus;
  actorId?: string;
}>();
const emit = defineEmits<{ close: []; done: [] }>();
const { t } = useSiteLocale();

const pickerControlId = "manual-register-candidate-search";
const selected = ref<ActivityParticipantCandidate[]>([]);
const reason = ref("");
const busy = ref(false);
const errorKey = ref<MessageKey>();
const batchSummary = ref<string>();
let submission = 0;

const selectedIds = computed(() => selected.value.map((item) => item.user_id));
const canSubmit = computed(
  () =>
    canManuallyRegister(props.activityStatus) &&
    selected.value.length > 0 &&
    validAdminReason(reason.value) &&
    !busy.value,
);

onBeforeUnmount(() => {
  submission++;
});

watch(
  [() => props.open, () => props.activityId, () => props.actorId],
  ([isOpen]) => {
    submission++;
    if (!isOpen) return;
    selected.value = [];
    reason.value = t("activity.manual.registerDefaultReason");
    errorKey.value = undefined;
    batchSummary.value = undefined;
    busy.value = false;
  },
  { immediate: true },
);

function toggleCandidate(item: ActivityParticipantCandidate) {
  errorKey.value = undefined;
  batchSummary.value = undefined;
  if (selected.value.some((entry) => entry.user_id === item.user_id)) {
    selected.value = selected.value.filter((entry) => entry.user_id !== item.user_id);
    return;
  }
  const merged = mergeSelectedCandidates(selected.value, [item]);
  selected.value = merged.items;
  if (merged.limitReached) errorKey.value = "activity.manual.batchLimit";
}

function toggleMany(candidates: ActivityParticipantCandidate[], shouldSelect: boolean) {
  errorKey.value = undefined;
  batchSummary.value = undefined;
  if (!shouldSelect) {
    const drop = new Set(candidates.map((item) => item.user_id));
    selected.value = selected.value.filter((item) => !drop.has(item.user_id));
    return;
  }
  const merged = mergeSelectedCandidates(selected.value, candidates);
  selected.value = merged.items;
  if (merged.limitReached) errorKey.value = "activity.manual.batchLimit";
}

function removeCandidate(userId: string) {
  selected.value = selected.value.filter((item) => item.user_id !== userId);
  errorKey.value = undefined;
  batchSummary.value = undefined;
}

async function submit() {
  if (!canSubmit.value) return;
  busy.value = true;
  errorKey.value = undefined;
  batchSummary.value = undefined;
  const targets = [...selected.value];
  const current = ++submission;
  const { activityId, actorId } = props;
  const trimmedReason = reason.value.trim();
  const failed: ActivityParticipantCandidate[] = [];
  let succeeded = 0;
  let lastErrorKey: MessageKey | undefined;
  // Submit sequentially without auto-retry so capacity and waitlist order remain explicit.
  // 顺序提交且不自动重试，确保容量上限与候补顺序的结果清晰可控。
  let previousStart: number | undefined;
  for (const [index, target] of targets.entries()) {
    if (previousStart !== undefined) {
      const delay = manualRegistrationDelay(performance.now() - previousStart);
      if (delay) await new Promise<void>((resolve) => setTimeout(resolve, delay));
    }
    if (current !== submission) return;
    previousStart = performance.now();
    const res = await adjustActivityRegistration(
      activityId,
      target.user_id,
      "registered",
      trimmedReason,
      actorId,
    );
    if (current !== submission) return;
    if (res.ok) succeeded += 1;
    else {
      failed.push(target);
      lastErrorKey = activityErrorKey(res.code, "manual_reg");
      if (res.status === 429 || res.status === 401 || res.code === "permission_denied") {
        failed.push(...targets.slice(index + 1));
        break;
      }
    }
  }
  busy.value = false;
  if (failed.length === 0) {
    emit("done");
    emit("close");
    return;
  }
  if (succeeded > 0) {
    emit("done");
    selected.value = failed;
    const names = failed.map((item) => adminIdentity(item)).join("、");
    batchSummary.value = t("activity.manual.batchPartialFailed", {
      succeeded,
      failed: failed.length,
      names,
    });
  }
  errorKey.value = lastErrorKey;
}
</script>

<template>
  <UiDialog
    :open="open"
    :title="t('activity.manual.registerTitle')"
    :description="t('activity.manual.registerNotice')"
    @update:open="!$event && !busy && emit('close')"
  >
    <div class="activity-stack" data-testid="manual-register-dialog">
      <UiNotice v-if="!canManuallyRegister(activityStatus)" variant="warning" role="status">
        {{ t("activity.manual.registerNotPublished") }}
      </UiNotice>
      <ActivityParticipantPicker
        mode="register"
        multiple
        :activity-id="activityId"
        :actor-id="actorId"
        :control-id="pickerControlId"
        :selected-user-ids="selectedIds"
        :disabled="busy || !canManuallyRegister(activityStatus)"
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
          batchSummary = undefined;
        "
      />
      <template v-if="selected.length">
        <UiField control-id="manual-register-reason" :label="t('activity.admin.reason')" required>
          <template #default="{ controlAttrs }">
            <UiInput
              v-bind="controlAttrs"
              id="manual-register-reason"
              v-model="reason"
              :disabled="busy"
              maxlength="240"
              data-testid="manual-register-reason"
            />
          </template>
        </UiField>
        <p v-if="reason && !validAdminReason(reason)" role="alert" class="activity-muted">
          {{ t("activity.admin.invalidReason") }}
        </p>
      </template>
      <UiNotice v-if="batchSummary" variant="warning" role="alert">{{ batchSummary }}</UiNotice>
      <UiNotice v-if="errorKey" variant="warning" role="alert">{{ t(errorKey) }}</UiNotice>
    </div>
    <template #footer>
      <UiButton variant="secondary" :disabled="busy" @click="emit('close')">
        {{ t("activity.admin.cancelBtn") }}
      </UiButton>
      <UiButton
        variant="primary"
        :disabled="!canSubmit"
        :loading="busy"
        data-testid="manual-register-submit"
        @click="submit"
      >
        {{
          selected.length > 1
            ? t("activity.manual.registerSubmitCount", { count: selected.length })
            : t("activity.manual.registerSubmit")
        }}
      </UiButton>
    </template>
  </UiDialog>
</template>
