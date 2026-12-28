<script setup lang="ts">
import { UiButton, UiCard, UiDetailList, UiNotice } from "@neoverse-ui/vue";
import { computed, onMounted, ref, watch } from "vue";
import { NuxtLink } from "#components";
import AccountReveal from "~/components/account/AccountReveal.vue";
import AdminFactsSkeleton from "~/components/admin/AdminFactsSkeleton.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { type AuditDomain, type AuditEvent, auditDetailLink } from "~/features/admin/audit";
import { useAuditDisplay } from "~/features/admin/audit-display";
import { useAdmin } from "~/features/admin/context";
import { useAdminQuery } from "~/features/admin/query";
import { isUUID } from "~/utils/uuid";

const props = defineProps<{ id: string; domains: readonly AuditDomain[] }>();
const emit = defineEmits<{ group: [id: string] }>();
const { t, time, operation, source, target, status, unknown } = useAuditDisplay();
const { can } = useAdmin();
const title = ref<HTMLHeadingElement>();
const { state, data, refresh } = useAdminQuery<AuditEvent>(() =>
  props.domains.length && isUUID(props.id) ? `/api/v1/admin/audit/${props.id}` : undefined,
);
const event = computed(() => {
  const e = data.value;
  return e && e.id === props.id && props.domains.includes(e.domain) ? e : undefined;
});
const facts = computed(() => {
  const e = event.value;
  if (!e) return [];
  const rows: [string, string][] = [
    [t("adminAudit.domain"), t(`adminAudit.domain.${e.domain}`)],
    [t("adminAudit.target_type"), target(e)],
    [t("adminAudit.source"), source(e.actor_source)],
    [t("adminAudit.actor_id"), e.actor_id ?? unknown()],
    [t("adminAudit.operator"), e.operator ?? unknown()],
  ];
  if (e.target_type === "invitation")
    rows.push([t("adminAudit.invitation_id"), e.invitation_id ?? unknown()]);
  if (e.target_user_id) rows.push([t("adminAudit.target_user_id"), e.target_user_id]);
  if (e.target_type === "department_assignment")
    rows.push(
      [t("adminAudit.department_assignment_id"), e.department_assignment_id ?? unknown()],
      [t("adminAudit.departmentSlug"), e.department_slug ?? unknown()],
    );
  if (e.target_type === "role_assignment")
    rows.push(
      [t("adminAudit.role_assignment_id"), e.role_assignment_id ?? unknown()],
      [t("adminAudit.roleId"), e.role_id ?? unknown()],
    );
  return rows;
});
onMounted(() => title.value?.focus());
watch(
  () => props.id,
  () => title.value?.focus(),
  { flush: "post" },
);
</script>

<template>
  <UiCard
    as="section"
    surface="auto"
    class="admin-panel admin-stack audit-detail"
    aria-labelledby="audit-detail-title"
  >
    <header class="admin-heading">
      <h2 id="audit-detail-title" ref="title" class="ui-section-title" tabindex="-1">
        <SiteIcon name="audit" aria-hidden="true" />
        {{ t("adminAudit.detail") }}
      </h2>
      <NuxtLink class="admin-back ui-hover-link" to="/admin/audit" :prefetch="false">
        <SiteIcon name="chevron" aria-hidden="true" />
        {{ t("adminAudit.back") }}
      </NuxtLink>
    </header>
    <AccountReveal :loading="state === 'loading'" :label="t('adminAudit.loading')">
      <template #skeleton><AdminFactsSkeleton variant="audit" /></template>
      <template v-if="event">
        <UiDetailList variant="grid" inset class="audit-change">
          <div>
            <dt>{{ t("adminAudit.operation") }}</dt>
            <dd class="audit-operation">{{ operation(event) }}</dd>
          </div>
          <div>
            <dt>{{ t("adminAudit.time") }}</dt>
            <dd>
              <time :datetime="event.occurred_at">{{ time(event.occurred_at) }}</time>
            </dd>
          </div>
          <div class="audit-before">
            <dt>{{ t("adminAudit.before") }}</dt>
            <dd>
              {{ status(event.before_state, event.target_type) }}
              <SiteIcon name="arrow" aria-hidden="true" />
            </dd>
          </div>
          <div>
            <dt>{{ t("adminAudit.after") }}</dt>
            <dd class="audit-after">{{ status(event.after_state, event.target_type) }}</dd>
          </div>
          <div class="audit-reason">
            <dt>{{ t("adminAudit.reason") }}</dt>
            <dd>{{ event.reason ?? unknown() }}</dd>
          </div>
        </UiDetailList>
        <UiDetailList variant="grid" inset>
          <div v-for="[ label, value ] in facts" :key="label">
            <dt>{{ label }}</dt>
            <dd>{{ value }}</dd>
          </div>
        </UiDetailList>
        <UiDetailList variant="grid" inset class="audit-references">
          <div>
            <dt>{{ t("adminAudit.event_id") }}</dt>
            <dd>{{ event.id }}</dd>
          </div>
          <div>
            <dt>{{ t("adminAudit.correlation_id") }}</dt>
            <dd>{{ event.correlation_id ?? unknown() }}</dd>
          </div>
          <div>
            <dt>{{ t("adminAudit.upstream") }}</dt>
            <dd>
              <NuxtLink
                v-if="isUUID(event.upstream_event_id)"
                class="ui-hover-underline"
                :to="auditDetailLink(event.upstream_event_id)"
                :prefetch="false"
                >{{
                  event.upstream_event_id
                }}</NuxtLink
              >
              <template v-else>{{ t("adminAudit.noUpstream") }}</template>
            </dd>
          </div>
        </UiDetailList>
        <div v-if="isUUID(event.correlation_id)" class="admin-actions">
          <template v-if="event.target_type === 'invitation' && isUUID(event.invitation_id)">
            <NuxtLink
              class="ui-hover-link"
              :to="{ path: '/admin/audit', query: { invitation_id: event.invitation_id } }"
              :prefetch="false"
              >{{
                t("adminAudit.history")
              }}</NuxtLink
            >
            <NuxtLink
              v-if="can('invitation.read')"
              class="ui-hover-link"
              :to="{ path: '/admin/invitations', query: { id: event.invitation_id } }"
              :prefetch="false"
              >{{
                t("adminAudit.viewInvitation")
              }}</NuxtLink
            >
          </template>
          <UiButton variant="secondary" @click="emit('group', event.correlation_id)">
            <span class="audit-group">{{ t("adminAudit.group") }}</span>
          </UiButton>
        </div>
      </template>
      <template v-else>
        <UiNotice variant="warning" role="status">{{
          t(state === "denied" ? "admin.denied" : "adminAudit.detailError")
        }}</UiNotice>
        <div v-if="state === 'error'" class="admin-actions">
          <UiButton variant="secondary" @click="refresh()">{{ t("accountCenter.retry") }}</UiButton>
        </div>
      </template>
    </AccountReveal>
  </UiCard>
</template>

<style scoped>
.audit-detail dd {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.audit-operation,
.audit-after {
  font-weight: var(--neoverse-font-weight-semibold);
}
.audit-change time {
  font-variant-numeric: tabular-nums;
}
.audit-before {
  position: relative;
}
.audit-before svg {
  position: absolute;
  inset-inline-start: calc(100% + var(--neoverse-space-4));
  inset-block-start: 50%;
  transform: translate(-50%, -50%);
  inline-size: var(--neoverse-icon-size-md);
  block-size: var(--neoverse-icon-size-md);
}
.audit-reason {
  grid-column: 1 / -1;
}
.audit-references dd {
  font-family: var(--neoverse-font-family-mono);
  font-size: var(--neoverse-font-size-sm);
}
.audit-group {
  white-space: normal;
  overflow-wrap: anywhere;
}
</style>
