<script setup lang="ts">
import { UiButton } from "@neoverse-ui/vue";
import { ref } from "vue";
import TotpField from "~/components/admin/TotpField.vue";
import { useSiteLocale } from "~/composables/useSiteLocale";
import { type StepUpMethod, validTotpCode } from "~/features/authorization/step-up";

const props = defineProps<{
  kind: "member" | "invitation";
  highRisk?: boolean;
  busy: boolean;
  confirm: (method: StepUpMethod, code?: string) => void;
}>();
const { t } = useSiteLocale();
const totp = ref(false);
const code = ref("");
function submitTotp() {
  if (props.busy || !totp.value || !validTotpCode(code.value)) return;
  const current = code.value;
  code.value = "";
  props.confirm("totp", current);
}
function back() {
  code.value = "";
  totp.value = false;
}
</script>

<template>
  <form class="admin-stack" @submit.prevent="submitTotp">
    <p>{{ t(highRisk ? "adminMembers.highRiskHint" : "adminMembers.methodHint") }}</p>
    <TotpField v-if="totp" v-model="code" :busy="busy" focus />
    <p v-if="busy" role="status">{{ t("adminMembers.submitting") }}</p>
    <div class="admin-actions" data-neoverse-locale-group>
      <template v-if="totp">
        <UiButton type="submit" :disabled="busy || !validTotpCode(code)">{{
          t("adminMembers.confirmTotp")
        }}</UiButton>
        <UiButton type="button" variant="secondary" :disabled="busy" @click="back">{{
          t("adminMembers.otherMethods")
        }}</UiButton>
      </template>
      <template v-else>
        <UiButton
          type="button"
          :data-testid="kind === 'member' ? 'member-confirm-passkey' : 'invitation-confirm'"
          :disabled="busy"
          @click="confirm('passkey')"
          >{{
            t("adminMembers.confirmPasskey")
          }}</UiButton
        >
        <UiButton type="button" variant="secondary" :disabled="busy" @click="totp = true">{{
          t(highRisk ? "adminMembers.dualTotp" : "adminMembers.useTotp")
        }}</UiButton>
        <UiButton
          v-if="!highRisk"
          type="button"
          variant="secondary"
          :data-testid="kind === 'member' ? 'member-confirm-otp' : 'invitation-otp'"
          :disabled="busy"
          @click="confirm('email_otp')"
          >{{
            t("adminMembers.confirmOtp")
          }}</UiButton
        >
      </template>
      <slot />
    </div>
  </form>
</template>
