<script setup lang="ts">
import { UiSkeleton } from "@neoverse-ui/vue";
</script>

<template>
  <UiSkeleton
    class="cover-skeleton"
    variant="rect"
    height="auto"
    radius="var(--cover-radius, var(--neoverse-radius-md))"
    effect="none"
    aria-hidden="true"
  />
</template>

<style scoped>
.cover-skeleton {
  inline-size: 100%;
  min-inline-size: 0;
  aspect-ratio: var(--cover-ratio, 16 / 9);
  pointer-events: none;
}
</style>
