<script setup lang="ts">
import {
  UiAction,
  UiAvatar,
  UiButton,
  UiCard,
  UiEmptyState,
  UiGrid,
  UiNotice,
  UiStatCard,
} from "@neoverse-ui/vue";
import { computed } from "vue";
import { NuxtLink } from "#components";
import AccountReveal from "~/components/account/AccountReveal.vue";
import AuditEvents from "~/components/admin/AuditEvents.vue";
import OverviewCharts from "~/components/admin/OverviewCharts.vue";
import RoleCatalog from "~/components/admin/RoleCatalog.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { useSiteLocale } from "~/composables/useSiteLocale";
import { useAdmin } from "~/features/admin/context";
import { adminIdentity } from "~/features/admin/identity";
import { useAdminQuery } from "~/features/admin/query";
import { isUUID } from "~/utils/uuid";
import type { components } from "../../../backend/api/openapi.generated";
import OverviewSkeleton from "./OverviewSkeleton.vue";

const { t } = useSiteLocale();
const { can } = useAdmin();
const { data, state, refresh } = useAdminQuery<components["schemas"]["AdminOverview"]>(() =>
  can("membership.read") || can("rbac.assignment.read") ? "/api/v1/admin/overview" : undefined,
);
const membership = computed(() => (can("membership.read") ? data.value?.membership : undefined));
const rbac = computed(() => (can("rbac.assignment.read") ? data.value?.rbac : undefined));
const assignmentIcons = { total: "roles", effective: "security", revoked: "close" } as const;
</script>

<template>
  <AccountReveal
    class="admin-stack admin-overview"
    :loading="state === 'loading'"
    :label="t('adminAudit.loading')"
  >
    <template #skeleton><OverviewSkeleton /></template>
    <section v-if="membership" aria-labelledby="membership-overview" class="admin-stack">
      <header class="admin-heading">
        <h2 id="membership-overview">{{ t("adminOverview.membership") }}</h2>
        <UiAction :as="NuxtLink" to="/admin/members" :prefetch="false" variant="secondary">
          {{ t("adminOverview.allMembers") }}
          <template #trailing><SiteIcon name="arrow" aria-hidden="true" /></template>
        </UiAction>
      </header>
      <OverviewCharts :membership="membership" />
      <UiGrid
        responsive-to="container"
        :columns="can('invitation.read') ? { base: 1, md: 2 } : 1"
        :gap="4"
      >
        <UiCard as="section" surface="auto" class="admin-panel admin-stack">
          <h3 class="admin-title">
            <SiteIcon name="clock" aria-hidden="true" />{{ t("adminOverview.pending") }}
          </h3>
          <UiGrid
            v-if="membership.pending.length"
            as="ul"
            class="overview-pending"
            :gap="3"
            :columns="{ base: 1, lg: 2 }"
            responsive-to="container"
          >
            <li v-for="member in membership.pending" :key="member.user_id" class="admin-identity">
              <UiAvatar :name="member.login_name" shape="circle" size="sm" aria-hidden="true" />
              <NuxtLink
                v-if="isUUID(member.user_id)"
                :to="`/admin/members/${member.user_id}`"
                :prefetch="false"
                >{{
                  adminIdentity(member)
                }}</NuxtLink
              >
              <span v-else>{{ adminIdentity(member) }}</span>
            </li>
          </UiGrid>
          <UiEmptyState v-else variant="compact" :title="t('adminOverview.noPending')">
            <template #icon><SiteIcon name="check" /></template>
          </UiEmptyState>
        </UiCard>
        <UiCard v-if="can('invitation.read')" surface="auto" class="admin-panel admin-heading">
          <div v-if="membership.active_invitations != null">
            <h3 class="admin-title">
              <SiteIcon name="invitations" aria-hidden="true" />{{
                t("adminOverview.activeInvitations")
              }}
            </h3>
            <strong class="overview-count">{{ membership.active_invitations }}</strong>
          </div>
          <UiAction :as="NuxtLink" to="/admin/invitations" :prefetch="false" variant="secondary">
            {{ t("admin.invitations") }}
            <template #trailing><SiteIcon name="arrow" aria-hidden="true" /></template>
          </UiAction>
        </UiCard>
      </UiGrid>
    </section>
    <section v-if="rbac" aria-labelledby="rbac-overview" class="admin-stack">
      <header class="admin-heading">
        <h2 id="rbac-overview">{{ t("adminOverview.rbac") }}</h2>
        <UiAction :as="NuxtLink" to="/admin/roles" :prefetch="false" variant="secondary">
          {{ t("adminOverview.allRoles") }}
          <template #trailing><SiteIcon name="arrow" aria-hidden="true" /></template>
        </UiAction>
      </header>
      <div class="ui-stat-grid">
        <UiStatCard
          v-for="(icon, key) in assignmentIcons"
          :key="key"
          :data-metric="key"
          :label="t(`adminOverview.${key}`)"
          :value="rbac[key]"
        >
          <template #label>
            <span class="admin-title">
              <SiteIcon :name="icon" aria-hidden="true" />
              {{ t(`adminOverview.${key}`) }}
            </span>
          </template>
        </UiStatCard>
      </div>
      <RoleCatalog v-if="can('rbac.catalog.read')" />
    </section>
    <UiCard
      v-if="membership && can('audit.membership.read')"
      as="section"
      surface="auto"
      class="admin-panel admin-stack"
    >
      <h2 class="admin-title">
        <SiteIcon name="audit" aria-hidden="true" />{{ t("adminOverview.membershipRecent") }}
      </h2>
      <AuditEvents
        :events="membership.recent.filter((event) => event.domain === 'membership')"
        :label="t('adminOverview.membershipRecent')"
      />
    </UiCard>
    <UiCard
      v-if="rbac && can('audit.rbac.read')"
      as="section"
      surface="auto"
      class="admin-panel admin-stack"
    >
      <h2 class="admin-title">
        <SiteIcon name="security" aria-hidden="true" />{{ t("adminOverview.rbacRecent") }}
      </h2>
      <AuditEvents
        :events="rbac.recent.filter((event) => event.domain === 'rbac')"
        :label="t('adminOverview.rbacRecent')"
      />
    </UiCard>
    <UiNotice v-if="state === 'denied' || state === 'error'" variant="warning" role="status">{{
      t(state === "denied" ? "admin.denied" : "adminOverview.error")
    }}</UiNotice>
    <div v-if="state === 'error'" class="admin-actions">
      <UiButton variant="secondary" @click="refresh()">{{ t("accountCenter.retry") }}</UiButton>
    </div>
  </AccountReveal>
</template>

<style scoped>
.admin-overview {
  gap: var(--neoverse-space-6);
}
[data-metric="effective"] svg {
  color: var(--neoverse-badge-success-foreground);
  background: var(--neoverse-badge-success-background);
}
[data-metric="revoked"] svg {
  color: var(--neoverse-badge-foreground);
  background: var(--neoverse-badge-background);
}
.overview-pending {
  margin: 0;
  padding: 0;
  list-style: none;
}
.overview-count {
  display: block;
  margin-block-start: var(--neoverse-space-2);
  font-size: var(--neoverse-typography-display-md-size);
  font-weight: var(--neoverse-typography-display-md-weight);
  line-height: var(--neoverse-typography-display-md-line-height);
  font-variant-numeric: tabular-nums;
}
</style>
