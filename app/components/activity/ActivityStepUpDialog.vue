<script setup lang="ts">
import { UiButton, UiDialog, UiField, UiInput, UiNotice, UiRadioGroup } from "@neoverse-ui/vue";
import { computed, ref, watch } from "vue";
import AdminEmailForm from "~/components/account/AdminEmailForm.vue";
import { runActivityStepUp } from "~/features/activity/api";
import {
  type ActivityStepUpRequest,
  type ActivityStepUpTarget,
  activityErrorKey,
  validActivityTotp,
} from "~/features/activity/types";
import { validAdminReason } from "~/features/authorization/reason";
import ActivityTotpField from "./ActivityTotpField.vue";

const props = defineProps<{
  open: boolean;
  purpose: ActivityStepUpRequest["purpose"];
  title?: string;
  defaultReason?: string;
  target: Omit<ActivityStepUpTarget, "reason">;
  actorId?: string;
}>();
const emit = defineEmits<{
  close: [];
  verified: [payload: { reason: string; stepUpId: string }];
}>();

const { t } = useSiteLocale();
const reason = ref(props.defaultReason ?? "");
const method = ref<ActivityStepUpRequest["method"]>("passkey");
const totp = ref("");
const busy = ref(false);
const needsEmail = ref(false);
const errorText = ref("");

const methods = computed(() => [
  { value: "passkey", label: t("adminRoles.passkey") },
  { value: "totp", label: t("activity.admin.useTotp") },
  { value: "email_otp", label: t("adminRoles.otp") },
]);
const validReason = computed(() => validAdminReason(reason.value));
const valid = computed(
  () => validReason.value && (method.value !== "totp" || validActivityTotp(totp.value)),
);

function selectMethod(value: unknown) {
  if (value !== "passkey" && value !== "email_otp" && value !== "totp") return;
  method.value = value;
  needsEmail.value = false;
  totp.value = "";
  errorText.value = "";
}

watch(
  () => props.open,
  (isOpen) => {
    totp.value = "";
    needsEmail.value = false;
    if (isOpen) {
      reason.value = props.defaultReason ?? "";
      errorText.value = "";
      method.value = "passkey";
    }
  },
);

function resumeEmail() {
  if (!needsEmail.value || !props.open) return;
  needsEmail.value = false;
  void submit();
}

async function submit() {
  if (!valid.value || busy.value || needsEmail.value) return;
  busy.value = true;
  errorText.value = "";
  const trimmed = reason.value.trim();
  const proof = runActivityStepUp(
    {
      purpose: props.purpose,
      method: method.value,
      code: method.value === "totp" ? totp.value : undefined,
      target: { ...props.target, reason: trimmed },
    },
    props.actorId,
  );
  totp.value = "";
  const res = await proof;
  busy.value = false;
  if (!res.ok) {
    if (method.value === "email_otp" && res.code === "recent_otp_required") {
      needsEmail.value = true;
      return;
    }
    errorText.value = t(activityErrorKey(res.code));
    return;
  }
  emit("verified", { reason: trimmed, stepUpId: res.data });
}
</script>

<template>
  <UiDialog
    :open="open"
    :title="title || t('activity.admin.stepUpTitle')"
    :description="t('activity.admin.stepUpHint')"
    @update:open="!$event && emit('close')"
  >
    <form id="activity-stepup-form" class="activity-stack" @submit.prevent="submit">
      <UiField control-id="activity-stepup-reason" :label="t('activity.admin.reason')" required>
        <template #default="{ controlAttrs }">
          <UiInput
            v-bind="controlAttrs"
            id="activity-stepup-reason"
            v-model="reason"
            :disabled="busy || needsEmail"
            maxlength="240"
            data-testid="activity-stepup-reason"
          />
        </template>
      </UiField>
      <p v-if="reason && !validReason" role="alert" class="activity-muted">
        {{ t("activity.admin.invalidReason") }}
      </p>
      <UiField control-id="activity-stepup-method" :label="t('adminRoles.method')">
        <UiRadioGroup
          :model-value="method"
          :options="methods"
          :disabled="busy"
          :aria-label="t('adminRoles.method')"
          @update:model-value="selectMethod"
        />
      </UiField>
      <ActivityTotpField
        v-if="method === 'totp'"
        v-model="totp"
        :disabled="busy"
        @update:model-value="errorText = ''"
      />
      <UiNotice v-if="errorText" variant="warning" role="status">{{ errorText }}</UiNotice>
    </form>
    <AdminEmailForm v-if="needsEmail" @verified="resumeEmail" @cancel="needsEmail = false" />
    <template v-if="!needsEmail" #footer>
      <UiButton variant="secondary" @click="emit('close')">
        {{ t("activity.admin.cancelBtn") }}
      </UiButton>
      <UiButton
        type="submit"
        form="activity-stepup-form"
        variant="primary"
        :disabled="!valid"
        :loading="busy"
        data-testid="activity-stepup-submit"
      >
        {{ t("activity.admin.confirm") }}
      </UiButton>
    </template>
  </UiDialog>
</template>
