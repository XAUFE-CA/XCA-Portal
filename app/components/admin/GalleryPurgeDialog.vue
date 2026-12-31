<script setup lang="ts">
import {
  UiButton,
  UiDialog,
  UiField,
  UiInput,
  UiNotice,
  UiRadioGroup,
  UiStack,
} from "@neoverse-ui/vue";
import { computed, onBeforeUnmount, ref, useId } from "vue";
import AdminEmailForm from "~/components/account/AdminEmailForm.vue";
import TotpField from "~/components/admin/TotpField.vue";
import { useAdmin } from "~/features/admin/context";
import { GalleryPurge, type PurgeCandidate, purgeMessage } from "~/features/admin/gallery-review";
import { validAdminReason } from "~/features/authorization/reason";
import { validTotpCode } from "~/features/authorization/step-up";
import ProjectField from "~/features/vibe-hall/ProjectField.vue";
import type { MessageKey } from "~/i18n";

const props = defineProps<{ item: PurgeCandidate }>();
const admin = useAdmin();
const actor = admin.actor.value;
const emit = defineEmits<{ close: []; refresh: [message: MessageKey] }>();
const { t } = useSiteLocale();
const reasonId = useId();
const confirmationName = ref("");
const reason = ref("");
const method = ref<"passkey" | "totp">("passkey");
const methods = computed(() => [
  { value: "passkey", label: t("adminRoles.passkey") },
  { value: "totp", label: t("adminMembers.dualTotp") },
]);
const code = ref("");
const busy = ref(false);
const error = ref<MessageKey>();
const matches = computed(() => confirmationName.value === props.item.name);
const valid = computed(
  () =>
    matches.value &&
    validAdminReason(reason.value) &&
    (method.value === "passkey" || validTotpCode(code.value)),
);
let active: GalleryPurge | undefined;

function choose(value: unknown) {
  if (busy.value || (value !== "passkey" && value !== "totp") || method.value === value) return;
  code.value = "";
  error.value = undefined;
  method.value = value;
}

onBeforeUnmount(() => {
  active?.cancel();
  active = undefined;
});

async function confirm() {
  const { item } = props;
  const current = () =>
    admin.actor.value === actor && admin.can("gallery.purge") && props.item === item;
  if (busy.value || !valid.value || !current()) return;
  const target = {
    projectId: item.id,
    confirmationName: confirmationName.value,
    reason: reason.value.trim(),
  };
  const operation = new GalleryPurge({ actor, target }, admin.request, current);
  active = operation;
  busy.value = true;
  error.value = undefined;
  const otp = code.value;
  code.value = "";
  const result = await operation.submit(method.value, otp);
  if (active !== operation || !current()) return;
  active = undefined;
  busy.value = false;
  switch (result) {
    case "saved":
    case "conflict":
    case "notFound":
    case "uncertain":
      emit("refresh", purgeMessage(result));
      return;
    case "sessionChanged":
    case "signIn":
    case "denied":
      void admin.refresh();
      return;
    default:
      error.value = purgeMessage(result);
  }
}
</script>

<template>
  <UiDialog
    open
    :title="t('vibe.confirmPurge', { name: item.name, version: item.version })"
    :description="t('vibe.purgeHint')"
    @update:open="!$event && !busy && emit('close')"
  >
    <UiStack class="gallery-purge" :gap="3" :inert="busy">
      <p>{{ t("vibe.author") }} · <bdi>{{ item.author }}</bdi></p>
      <UiField
        v-slot="{ controlAttrs }"
        :control-id="reasonId"
        :label="t('galleryReview.purgeReason')"
        :description="t('galleryReview.purgeReasonHint')"
        required
      >
        <UiInput
          v-bind="controlAttrs"
          v-model="reason"
          autocomplete="off"
          :validation="reason && !validAdminReason(reason) ? 'error' : 'none'"
        />
      </UiField>
      <div>
        <bdi class="gallery-purge__name">{{ item.name }}</bdi>
        <ProjectField
          v-model="confirmationName"
          :label="t('vibe.purgeName')"
          :warning="confirmationName && !matches ? t('galleryReview.purgeMismatch') : undefined"
          autocomplete="off"
          required
        />
      </div>
      <fieldset>
        <legend>{{ t("adminRoles.method") }}</legend>
        <UiRadioGroup
          name="gallery-purge-method"
          :aria-label="t('adminRoles.method')"
          :options="methods"
          :model-value="method"
          :disabled="busy"
          @update:model-value="choose"
        />
      </fieldset>
      <p>{{ t("adminMembers.highRiskHint") }}</p>
      <AdminEmailForm
        v-if="error === 'adminMembers.recentOtpRequired'"
        @verified="error = undefined"
        @cancel="error = undefined"
      />
      <TotpField v-else-if="method === 'totp'" v-model="code" :busy="busy" focus />
    </UiStack>
    <p v-if="busy" role="status">{{ t("adminMembers.submitting") }}</p>
    <UiNotice v-if="error" variant="warning" role="alert">{{ t(error) }}</UiNotice>
    <template #footer>
      <UiButton variant="ghost" :disabled="busy" @click="emit('close')">
        {{ t("interaction.cancel") }}
      </UiButton>
      <UiButton variant="danger" :disabled="busy || !valid" :loading="busy" @click="confirm">
        {{ t("vibe.confirmPurgeAction") }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.gallery-purge {
  overflow-wrap: anywhere;
}
.gallery-purge__name {
  white-space: pre-wrap;
}
</style>
