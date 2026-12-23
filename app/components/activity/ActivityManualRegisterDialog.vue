<script setup lang="ts">
import { UiButton, UiDialog, UiField, UiInput, UiNotice } from "@neoverse-ui/vue";
import { computed, ref, watch } from "vue";
import { adjustActivityRegistration } from "~/features/activity/api";
import { canManuallyRegister } from "~/features/activity/manual";
import {
  type ActivityParticipantCandidate,
  type ActivityStatus,
  activityErrorKey,
} from "~/features/activity/types";
import { adminIdentity } from "~/features/admin/identity";
import { validAdminReason } from "~/features/authorization/reason";
import type { MessageKey } from "~/i18n";
import ActivityParticipantPicker from "./ActivityParticipantPicker.vue";

const props = defineProps<{
  open: boolean;
  activityId: string;
  activityStatus: ActivityStatus;
  actorId?: string;
}>();
const emit = defineEmits<{ close: []; done: [] }>();
const { t } = useSiteLocale();

const pickerControlId = "manual-register-candidate-search";
const selected = ref<ActivityParticipantCandidate>();
const reason = ref("");
const busy = ref(false);
const errorKey = ref<MessageKey>();

const canSubmit = computed(
  () =>
    canManuallyRegister(props.activityStatus) &&
    !!selected.value &&
    validAdminReason(reason.value) &&
    !busy.value,
);

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return;
    selected.value = undefined;
    reason.value = t("activity.manual.registerDefaultReason");
    errorKey.value = undefined;
    busy.value = false;
  },
  { immediate: true },
);

async function submit() {
  if (!canSubmit.value || !selected.value) return;
  busy.value = true;
  errorKey.value = undefined;
  const res = await adjustActivityRegistration(
    props.activityId,
    selected.value.user_id,
    "registered",
    reason.value.trim(),
    props.actorId,
  );
  busy.value = false;
  if (!res.ok) {
    errorKey.value = activityErrorKey(res.code, "manual_reg");
    return;
  }
  emit("done");
  emit("close");
}
</script>

<template>
  <UiDialog
    :open="open"
    :title="t('activity.manual.registerTitle')"
    :description="t('activity.manual.registerNotice')"
    @update:open="!$event && emit('close')"
  >
    <div class="activity-stack" data-testid="manual-register-dialog">
      <UiNotice v-if="!canManuallyRegister(activityStatus)" variant="warning" role="status">
        {{ t("activity.manual.registerNotPublished") }}
      </UiNotice>
      <ActivityParticipantPicker
        mode="register"
        :activity-id="activityId"
        :actor-id="actorId"
        :control-id="pickerControlId"
        :selected-user-id="selected?.user_id"
        :disabled="busy || !canManuallyRegister(activityStatus)"
        @select="selected = $event"
      />
      <template v-if="selected">
        <div class="manual-selected">
          <span class="activity-muted">{{ t("activity.manual.targetLabel") }}</span>
          <strong><bdi>{{ adminIdentity(selected) }}</bdi></strong>
        </div>
        <UiField control-id="manual-register-reason" :label="t('activity.admin.reason')" required>
          <template #default="{ controlAttrs }">
            <UiInput
              v-bind="controlAttrs"
              id="manual-register-reason"
              v-model="reason"
              maxlength="240"
              data-testid="manual-register-reason"
            />
          </template>
        </UiField>
        <p v-if="reason && !validAdminReason(reason)" role="alert" class="activity-muted">
          {{ t("activity.admin.invalidReason") }}
        </p>
      </template>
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
        {{ t("activity.manual.registerSubmit") }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.manual-selected {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--neoverse-space-2);
}
</style>
