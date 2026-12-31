<script setup lang="ts">
import { UiCard, UiGrid, UiSkeleton, UiStatCard } from "@neoverse-ui/vue";
import AccountSkeletonBlocks from "~/components/account/AccountSkeletonBlocks.vue";
import AccountSkeletonHeading from "~/components/account/AccountSkeletonHeading.vue";
import { useAdmin } from "~/features/admin/context";
import OverviewCharts from "./OverviewCharts.vue";
import RoleCatalogBody from "./RoleCatalogBody.vue";

const { live, can } = useAdmin();
</script>

<template>
  <section v-if="!live || can('membership.read')" class="admin-stack">
    <header class="admin-heading">
      <UiSkeleton variant="title" width="9ch" />
      <UiSkeleton
        class="skeleton-button"
        variant="rect"
        width="14ch"
        height="var(--neoverse-button-height-md)"
      />
    </header>
    <OverviewCharts />
    <UiGrid
      responsive-to="container"
      :columns="!live || can('invitation.read') ? { base: 1, md: 2 } : 1"
      :gap="4"
    >
      <UiCard surface="auto" class="admin-panel admin-stack">
        <AccountSkeletonHeading />
        <UiGrid :gap="3" :columns="{ base: 1, lg: 2 }" responsive-to="container">
          <div v-for="item in 2" :key="item" class="admin-identity">
            <UiSkeleton variant="avatar" width="var(--neoverse-avatar-size-sm)" />
            <UiSkeleton width="64%" :lines="1" />
          </div>
        </UiGrid>
      </UiCard>
      <UiCard
        v-if="!live || can('invitation.read')"
        surface="auto"
        class="admin-panel admin-heading"
      >
        <div class="admin-stack">
          <AccountSkeletonHeading />
          <UiSkeleton
            variant="rect"
            width="4ch"
            height="var(--neoverse-typography-display-md-size)"
          />
        </div>
        <UiSkeleton
          class="skeleton-button"
          variant="rect"
          width="10ch"
          height="var(--neoverse-button-height-md)"
        />
      </UiCard>
    </UiGrid>
  </section>
  <section v-if="can('rbac.assignment.read')" class="admin-stack">
    <header class="admin-heading">
      <UiSkeleton variant="title" width="13ch" />
      <UiSkeleton
        class="skeleton-button"
        variant="rect"
        width="14ch"
        height="var(--neoverse-button-height-md)"
      />
    </header>
    <div class="ui-stat-grid">
      <UiStatCard v-for="item in 3" :key="item" label="" value="">
        <template #label><AccountSkeletonHeading /></template>
        <template #value><UiSkeleton width="38%" :lines="1" /></template>
      </UiStatCard>
    </div>
    <UiCard v-if="can('rbac.catalog.read')" surface="auto" class="admin-panel admin-stack">
      <AccountSkeletonHeading action />
      <RoleCatalogBody />
    </UiCard>
  </section>
  <template v-for="domain in ['membership', 'rbac'] as const" :key="domain">
    <UiCard v-if="can(`audit.${domain}.read`)" surface="auto" class="admin-panel admin-stack">
      <AccountSkeletonHeading />
      <AccountSkeletonBlocks variant="table" :columns="5" />
    </UiCard>
  </template>
</template>
