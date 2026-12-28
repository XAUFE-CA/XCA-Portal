<script setup lang="ts">
import { UiCard, UiDistribution, UiGrid, UiSkeleton } from "@neoverse-ui/vue";
import { computed } from "vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { departments, directoryStatuses } from "~/features/admin/member-records";
import type { components } from "../../../backend/api/openapi.generated";

const props = defineProps<{
  membership?: NonNullable<components["schemas"]["AdminOverview"]["membership"]>;
}>();
const { t } = useSiteLocale();
function statusLabel(id: (typeof directoryStatuses)[number]) {
  return t(id === "none" ? "adminOverview.none" : `adminMembers.status.${id}`);
}
const statuses = computed(() => {
  const counts = props.membership?.statuses;
  return (
    counts && directoryStatuses.map((id) => ({ id, label: statusLabel(id), value: counts[id] }))
  );
});
// Department memberships overlap, so compare counts rather than summing them.
// 同一人可加入多个部门，条形图比较各部门人数，不求和。
const departmentCounts = computed(() => {
  const counts = props.membership?.departments;
  return (
    counts &&
    departments.map((id) => ({
      id,
      label: t(`adminOverview.department.${id}`),
      value: counts[id],
    }))
  );
});
</script>

<template>
  <UiGrid class="overview-charts" responsive-to="container" :columns="{ base: 1, md: 2 }" :gap="4">
    <UiCard as="section" surface="auto" class="admin-panel admin-stack">
      <h3 class="ui-section-title">
        <SiteIcon name="members" aria-hidden="true" />{{ t("adminOverview.statuses") }}
      </h3>
      <UiDistribution v-if="statuses" :label="t('adminOverview.accounts')" :items="statuses" />
      <div v-else class="pending-statuses" aria-hidden="true">
        <UiSkeleton variant="circle" width="min(100%, var(--neoverse-distribution-ring-size))" />
        <UiGrid :columns="1" :gap="3">
          <div v-for="id in directoryStatuses" :key="id" class="pending-row">
            <span>{{ statusLabel(id) }}</span>
            <UiSkeleton width="3ch" />
          </div>
        </UiGrid>
      </div>
    </UiCard>
    <UiCard as="section" surface="auto" class="admin-panel admin-stack overview-departments">
      <h3 class="ui-section-title">
        <SiteIcon name="organization" aria-hidden="true" />{{ t("adminOverview.departments") }}
      </h3>
      <UiDistribution
        v-if="departmentCounts"
        variant="bars"
        :label="t('adminOverview.departments')"
        :items="departmentCounts"
      />
      <div v-else class="pending-departments" aria-hidden="true">
        <div v-for="id in departments" :key="id" class="pending-row">
          <span>{{ t(`adminOverview.department.${id}`) }}</span>
          <UiSkeleton
            variant="rect"
            height="var(--neoverse-progress-track-size-lg)"
            radius="var(--neoverse-progress-track-radius)"
          />
          <UiSkeleton class="pending-count" width="3ch" />
        </div>
      </div>
    </UiCard>
  </UiGrid>
</template>

<style scoped>
.overview-departments {
  grid-template-rows: auto 1fr;
}
.pending-statuses,
.pending-departments {
  display: grid;
  font-size: var(--neoverse-typography-body-md-size);
  line-height: var(--neoverse-typography-body-md-line-height);
}
.pending-row {
  display: grid;
  align-items: center;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: var(--neoverse-space-3);
  color: var(--neoverse-color-text-secondary);
  overflow-wrap: anywhere;
}
.pending-statuses {
  container: pending-statuses / inline-size;
  grid-auto-columns: minmax(0, 1fr);
  align-items: center;
  gap: var(--neoverse-space-3);
}
.pending-statuses > :first-child {
  justify-self: center;
}
@container pending-statuses (inline-size >= 24rem) {
  .pending-statuses > :last-child {
    grid-column: 2;
    align-self: stretch;
  }
}
.pending-departments {
  container: pending-departments / inline-size;
  align-content: space-around;
  gap: var(--neoverse-space-4);
}
.pending-departments .pending-row {
  grid-template-columns: 35% minmax(0, 1fr) auto;
}
@container pending-departments (inline-size < 18rem) {
  .pending-departments .pending-row {
    grid-template-columns: minmax(0, 1fr) auto;
    row-gap: var(--neoverse-space-1);
  }
  .pending-departments .pending-row > :first-child {
    grid-column: 1 / -1;
  }
  .pending-count {
    font-size: var(--neoverse-typography-title-md-size);
    line-height: var(--neoverse-typography-title-md-line-height);
    min-block-size: 1lh;
  }
}
</style>
