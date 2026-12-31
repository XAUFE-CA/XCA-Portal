<script setup lang="ts">
import { UiDetailList, UiSkeleton } from "@neoverse-ui/vue";

defineProps<{ variant: "members" | "invitations" | "audit" }>();
const groups = { members: [6], invitations: [4, 5], audit: [5, 6, 3] } as const;
</script>

<template>
  <header v-if="variant === 'members'" class="admin-heading">
    <div class="admin-identity">
      <UiSkeleton variant="avatar" width="var(--neoverse-avatar-size-md)" />
      <UiSkeleton variant="title" width="12ch" />
    </div>
    <UiSkeleton
      class="skeleton-button"
      variant="rect"
      width="10ch"
      height="var(--neoverse-button-height-md)"
    />
  </header>
  <UiDetailList
    variant="grid"
    inset
    v-for="(count, group) in groups[variant]"
    :key="group"
    :class="{
      'member-facts': variant === 'members',
      'audit-change': variant === 'audit' && !group,
    }"
  >
    <div
      v-for="item in count"
      :key="item"
      :class="{
        'fact-wide':
          item === count && (variant === 'invitations' || (variant === 'audit' && !group)),
      }"
    >
      <dt><UiSkeleton width="36%" :lines="1" /></dt>
      <dd><UiSkeleton width="72%" :lines="1" /></dd>
    </div>
  </UiDetailList>
  <UiSkeleton v-if="variant === 'members'" width="68%" :lines="1" />
  <div v-else class="admin-actions">
    <UiSkeleton
      class="skeleton-button"
      variant="rect"
      width="12ch"
      height="var(--neoverse-button-height-md)"
    />
  </div>
</template>

<style scoped>
.fact-wide {
  grid-column: 1 / -1;
}
</style>
