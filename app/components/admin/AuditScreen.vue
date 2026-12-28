<script setup lang="ts">
import { UiCard, UiNotice } from "@neoverse-ui/vue";
import { computed, shallowRef, watch } from "vue";
import { NuxtLink } from "#components";
import AuditDetail from "~/components/admin/AuditDetail.vue";
import AuditEvents from "~/components/admin/AuditEvents.vue";
import AuditFilters from "~/components/admin/AuditFilters.vue";
import AuditResults from "~/components/admin/AuditResults.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { useSiteLocale } from "~/composables/useSiteLocale";
import {
  type AuditPage,
  auditDomains,
  blankFilters,
  type AuditFilters as Filters,
} from "~/features/admin/audit";
import { useAuditPage } from "~/features/admin/audit-page";
import { useAdmin } from "~/features/admin/context";
import { isUUID } from "~/utils/uuid";

const admin = useAdmin();
const { t } = useSiteLocale();
const route = useRoute();
const router = useRouter();
const detail = computed(() => route.query.id !== undefined);
const domains = computed(() => auditDomains.filter((d) => admin.can(`audit.${d}.read`)));
const invitation = computed(() => route.query.invitation_id);
const unavailable = computed(
  () =>
    invitation.value !== undefined &&
    (!domains.value.includes("membership") || !isUUID(invitation.value)),
);
function first() {
  const filters = { ...blankFilters };
  if (!unavailable.value && isUUID(invitation.value)) filters.invitation_id = invitation.value;
  return {
    filters,
    query: filters.invitation_id ? `invitation_id=${filters.invitation_id}` : "",
  };
}
const initial = first();
const applied = shallowRef(initial.filters);
function reset() {
  const { filters, query } = first();
  applied.value = filters;
  search(query);
}
watch([admin.actor, () => domains.value.join(",")], reset, { flush: "sync" });
watch(
  invitation,
  (id) => {
    if (id !== undefined) reset();
  },
  { flush: "sync" },
);
const {
  data,
  state,
  errorStatus,
  refresh,
  page,
  next,
  previous,
  apply: search,
} = useAuditPage<AuditPage>(() => {
  if (detail.value || unavailable.value || !domains.value.length) return;
  return "/api/v1/admin/audit";
}, initial.query);
const events = computed(
  () => data.value?.events.filter((e) => domains.value.includes(e.domain)) ?? [],
);
function apply(filters: Filters, query: string) {
  applied.value = filters;
  search(query);
  if (invitation.value !== undefined) void router.replace("/admin/audit");
}
function group(id: string) {
  apply(
    { ...blankFilters, correlation_id: id },
    new URLSearchParams({ correlation_id: id }).toString(),
  );
  void router.push("/admin/audit");
}
</script>

<template>
  <UiCard v-if="unavailable" surface="auto" class="admin-panel admin-stack">
    <UiNotice variant="warning" role="status">{{ t("adminAudit.detailError") }}</UiNotice>
    <NuxtLink class="admin-back ui-hover-link" to="/admin/audit" :prefetch="false">
      <SiteIcon name="chevron" aria-hidden="true" />
      {{ t("adminAudit.back") }}
    </NuxtLink>
  </UiCard>
  <AuditDetail
    v-else-if="detail"
    :id="typeof route.query.id === 'string' ? route.query.id : ''"
    :domains="domains"
    @group="group"
  />
  <div v-else-if="domains.length" class="admin-stack">
    <AuditFilters :domains="domains" :applied="applied" @apply="apply" />
    <AuditResults
      :state="state"
      :error-status="errorStatus"
      :page="page"
      :has-next="!!data?.next_cursor"
      @previous="previous"
      @next="next"
      @refresh="refresh"
    >
      <AuditEvents :events="events" :label="t('adminAudit.results')" />
    </AuditResults>
  </div>
</template>
