<script setup lang="ts">
import { UiButton } from "@neoverse-ui/vue";
import { ref } from "vue";
import AdminEmailForm from "~/components/account/AdminEmailForm.vue";
import TotpField from "~/components/admin/TotpField.vue";
import { useSiteLocale } from "~/composables/useSiteLocale";
import { type StepUpMethod, validTotpCode } from "~/features/authorization/step-up";

const props = defineProps<{
  kind: "member" | "invitation";
  highRisk?: boolean;
  busy: boolean;
  confirm: (method: StepUpMethod, code?: string) => Promise<"recentOtpRequired" | undefined>;
}>();
const { t } = useSiteLocale();
const totp = ref(false);
const code = ref("");
const email = ref(false);
async function submit(method: StepUpMethod, value?: string) {
  if (props.busy || email.value) return;
  email.value = (await props.confirm(method, value)) === "recentOtpRequired";
}
function verified() {
  if (!email.value || props.busy) return;
  email.value = false;
  if (props.highRisk) totp.value = true;
  else void submit("email_otp");
}
function submitTotp() {
  if (props.busy || !totp.value || !validTotpCode(code.value)) return;
  const current = code.value;
  code.value = "";
  void submit("totp", current);
}
function back() {
  email.value = false;
  code.value = "";
  totp.value = false;
}
</script>

<template>
  <AdminEmailForm v-if="email" @verified="verified" @cancel="back" />
  <form v-else class="admin-stack" @submit.prevent="submitTotp">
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
          @click="submit('passkey')"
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
          @click="submit('email_otp')"
          >{{
            t("adminMembers.confirmOtp")
          }}</UiButton
        >
      </template>
      <slot />
    </div>
  </form>
</template>
