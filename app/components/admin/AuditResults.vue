<script setup lang="ts">
import { UiButton, UiCard, UiNotice, UiPagination } from "@neoverse-ui/vue";
import { computed } from "vue";
import AccountReveal from "~/components/account/AccountReveal.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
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
  <UiCard
    as="section"
    surface="auto"
    class="admin-panel admin-stack"
    aria-labelledby="audit-results-title"
  >
    <h2 id="audit-results-title" class="ui-section-title">
      <SiteIcon name="audit" aria-hidden="true" />
      {{ t("adminAudit.results") }}
    </h2>
    <AccountReveal
      v-if="state !== 'idle'"
      :loading="state === 'loading'"
      :label="t('adminAudit.loading')"
      variant="table"
      :columns="5"
    >
      <slot v-if="state === 'ready'" />
      <UiNotice v-else-if="state === 'denied' || state === 'error'" variant="warning" role="status">
        {{ message }}
      </UiNotice>
    </AccountReveal>
    <div v-if="state !== 'denied'" class="admin-actions admin-pagination">
      <UiPagination
        :page="page"
        :has-previous="page > 1"
        :has-next="hasNext"
        v-bind="{ ariaLabel: t('adminAudit.results') }"
        :previous-label="t('adminAudit.previous')"
        :next-label="t('adminAudit.next')"
        :format-page-label="(page) => t('adminAudit.page', { page })"
        @update:page="$event > page ? emit('next') : emit('previous')"
      />
      <UiButton v-if="state === 'error'" variant="secondary" @click="emit('refresh')">{{
        t("accountCenter.retry")
      }}</UiButton>
    </div>
  </UiCard>
</template>
