<script setup lang="ts">
import { UiCard, UiGrid, UiProgress, UiSkeleton } from "@neoverse-ui/vue";
import { computed } from "vue";
import MembershipStats from "~/components/admin/MembershipStats.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { departments } from "~/features/admin/member-records";
import type { components } from "../../../backend/api/openapi.generated";

const props = defineProps<{
  membership?: NonNullable<components["schemas"]["AdminOverview"]["membership"]>;
}>();
const { t } = useSiteLocale();
// Department memberships may overlap; scale each count to the largest department, not a total.
// 同一人可加入多个部门；条形长度相对人数最多的部门，不表示占总人数的比例。
const largest = computed(() =>
  Math.max(1, ...departments.map((key) => props.membership?.departments[key] ?? 0)),
);
</script>

<template>
  <UiGrid class="overview-charts" responsive-to="container" :columns="{ base: 1, md: 2 }" :gap="4">
    <UiCard as="section" surface="auto" class="admin-panel admin-stack">
      <h3 class="admin-title">
        <SiteIcon name="members" aria-hidden="true" />{{ t("adminOverview.statuses") }}
      </h3>
      <MembershipStats :statuses="membership?.statuses" chart />
    </UiCard>
    <UiCard as="section" surface="auto" class="admin-panel admin-stack overview-departments">
      <h3 class="admin-title">
        <SiteIcon name="organization" aria-hidden="true" />{{ t("adminOverview.departments") }}
      </h3>
      <dl class="overview-bars">
        <div v-for="department in departments" :key="department" :data-department="department">
          <dt>{{ t(`adminOverview.department.${department}`) }}</dt>
          <dd>
            <template v-if="membership">
              <UiProgress
                aria-hidden="true"
                size="lg"
                :value="membership.departments[department]"
                :max="largest"
              />
              {{ membership.departments[department] }}
            </template>
            <template v-else>
              <UiSkeleton
                variant="rect"
                height="var(--neoverse-progress-track-size-lg)"
                radius="var(--neoverse-progress-track-radius)"
              />
              <UiSkeleton width="3ch" :lines="1" />
            </template>
          </dd>
        </div>
      </dl>
    </UiCard>
  </UiGrid>
</template>

<style scoped>
[data-department="hardware"] {
  --neoverse-progress-fill-background: var(--neoverse-color-accent-tertiary);
}
[data-department="networks"] {
  --neoverse-progress-fill-background: var(--neoverse-color-accent-secondary);
}
[data-department="events"] {
  --neoverse-progress-fill-background: var(--neoverse-progress-fill-warning);
}
.overview-bars {
  display: grid;
  align-content: space-around;
  block-size: 100%;
  gap: var(--neoverse-space-4);
  grid-template-columns: auto minmax(0, 1fr);
  margin: 0;
  font-variant-numeric: tabular-nums;
}
.overview-departments {
  grid-template-rows: auto 1fr;
}
.overview-bars > div,
.overview-bars dd {
  display: grid;
  align-items: center;
  gap: var(--neoverse-space-3);
  min-inline-size: 0;
  margin: 0;
}
.overview-bars > div {
  grid-column: 1 / -1;
  grid-template-columns: subgrid;
}
.overview-bars dd {
  grid-template-columns: minmax(0, 1fr) minmax(3ch, auto);
  text-align: end;
  font-size: var(--neoverse-font-size-lg);
  font-weight: var(--neoverse-font-weight-semibold);
}
</style>
