<script setup lang="ts">
import {
  UiButton,
  UiCard,
  UiDetailList,
  UiDialog,
  UiNotice,
  UiSkeleton,
  UiStack,
  UiStatusIndicator,
} from "@neoverse-ui/vue";
import { computed, watch } from "vue";
import GitHubStepUpDialog from "~/components/account/GitHubStepUpDialog.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { useGitHub } from "~/features/account/use-github";
import type { AuthIdentity } from "~/features/auth/session/client";

const props = defineProps<{ identity: AuthIdentity; disabled: boolean }>();
const emit = defineEmits<{ busy: [value: boolean]; readOnly: [] }>();
const { t, locale } = useSiteLocale();
const {
  status,
  confirmation,
  stepUp,
  notice,
  loading,
  pending,
  busy,
  remove,
  submit,
  refresh,
  dismiss,
} = useGitHub(props.identity.user_id, () => emit("readOnly"));
const blocked = computed(() => props.disabled || loading.value || !!pending.value);
const unlink = computed(() => confirmation.value?.purpose === "unbind");
const dates = computed(
  () => new Intl.DateTimeFormat(locale.value, { dateStyle: "medium", timeStyle: "short" }),
);
let restoreFocus = false;
watch(
  busy,
  (value) => {
    if (value) restoreFocus = true;
    emit("busy", value);
  },
  { flush: "sync" },
);
watch(
  [busy, loading],
  ([active, reading]) => {
    if (active || reading || !restoreFocus) return;
    restoreFocus = false;
    const trigger = document.getElementById("github-action");
    (trigger ?? document.getElementById("account-github-title"))?.focus();
  },
  { flush: "post" },
);
</script>

<template>
  <UiCard
    v-if="status?.enabled || status?.binding || notice || (!status && loading)"
    as="section"
    surface="auto"
    class="account-panel"
    data-testid="account-github"
    aria-labelledby="account-github-title"
    :aria-busy="!!pending || loading"
  >
    <UiStack direction="row" align="center" justify="between" wrap="wrap" :gap="3">
      <div class="account-actions">
        <h2 id="account-github-title" class="ui-section-title" tabindex="-1">
          <SiteIcon name="security" aria-hidden="true" />
          {{ t("github.title") }}
        </h2>
        <UiStatusIndicator v-if="status?.binding" status="success" size="sm">
          {{ t("github.connected") }}
        </UiStatusIndicator>
      </div>
      <template v-if="status">
        <UiButton
          v-if="status.binding"
          id="github-action"
          data-testid="github-unbind"
          variant="secondary"
          :disabled="blocked || busy"
          :loading="pending === 'unbind'"
          @click="remove"
          >{{
            t("github.remove")
          }}</UiButton
        >
        <UiButton
          v-else-if="status.enabled"
          id="github-action"
          data-testid="github-start"
          :disabled="blocked || busy"
          :loading="pending === 'start' || pending === 'bind'"
          @click="submit(true)"
          >{{
            t("github.connect")
          }}</UiButton
        >
      </template>
    </UiStack>
    <UiSkeleton v-if="!status && loading" />
    <template v-else-if="status">
      <UiDetailList v-if="status.binding">
        <div>
          <dt>{{ t("github.created") }}</dt>
          <dd>
            <time :datetime="status.binding.created_at">{{
              dates.format(new Date(status.binding.created_at))
            }}</time>
          </dd>
        </div>
        <div>
          <dt>{{ t("passkey.lastUsed") }}</dt>
          <dd>
            <time v-if="status.binding.last_used_at" :datetime="status.binding.last_used_at">
              {{ dates.format(new Date(status.binding.last_used_at)) }}
            </time>
            <template v-else>{{ t("passkey.never") }}</template>
          </dd>
        </div>
      </UiDetailList>
      <p v-else-if="status.enabled" class="account-panel__hint">{{ t("github.description") }}</p>
      <p v-if="status.binding && !status.enabled" class="account-panel__hint">
        {{ t("github.disabled") }}
      </p>
    </template>
    <UiNotice
      v-if="notice"
      :variant="notice === 'github.removed' ? 'success' : 'warning'"
      role="status"
    >
      {{ t(notice) }}
    </UiNotice>
    <div v-if="!status && !loading" class="account-actions">
      <UiButton variant="secondary" size="sm" @click="refresh">{{
        t("accountCenter.retry")
      }}</UiButton>
    </div>
    <UiDialog
      :open="!!status && !!confirmation"
      :title="t(unlink ? 'github.remove' : 'github.confirm')"
      :description="t(unlink ? 'github.removeHint' : 'github.confirmHint', { name: identity.user })"
      role="alertdialog"
      @update:open="!$event && confirmation && dismiss()"
    >
      <template #footer>
        <UiButton variant="secondary" @click="dismiss">{{ t("interaction.cancel") }}</UiButton>
        <UiButton
          :variant="unlink ? 'danger' : 'primary'"
          data-testid="github-confirm"
          :disabled="!confirmation || blocked"
          @click="submit()"
          >{{
            t(unlink ? "github.confirmRemove" : "github.confirm")
          }}</UiButton
        >
      </template>
    </UiDialog>
    <GitHubStepUpDialog
      v-if="stepUp && status"
      :step="stepUp"
      :available="status.verification"
      :name="identity.user"
      :disabled="blocked"
      @cancel="dismiss"
    />
  </UiCard>
</template>
