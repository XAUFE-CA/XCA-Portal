<script setup lang="ts">
import { UiCard, UiGrid, UiSkeleton, UiStack } from "@neoverse-ui/vue";
import { computed } from "vue";
import AccountSkeletonBlocks from "~/components/account/AccountSkeletonBlocks.vue";
import AccountSkeletonHeading from "~/components/account/AccountSkeletonHeading.vue";
import type { AdminModule } from "~/features/admin/modules";
import AdminFactsSkeleton from "./AdminFactsSkeleton.vue";
import MembershipStats from "./MembershipStats.vue";
import OverviewSkeleton from "./OverviewSkeleton.vue";

const props = defineProps<{ module?: AdminModule }>();
const { currentRoute } = useRouter();
const detail = computed(() => {
  const { params, query } = currentRoute.value;
  if (props.module === "members" && params.id !== undefined) return props.module;
  if ((props.module === "invitations" || props.module === "audit") && query.id !== undefined)
    return props.module;
});
const fields = { members: 5, invitations: 2, roles: 2, audit: 4, galleryAudit: 3 } as const;
</script>

<template>
  <OverviewSkeleton v-if="module === 'overview'" />
  <template v-else-if="detail">
    <UiSkeleton v-if="module !== 'audit'" width="12ch" height="var(--neoverse-space-8)" />
    <UiCard surface="auto" class="admin-panel admin-stack">
      <AccountSkeletonHeading v-if="detail !== 'members'" :action="detail === 'audit'" />
      <AdminFactsSkeleton :variant="detail" />
    </UiCard>
  </template>
  <template v-else-if="module === 'activities' || module === 'galleryReviews'">
    <AccountSkeletonHeading action />
    <UiCard class="admin-panel" surface="auto">
      <AccountSkeletonBlocks variant="table" action />
    </UiCard>
  </template>
  <template v-else-if="module">
    <UiCard v-if="module === 'members'" class="admin-panel admin-stack" surface="auto">
      <MembershipStats />
      <UiSkeleton width="62%" :lines="1" />
    </UiCard>
    <AccountSkeletonHeading v-if="module === 'invitations'" action />
    <UiCard class="admin-panel admin-stack" surface="auto">
      <AccountSkeletonHeading v-if="module !== 'invitations'" />
      <UiSkeleton v-if="module === 'members' || module === 'galleryAudit'" width="66%" :lines="1" />
      <div
        class="admin-toolbar"
        :class="{
          'member-filters': module === 'members',
          'role-search': module === 'roles',
          'admin-inset': module === 'invitations',
        }"
      >
        <UiStack v-for="field in fields[module]" :key="field" :gap="2">
          <UiSkeleton width="42%" :lines="1" />
          <UiSkeleton
            variant="rect"
            height="var(--neoverse-form-control-min-height)"
            radius="var(--neoverse-form-control-radius)"
          />
        </UiStack>
        <UiSkeleton
          v-if="module === 'roles' || module === 'invitations'"
          variant="rect"
          width="10ch"
          height="var(--neoverse-button-height-md)"
        />
      </div>
      <template v-if="module === 'audit' || module === 'galleryAudit'">
        <UiGrid
          class="admin-inset"
          :columns="{ base: 1, sm: 2 }"
          :gap="3"
          responsive-to="container"
        >
          <UiSkeleton
            v-for="date in 2"
            :key="date"
            variant="rect"
            height="var(--neoverse-form-control-min-height)"
          />
        </UiGrid>
        <UiGrid
          v-if="module === 'audit'"
          :columns="{ base: 1, sm: 2, md: 4 }"
          :gap="3"
          responsive-to="container"
        >
          <UiStack v-for="item in 8" :key="item" :gap="2">
            <UiSkeleton width="48%" :lines="1" />
            <UiSkeleton variant="rect" height="var(--neoverse-form-control-min-height)" />
          </UiStack>
        </UiGrid>
      </template>
      <template v-if="module === 'roles' || module === 'invitations'">
        <div v-if="module === 'roles'" class="admin-inset">
          <UiSkeleton width="76%" :lines="1" />
        </div>
        <AccountSkeletonHeading v-else action />
        <AccountSkeletonBlocks
          variant="table"
          :columns="module === 'roles' ? 3 : 5"
          :action="module === 'roles'"
        />
      </template>
      <div v-else class="admin-actions admin-filter-actions">
        <UiSkeleton
          v-for="action in 2"
          :key="action"
          variant="rect"
          width="9ch"
          height="var(--neoverse-button-height-md)"
        />
      </div>
    </UiCard>
    <UiCard
      v-if="module !== 'roles' && module !== 'invitations'"
      class="admin-panel admin-stack"
      surface="auto"
    >
      <AccountSkeletonHeading />
      <AccountSkeletonBlocks variant="table" :columns="module === 'members' ? 4 : 5" />
    </UiCard>
  </template>
</template>
