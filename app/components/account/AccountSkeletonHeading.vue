<script setup lang="ts">
import { UiSkeleton, UiStack } from "@neoverse-ui/vue";

defineProps<{ action?: boolean }>();
const iconSize = "calc(var(--neoverse-icon-size-lg) + 2 * var(--neoverse-space-1))";
</script>

<template>
  <UiStack direction="row" align="center" justify="between" wrap="wrap" :gap="3">
    <UiStack direction="row" align="center" :gap="2">
      <UiSkeleton
        variant="rect"
        :width="iconSize"
        :height="iconSize"
        radius="var(--neoverse-radius-sm)"
      />
      <UiSkeleton variant="title" width="10ch" />
    </UiStack>
    <UiSkeleton
      v-if="action"
      class="skeleton-button"
      variant="rect"
      width="10ch"
      height="var(--neoverse-button-height-md)"
    />
  </UiStack>
</template>
