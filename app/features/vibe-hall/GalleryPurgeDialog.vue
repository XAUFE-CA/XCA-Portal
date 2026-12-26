<script setup lang="ts">
import { UiButton, UiDialog, UiField, UiInput, UiNotice, UiRadioGroup } from "@neoverse-ui/vue";
import { computed, onBeforeUnmount, ref, useId } from "vue";
import TotpField from "~/components/admin/TotpField.vue";
import { validAdminReason } from "~/features/authorization/reason";
import { validTotpCode } from "~/features/authorization/step-up";
import type { MessageKey } from "~/i18n";
import type { GallerySession } from "./gallery";
import { GalleryPurge, type PurgeCandidate, purgeMessage } from "./galleryPurge";
import ProjectField from "./ProjectField.vue";

const props = defineProps<{ session: GallerySession; item: PurgeCandidate }>();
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
  const { session, item } = props;
  if (busy.value || !valid.value || session.signal.aborted) return;
  const operation = new GalleryPurge(session, {
    projectId: item.id,
    confirmationName: confirmationName.value,
    reason: reason.value.trim(),
  });
  active = operation;
  busy.value = true;
  error.value = undefined;
  const current = code.value;
  code.value = "";
  const result = await operation.submit(method.value, current);
  if (active !== operation || session.signal.aborted) return;
  active = undefined;
  busy.value = false;
  switch (result) {
    case "saved":
    case "conflict":
    case "notFound":
    case "uncertain":
    case "sessionChanged":
    case "signIn":
    case "denied":
      emit("refresh", purgeMessage(result));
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
    <div class="gallery-purge" :inert="busy">
      <p>{{ t("vibe.author") }} · <bdi>{{ item.author }}</bdi></p>
      <UiField
        v-slot="{ controlAttrs }"
        :control-id="reasonId"
        :label="t('vibe.purgeReason')"
        :description="t('vibe.purgeReasonHint')"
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
          :warning="confirmationName && !matches ? t('vibe.purgeMismatch') : undefined"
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
      <TotpField v-if="method === 'totp'" v-model="code" :busy="busy" focus />
    </div>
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
  display: grid;
  gap: var(--neoverse-space-3);
  overflow-wrap: anywhere;
}
.gallery-purge__name {
  white-space: pre-wrap;
}
</style>
