<script setup lang="ts">
import SkeletonReveal from "~/components/site/SkeletonReveal.vue";
import AccountSkeletonBlocks, { type SkeletonLayout } from "./AccountSkeletonBlocks.vue";

defineProps<{
  loading: boolean;
  label: string;
  variant?: SkeletonLayout;
  columns?: number;
  action?: boolean;
}>();
</script>

<template>
  <SkeletonReveal class="account-reveal" :loading="loading" :label="label">
    <template #skeleton>
      <slot name="skeleton"
        ><AccountSkeletonBlocks :variant="variant" :columns="columns" :action="action" /></slot
      >
    </template>
    <slot />
  </SkeletonReveal>
</template>

<style scoped>
.account-reveal {
  align-content: start;
  gap: inherit;
}
</style>
