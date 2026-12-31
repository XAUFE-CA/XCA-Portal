<script setup lang="ts">
import {
  UiBadge,
  UiCard,
  UiDetailList,
  UiDivider,
  UiGrid,
  UiSkeleton,
  UiStack,
  UiStatCard,
  UiTable,
  UiTag,
} from "@neoverse-ui/vue";
import AccountSkeletonHeading from "./AccountSkeletonHeading.vue";

export type SkeletonLayout =
  "line" | "details" | "permissions" | "passport" | "applications" | "table" | "credential";
withDefaults(
  defineProps<{
    variant?: SkeletonLayout;
    columns?: number;
    action?: boolean;
    access?: boolean;
    membership?: boolean;
    grid?: boolean;
  }>(),
  { columns: 4 },
);
</script>

<template>
  <UiSkeleton v-if="variant === 'line'" class="placeholder-line" :lines="1" />
  <UiDetailList v-else-if="variant === 'details'" :variant="grid ? 'grid' : 'rows'">
    <div v-for="row in access ? 2 : 3" :key="row">
      <dt><UiSkeleton :width="access ? '13ch' : '8ch'" :lines="1" /></dt>
      <dd>
        <AccountSkeletonBlocks v-if="access && row === 2" variant="permissions" />
        <UiBadge v-else-if="membership && row === 1"><UiSkeleton width="7ch" :lines="1" /></UiBadge>
        <ul v-else-if="membership && row === 3" class="account-tags">
          <li v-for="tag in 2" :key="tag">
            <UiTag size="sm"><UiSkeleton width="5ch" :lines="1" /></UiTag>
          </li>
        </ul>
        <UiSkeleton v-else :width="row === 2 ? '9ch' : '13ch'" :lines="1" />
      </dd>
    </div>
  </UiDetailList>
  <UiStack
    v-else-if="variant === 'permissions'"
    direction="row"
    align="center"
    wrap="wrap"
    :gap="2"
    class="permission-placeholder"
  >
    <UiBadge size="sm"><UiSkeleton width="9ch" :lines="1" /></UiBadge>
    <UiSkeleton width="11ch" />
    <UiSkeleton width="11ch" />
  </UiStack>
  <template v-else-if="variant === 'passport'">
    <UiGrid responsive-to="container" :columns="{ base: 2, md: 4 }" :gap="3">
      <UiStatCard v-for="item in 4" :key="item" label="" value="">
        <template #label><UiSkeleton width="70%" :lines="1" /></template>
        <template #value><UiSkeleton width="40%" :lines="1" /></template>
      </UiStatCard>
    </UiGrid>
    <UiGrid min-column-width="28rem" :gap="4">
      <UiCard v-for="item in 2" :key="item" surface="auto" class="account-panel">
        <div class="account-passport__row">
          <UiStack :gap="2">
            <UiSkeleton width="12ch" :lines="1" />
            <AccountSkeletonHeading />
            <UiSkeleton width="min(30ch, 100%)" :lines="1" />
          </UiStack>
          <UiSkeleton
            class="skeleton-button"
            variant="rect"
            width="9ch"
            height="var(--neoverse-button-height-md)"
          />
        </div>
      </UiCard>
    </UiGrid>
  </template>
  <UiGrid v-else-if="variant === 'applications'" min-column-width="25rem" :gap="4">
    <UiCard v-for="item in 2" :key="item" class="account-panel" surface="auto">
      <UiStack direction="row" justify="between" align="center" wrap="wrap" :gap="3">
        <AccountSkeletonHeading />
        <UiSkeleton
          class="skeleton-button"
          variant="rect"
          width="8ch"
          height="var(--neoverse-button-height-sm)"
        />
      </UiStack>
      <UiDivider decorative />
      <AccountSkeletonBlocks variant="details" grid />
      <UiDivider decorative />
      <UiSkeleton width="32%" :lines="1" />
      <UiSkeleton width="75%" :lines="2" />
    </UiCard>
  </UiGrid>
  <UiStack v-else-if="variant === 'credential'" direction="row" wrap="wrap" align="center" :gap="3">
    <UiStack class="auth-panel__credential" :gap="2">
      <UiSkeleton width="64%" :lines="1" />
      <UiSkeleton width="85%" :lines="1" />
    </UiStack>
    <UiSkeleton
      class="skeleton-button"
      variant="rect"
      width="9ch"
      height="var(--neoverse-button-height-sm)"
    />
  </UiStack>
  <UiTable
    v-else
    class="admin-table placeholder-table"
    stacked
    glass-nesting="inherit"
    :hoverable="false"
  >
    <thead>
      <tr>
        <th v-for="column in columns" :key="column" scope="col">
          <UiSkeleton width="56%" :lines="1" effect="none" />
        </th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="row in 4" :key="row">
        <td
          v-for="column in columns"
          :key="column"
          :data-label="action && column === columns ? undefined : ''"
        >
          <UiSkeleton
            v-if="action && column === columns"
            class="skeleton-button"
            variant="rect"
            width="min(100%, 8ch)"
            height="var(--neoverse-button-height-sm)"
          />
          <UiSkeleton v-else :width="(row + column) % 2 ? '72%' : '56%'" :lines="1" />
        </td>
      </tr>
    </tbody>
  </UiTable>
</template>

<style scoped>
.placeholder-line {
  inline-size: 16ch;
  max-inline-size: 100%;
}
.permission-placeholder {
  min-block-size: var(--neoverse-button-height-sm);
}
@media (max-width: 38rem) {
  .permission-placeholder {
    min-block-size: var(--neoverse-space-11);
  }
}
.placeholder-table {
  table-layout: fixed;
}
/* The real table generates this label only in stacked mode.
   只在表格自身切成堆叠布局时占用标签行。 */
.placeholder-table td[data-label]::before {
  inline-size: 6ch;
  block-size: 1lh;
  background:
    linear-gradient(var(--neoverse-skeleton-fill) 0 0) left center / 100% 0.72em no-repeat;
}
</style>
