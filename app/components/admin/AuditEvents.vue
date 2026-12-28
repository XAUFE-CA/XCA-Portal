<script setup lang="ts">
import { UiEmptyState, UiTable } from "@neoverse-ui/vue";
import { NuxtLink } from "#components";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { type AuditEvent, auditDetailLink } from "~/features/admin/audit";
import { useAuditDisplay } from "~/features/admin/audit-display";
import { isUUID } from "~/utils/uuid";

const props = defineProps<{ events: readonly AuditEvent[]; label: string }>();
const { t, time, operation, source, unknown } = useAuditDisplay();
const targetIcons = {
  account: "profile",
  membership: "members",
  department_assignment: "organization",
  role_assignment: "roles",
  invitation: "invitations",
} as const;
</script>

<template>
  <UiTable
    v-if="props.events.length"
    class="admin-table audit-events"
    stacked
    glass-nesting="inherit"
    :aria-label="label"
  >
    <thead>
      <tr>
        <th scope="col">{{ t("adminAudit.operation") }}</th>
        <th scope="col">{{ t("adminAudit.domain") }}</th>
        <th scope="col">{{ t("adminAudit.targetId") }}</th>
        <th scope="col">{{ t("adminAudit.source") }}</th>
        <th scope="col">{{ t("adminAudit.time") }}</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="event in events" :key="event.id">
        <td :data-label="t('adminAudit.operation')">
          <NuxtLink
            v-if="isUUID(event.id)"
            class="audit-operation ui-hover-link"
            :to="auditDetailLink(event.id)"
            :prefetch="false"
          >
            <SiteIcon :name="targetIcons[event.target_type] ?? 'audit'" aria-hidden="true" />
            {{ operation(event) }}
          </NuxtLink>
          <span v-else>{{ t("adminAudit.unknown") }}</span>
        </td>
        <td :data-label="t('adminAudit.domain')">{{ t(`adminAudit.domain.${event.domain}`) }}</td>
        <td
          :data-label="
            t(
              event.target_type === 'invitation'
                ? 'adminAudit.invitation_id'
                : 'adminAudit.target_user_id',
            )
          "
        >
          <bdi class="audit-id">{{
            (event.target_type === "invitation" ? event.invitation_id : event.target_user_id) ??
            unknown()
          }}</bdi>
        </td>
        <td :data-label="t('adminAudit.source')">{{ source(event.actor_source) }}</td>
        <td :data-label="t('adminAudit.time')">
          <time :datetime="event.occurred_at">{{ time(event.occurred_at) }}</time>
        </td>
      </tr>
    </tbody>
  </UiTable>
  <UiEmptyState v-else role="status" :title="t('adminAudit.empty')">
    <template #icon><SiteIcon name="audit" aria-hidden="true" /></template>
  </UiEmptyState>
</template>

<style scoped>
.audit-events {
  table-layout: fixed;
}
.audit-events th:first-child {
  width: 24%;
}
.audit-events th:nth-child(3) {
  width: 28%;
}
.audit-events th:nth-child(4) {
  width: 13%;
}
.audit-operation {
  display: inline-flex;
  align-items: flex-start;
  gap: var(--neoverse-space-2);
  max-inline-size: 100%;
  font-weight: var(--neoverse-font-weight-semibold);
}
.audit-operation svg {
  flex: none;
  inline-size: var(--neoverse-icon-size-md);
  block-size: var(--neoverse-icon-size-md);
}
.audit-id {
  font-family: var(--neoverse-font-family-mono);
  font-size: var(--neoverse-font-size-sm);
}
.audit-events time {
  display: inline-block;
  max-inline-size: 100%;
  font-variant-numeric: tabular-nums;
  text-wrap: balance;
  color: var(--neoverse-color-text-secondary);
}
</style>
