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
import OAuthStepUpDialog from "~/components/account/OAuthStepUpDialog.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { useOAuth } from "~/features/account/use-oauth";
import type { AuthIdentity } from "~/features/auth/session/client";

const props = defineProps<{ identity: AuthIdentity; disabled: boolean }>();
const emit = defineEmits<{ busy: [value: boolean]; readOnly: [] }>();
const { t, locale } = useSiteLocale();
const {
  status,
  active,
  confirmation,
  stepUp,
  notice,
  loading,
  pending,
  busy,
  forProvider,
  select,
  submit,
  refresh,
  dismiss,
} = useOAuth(props.identity.user_id, () => emit("readOnly"));
const providers = ["github", "qq"] as const;
const panels = computed(() =>
  providers.flatMap((id) => {
    const entry = forProvider(id);
    if (
      !entry ||
      !(entry.enabled || entry.binding || (id === "github" && active.value === id && notice.value))
    )
      return [];
    return [{ id, provider: t(`accountCenter.oauth_${id}`), ...entry }];
  }),
);
const blocked = computed(() => props.disabled || loading.value || !!pending.value);
const unlink = computed(() => confirmation.value?.purpose === "unbind");
const details = computed(() => ({
  provider: t(`accountCenter.oauth_${active.value}`),
  name: props.identity.user,
}));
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
  ([running, reading]) => {
    if (running || reading || !restoreFocus) return;
    restoreFocus = false;
    const trigger = document.getElementById(`${active.value}-action`);
    const title = document.getElementById(`account-${active.value}-title`);
    (trigger ?? title ?? document.getElementById("oauth-result"))?.focus();
  },
  { flush: "post" },
);
</script>

<template>
  <UiSkeleton v-if="!status && loading" />
  <UiCard
    v-for="{ id, provider, enabled, binding } in panels"
    :key="id"
    as="section"
    surface="auto"
    class="account-panel"
    :data-testid="`account-${id}`"
    :aria-labelledby="`account-${id}-title`"
    :aria-busy="(active === id && !!pending) || loading"
  >
    <UiStack direction="row" align="center" justify="between" wrap="wrap" :gap="3">
      <div class="account-actions">
        <h2 :id="`account-${id}-title`" class="ui-section-title" tabindex="-1">
          <img
            v-if="id === 'qq'"
            src="/brand/qq-login.png"
            width="16"
            height="16"
            alt=""
            aria-hidden="true"
          >
          <SiteIcon v-else name="security" aria-hidden="true" />
          {{ t("oauth.title", { provider }) }}
        </h2>
        <UiStatusIndicator v-if="binding" status="success" size="sm">
          {{ t("oauth.connected") }}
        </UiStatusIndicator>
      </div>
      <UiButton
        v-if="binding || enabled"
        :id="`${id}-action`"
        :data-testid="`${id}-${binding ? 'unbind' : 'start'}`"
        :variant="binding ? 'secondary' : 'primary'"
        :disabled="blocked || busy"
        :loading="active === id && !!pending"
        @click="select(id)"
      >
        {{ t(binding ? "oauth.remove" : "oauth.connect", { provider }) }}
      </UiButton>
    </UiStack>
    <UiDetailList v-if="binding">
      <div>
        <dt>{{ t("oauth.created") }}</dt>
        <dd>
          <time :datetime="binding.created_at">{{
            dates.format(new Date(binding.created_at))
          }}</time>
        </dd>
      </div>
      <div>
        <dt>{{ t("passkey.lastUsed") }}</dt>
        <dd>
          <time v-if="binding.last_used_at" :datetime="binding.last_used_at">
            {{ dates.format(new Date(binding.last_used_at)) }}
          </time>
          <template v-else>{{ t("passkey.never") }}</template>
        </dd>
      </div>
    </UiDetailList>
    <p v-else-if="enabled" class="account-panel__hint">{{ t(`${id}.description`) }}</p>
    <p v-if="binding && !enabled" class="account-panel__hint">
      {{ t("oauth.disabled", { provider }) }}
    </p>
    <UiNotice
      v-if="notice && active === id"
      :variant="notice === 'oauth.removed' ? 'success' : 'warning'"
      role="status"
    >
      {{ t(notice, details) }}
    </UiNotice>
  </UiCard>
  <UiNotice
    v-if="notice && !panels.some((panel) => panel.id === active)"
    id="oauth-result"
    tabindex="-1"
    :variant="notice === 'oauth.removed' ? 'success' : 'warning'"
    role="status"
  >
    {{ t(notice, details) }}
    <template v-if="!status && !loading" #action>
      <UiButton variant="secondary" size="sm" @click="refresh">{{
        t("accountCenter.retry")
      }}</UiButton>
    </template>
  </UiNotice>
  <UiDialog
    :open="!!status && !!confirmation"
    :title="t(unlink ? 'oauth.remove' : 'oauth.confirm', details)"
    :description="t(unlink ? 'oauth.removeHint' : 'oauth.confirmHint', details)"
    role="alertdialog"
    @update:open="!$event && confirmation && dismiss()"
  >
    <template #footer>
      <UiButton variant="secondary" @click="dismiss">{{ t("interaction.cancel") }}</UiButton>
      <UiButton
        :variant="unlink ? 'danger' : 'primary'"
        :data-testid="`${active}-confirm`"
        :disabled="!confirmation || blocked"
        @click="submit"
      >
        {{ t(unlink ? "oauth.confirmRemove" : "oauth.confirm") }}
      </UiButton>
    </template>
  </UiDialog>
  <OAuthStepUpDialog
    v-if="stepUp && status"
    :step="stepUp"
    :available="status.verification"
    :name="identity.user"
    :disabled="blocked"
    @cancel="dismiss"
  />
</template>
