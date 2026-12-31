<script setup lang="ts">
import {
  UiAction,
  UiButton,
  UiDialog,
  UiField,
  UiInput,
  UiNotice,
  UiRadioGroup,
} from "@neoverse-ui/vue";
import { computed, onBeforeUnmount, ref } from "vue";
import { NuxtLink } from "#components";
import AdminEmailForm from "~/components/account/AdminEmailForm.vue";
import TotpField from "~/components/admin/TotpField.vue";
import { useSiteLocale } from "~/composables/useSiteLocale";
import { TERMINAL_LOGIN_LINK } from "~/config/site";
import { accountLink } from "~/features/account/sections";
import { useAdmin } from "~/features/admin/context";
import { assignmentErrors, type RoleSelection, roleIntent } from "~/features/admin/role-change";
import type { AssignmentCode } from "~/features/authorization/assignment-step-up";
import type { AssignmentOperation, AssignmentRequest } from "~/features/authorization/assignments";
import { validAdminReason } from "~/features/authorization/reason";
import { type StepUpMethod, validTotpCode } from "~/features/authorization/step-up";

const props = defineProps<{
  target: RoleSelection;
  prepare: (request: AssignmentRequest) => AssignmentOperation;
}>();
const emit = defineEmits<{ close: [] }>();
const { t } = useSiteLocale();
const admin = useAdmin();
const owner = admin.actor.value;
const reason = ref("");
const method = ref<StepUpMethod>("passkey");
const code = ref("");
const preset = computed(() =>
  props.target.action === "grant" ? props.target.preset : props.target.role,
);
const highRisk = computed(() => preset.value === "full_admin");
const valid = computed(
  () => validAdminReason(reason.value) && (method.value !== "totp" || validTotpCode(code.value)),
);
const methods = computed(() => {
  const choices: { value: StepUpMethod; label: string }[] = [
    { value: "passkey", label: t("adminRoles.passkey") },
    { value: "totp", label: t(highRisk.value ? "adminMembers.dualTotp" : "adminMembers.useTotp") },
  ];
  if (!highRisk.value) choices.push({ value: "email_otp", label: t("adminRoles.otp") });
  return choices;
});
function choose(value: unknown) {
  const selected = methods.value.find((choice) => choice.value === value);
  if (!selected || selected.value === method.value) return;
  if (email.value) error.value = undefined;
  code.value = "";
  method.value = selected.value;
}
const busy = ref(false);
const error = ref<AssignmentCode>();
const email = computed(() => error.value === "recent_otp_required");
function verified() {
  if (!email.value || busy.value) return;
  error.value = undefined;
  if (!highRisk.value && method.value === "email_otp") void submit();
}
const stale = computed(
  () =>
    error.value === "assignment_conflict" ||
    error.value === "assignment_not_found" ||
    error.value === "already_submitted",
);
let active: AssignmentOperation | undefined;
function cancel() {
  active?.cancel();
  active = undefined;
  emit("close");
}
onBeforeUnmount(() => {
  active?.cancel();
  active = undefined;
});
async function submit() {
  const target = props.target;
  if (
    !valid.value ||
    email.value ||
    stale.value ||
    busy.value ||
    !owner ||
    admin.actor.value !== owner ||
    owner === target.userId ||
    !admin.can(`rbac.assignment.${target.action}`)
  )
    return;
  const operation = props.prepare(roleIntent(target, reason.value.trim()));
  active = operation;
  busy.value = true;
  error.value = undefined;
  const current = code.value;
  code.value = "";
  const outcome = await operation.submit(method.value, current);
  if (outcome.status === "applied") {
    if ("assignmentIds" in outcome)
      admin.notify(
        owner,
        outcome.assignmentIds.length ? "adminRoles.appliedBundle" : "adminRoles.noChange",
      );
    else
      admin.notify(
        owner,
        target.action === "grant" ? "adminRoles.appliedGrant" : "adminRoles.appliedRevoke",
      );
  }
  if (outcome.status === "uncertain")
    admin.notify(owner, `adminRoles.observed.${outcome.observation.state}`);
  if (
    outcome.status === "rejected" &&
    (outcome.code === "permission_denied" || outcome.code === "authentication_required")
  )
    admin.notify(owner, assignmentErrors[outcome.code]);
  if (active !== operation) return;
  active = undefined;
  busy.value = false;
  if (outcome.status === "rejected") error.value = outcome.code;
  else emit("close");
}
</script>

<template>
  <UiDialog
    open
    :title="t(target.action === 'grant' ? 'adminRoles.confirmGrant' : 'adminRoles.confirmRevoke')"
    :description="
      t(
        target.action === 'grant'
          ? `accountPermissions.${preset}Description`
          : 'adminRoles.revokeHint',
      )
    "
    @update:open="!$event && cancel()"
  >
    <form id="role-confirmation" class="admin-stack role-confirmation" @submit.prevent="submit">
      <div class="admin-inset">
        <strong
          >{{ t(`accountPermissions.${preset}`) }} ·
          {{ t("accountPermissions.global") }}</strong
        >
        <p v-if="target.action === 'grant'"><bdi>{{ target.identity }}</bdi></p>
        <p class="admin-id">{{ t("adminRoles.accountId") }}: {{ target.userId }}</p>
        <p v-if="target.action === 'revoke'" class="admin-id">
          {{ t("adminRoles.assignmentId") }}: {{ target.assignmentId }}
        </p>
      </div>
      <UiField
        control-id="role-reason"
        :label="t('adminRoles.reason')"
        :description="t('adminRoles.reasonHint')"
        required
      >
        <template #default="{ controlAttrs }"
          ><UiInput
            v-bind="controlAttrs"
            id="role-reason"
            :model-value="reason"
            :disabled="busy || email"
            autocomplete="off"
            @update:model-value="reason = String($event)"
          /></template
        >
      </UiField>
      <fieldset class="admin-group">
        <legend>{{ t("adminRoles.method") }}</legend>
        <UiRadioGroup
          name="role-step-up-method"
          :aria-label="t('adminRoles.method')"
          :options="methods"
          :model-value="method"
          :disabled="busy"
          @update:model-value="choose"
        />
      </fieldset>
      <p>{{ t(highRisk ? "adminMembers.highRiskHint" : "adminMembers.methodHint") }}</p>
      <AdminEmailForm v-if="email" @verified="verified" @cancel="error = undefined" />
      <TotpField v-else-if="method === 'totp'" v-model="code" :busy="busy" />
      <p v-if="busy" role="status">{{ t("adminRoles.verifying") }}</p>
      <UiNotice v-if="error" variant="warning" role="alert">{{
        t(assignmentErrors[error])
      }}</UiNotice>
      <UiAction
        v-if="error === 'passkey_required' || error === 'totp_not_ready'"
        :as="NuxtLink"
        :to="accountLink('security')"
      >
        {{ t("accountCenter.security") }}
      </UiAction>
      <UiAction
        v-if="error === 'authentication_required'"
        :as="NuxtLink"
        :to="TERMINAL_LOGIN_LINK"
        >{{
          t("adminRoles.recover")
        }}</UiAction
      >
    </form>
    <template #footer>
      <UiButton variant="secondary" @click="cancel">{{ t("interaction.cancel") }}</UiButton>
      <UiButton
        type="submit"
        form="role-confirmation"
        :variant="target.action === 'revoke' ? 'danger' : 'primary'"
        :disabled="!valid || stale || busy || email"
        :loading="busy"
        >{{
          t(target.action === "grant" ? "adminRoles.confirmGrant" : "adminRoles.confirmRevoke")
        }}</UiButton
      >
    </template>
  </UiDialog>
</template>

<style scoped>
.role-confirmation {
  overflow-wrap: anywhere;
}
.role-confirmation .admin-inset {
  display: grid;
  gap: var(--neoverse-space-1);
}
</style>
