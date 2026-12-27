<script setup lang="ts">
import { UiSkeleton } from "@neoverse-ui/vue";
import { computed } from "vue";
import { directoryStatuses, type MemberPage } from "~/features/admin/member-records";

const props = defineProps<{ statuses?: MemberPage["statuses"]; chart?: boolean }>();
const { t } = useSiteLocale();
// Only active and suspended accounts are members; the chart includes all accounts.
// 目录只计有效和已暂停成员，图表统计全部门户账户。
const summary = computed(() => {
  const counts = props.statuses;
  if (!counts) return;
  if (!props.chart) return { total: counts.active + counts.suspended };
  // Use account counts as SVG path units, without rounding small categories to zero.
  // 环长使用账户数，避免小分类的占比舍入为零。
  let total = 0;
  const segments = directoryStatuses.map((status) => {
    const offset = total;
    total += counts[status];
    return { status, offset, value: counts[status] };
  });
  return { total, segments };
});
</script>

<template>
  <dl
    class="membership-stats"
    :class="chart ? 'membership-chart' : 'membership-strip'"
    :aria-label="t(chart ? 'adminOverview.statuses' : 'adminMembers.stats')"
  >
    <div class="membership-total">
      <dt>{{ t(chart ? "adminOverview.accounts" : "adminMembers.total") }}</dt>
      <dd :aria-hidden="!summary || undefined">
        <template v-if="summary">{{ summary.total }}</template>
        <UiSkeleton v-else class="membership-count" width="3ch" :lines="1" />
        <svg v-if="chart" aria-hidden="true" viewBox="0 0 100 100" fill="none" stroke-width="10">
          <circle
            v-if="!summary?.total"
            cx="50"
            cy="50"
            r="45"
            stroke="var(--neoverse-progress-track-background)"
          />
          <g v-else transform="rotate(-90 50 50)">
            <circle
              v-for="segment in summary.segments"
              :key="segment.status"
              :data-status="segment.status"
              cx="50"
              cy="50"
              r="45"
              :pathLength="summary.total"
              :stroke-dasharray="`${segment.value} ${summary.total}`"
              :stroke-dashoffset="-segment.offset"
              stroke="var(--segment-color)"
            />
          </g>
        </svg>
      </dd>
    </div>
    <div v-for="key in directoryStatuses" :key="key" :data-status="key">
      <dt>
        {{ t(chart && key === "none" ? "adminOverview.none" : `adminMembers.status.${key}`) }}
      </dt>
      <dd v-if="statuses">{{ statuses[key] }}</dd>
      <dd v-else aria-hidden="true"><UiSkeleton width="3ch" :lines="1" /></dd>
    </div>
  </dl>
</template>

<style scoped>
.membership-stats {
  display: grid;
  gap: var(--neoverse-layout-grid-gap);
  margin: 0;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
dt {
  color: var(--neoverse-color-text-secondary);
}
dd {
  margin: 0;
  font-size: var(--neoverse-font-size-2xl);
  font-weight: var(--neoverse-typography-title-lg-weight);
  line-height: var(--neoverse-typography-title-lg-line-height);
}
.membership-strip {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.membership-strip > div {
  display: grid;
  align-content: space-between;
  gap: var(--neoverse-space-2);
}
.membership-strip dd {
  display: flex;
  align-items: center;
  min-block-size: 1lh;
}
.membership-strip .membership-total dd {
  color: var(--neoverse-prose-link-foreground);
}
@container admin (width >= 56rem) {
  .membership-strip {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
}
@container admin (width < 24rem) {
  .membership-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.membership-chart {
  container: distribution / inline-size;
  grid-auto-columns: minmax(0, 1fr);
  align-items: center;
  row-gap: var(--neoverse-space-3);
}
.membership-chart .membership-total {
  position: relative;
  display: flex;
  flex-direction: column-reverse;
  justify-content: center;
  justify-self: center;
  inline-size: min(100%, calc(2 * var(--neoverse-space-24)));
  padding-inline: var(--neoverse-space-7);
  aspect-ratio: 1;
  text-align: center;
}
.membership-chart .membership-total dd {
  font-size: var(--neoverse-typography-display-md-size);
  line-height: var(--neoverse-typography-display-md-line-height);
}
.membership-chart .membership-count {
  justify-content: center;
}
.membership-chart svg {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.membership-chart > [data-status],
.membership-chart [data-status] dt {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--neoverse-space-2);
}
.membership-chart [data-status] dt::before {
  content: "";
  flex: none;
  inline-size: var(--neoverse-space-2);
  aspect-ratio: 1;
  border-radius: var(--neoverse-radius-pill);
  background: var(--segment-color);
}
.membership-chart:has(.membership-count) [data-status] dt::before {
  background: var(--neoverse-skeleton-fill);
}
.membership-chart [data-status] dd {
  font-size: var(--neoverse-typography-title-md-size);
}
[data-status="active"] {
  --segment-color: var(--neoverse-color-accent-secondary);
}
[data-status="suspended"] {
  --segment-color: var(--neoverse-progress-fill-warning);
}
[data-status="pending"] {
  --segment-color: var(--neoverse-color-accent-primary);
}
[data-status="left"] {
  --segment-color: var(--neoverse-color-accent-tertiary);
}
[data-status="none"] {
  --segment-color: var(--neoverse-color-text-muted);
}
@container distribution (width >= 24rem) {
  .membership-total {
    grid-row: span v-bind("directoryStatuses.length");
  }
  [data-status] {
    grid-column: 2;
  }
}
</style>
