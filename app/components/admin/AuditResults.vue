<script setup lang="ts">
import { UiButton, UiCard, UiNotice } from "@neoverse-ui/vue";
import { computed } from "vue";
import AccountReveal from "~/components/account/AccountReveal.vue";
import { useSiteLocale } from "~/composables/useSiteLocale";
import type { ReadState } from "~/features/admin/query";

const props = defineProps<{
  state: ReadState;
  errorStatus?: number;
  page: number;
  hasNext: boolean;
}>();
const emit = defineEmits<{ previous: []; next: []; refresh: [] }>();
const { t } = useSiteLocale();
const message = computed(() => {
  if (props.state === "denied") return t("admin.denied");
  if (props.errorStatus === 400) return t("adminAudit.invalidQuery");
  if (props.errorStatus === 429) return t("auth.rateLimited");
  return t("adminAudit.error");
});
</script>

<template>
  <UiCard as="section" class="admin-panel admin-stack" aria-labelledby="audit-results-title">
    <h2 id="audit-results-title">{{ t("adminAudit.results") }}</h2>
    <AccountReveal
      v-if="state !== 'idle'"
      :loading="state === 'loading'"
      :label="t('adminAudit.loading')"
      variant="table"
    >
      <slot v-if="state === 'ready'" />
      <UiNotice v-else-if="state === 'denied' || state === 'error'" variant="warning" role="status">
        {{ message }}
      </UiNotice>
    </AccountReveal>
    <div v-if="state !== 'denied'" class="admin-actions">
      <UiButton variant="ghost" :disabled="page === 1" @click="emit('previous')">{{
        t("adminAudit.previous")
      }}</UiButton>
      <span role="status">{{ t("adminAudit.page", { page }) }}</span>
      <UiButton variant="ghost" :disabled="!hasNext" @click="emit('next')">{{
        t("adminAudit.next")
      }}</UiButton>
      <UiButton v-if="state === 'error'" variant="secondary" @click="emit('refresh')">{{
        t("accountCenter.retry")
      }}</UiButton>
    </div>
  </UiCard>
</template>
