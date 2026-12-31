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
          'audit-fields': module === 'audit',
          'gallery-fields': module === 'galleryAudit',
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
          class="skeleton-button"
        />
        <div v-else-if="module === 'members'" class="admin-actions">
          <UiSkeleton
            v-for="action in 2"
            :key="action"
            variant="rect"
            width="9ch"
            class="skeleton-button"
            height="var(--neoverse-form-control-min-height)"
          />
        </div>
      </div>
      <template v-if="module === 'audit' || module === 'galleryAudit'">
        <div v-if="module === 'audit'" class="admin-toolbar audit-fields">
          <UiStack v-for="item in 8" :key="item" :gap="2">
            <UiSkeleton width="48%" :lines="1" />
            <UiSkeleton
              variant="rect"
              height="var(--neoverse-form-control-min-height)"
              radius="var(--neoverse-form-control-radius)"
            />
          </UiStack>
        </div>
        <div class="admin-date-filters">
          <UiGrid min-column-width="18rem" :gap="3">
            <UiStack v-for="date in 2" :key="date" :gap="2">
              <UiSkeleton width="40%" :lines="1" />
              <UiSkeleton
                variant="rect"
                height="var(--neoverse-form-control-min-height)"
                radius="var(--neoverse-form-control-radius)"
              />
            </UiStack>
          </UiGrid>
          <div class="admin-actions">
            <UiSkeleton
              v-for="action in 2"
              :key="action"
              variant="rect"
              width="9ch"
              class="skeleton-button"
              height="var(--neoverse-form-control-min-height)"
            />
          </div>
        </div>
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
