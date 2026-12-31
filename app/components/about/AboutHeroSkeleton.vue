<script setup lang="ts">
import { UiProse, UiSkeleton } from "@neoverse-ui/vue";

const introLines = [88, 64, 92, 78, 89, 68, 90] as const;
const chipWidths = [4.5, 5, 4.5] as const;
</script>

<template>
  <UiProse as="div" measure="none" class="about-hero__content">
    <div class="about-hero__skeleton-title">
      <UiSkeleton variant="rect" width="38%" height="0.65lh" radius="var(--neoverse-radius-xs)" />
    </div>
    <p class="about-hero__skeleton-copy">
      <UiSkeleton
        v-for="(width, index) in introLines"
        :key="index"
        variant="text"
        :style="{ width: `${width}%` }"
      />
    </p>
    <div class="about-chip-row">
      <UiSkeleton
        v-for="(width, index) in chipWidths"
        :key="index"
        variant="rect"
        :width="`${width}rem`"
        class="skeleton-pill"
        height="var(--neoverse-space-6)"
      />
    </div>
  </UiProse>
</template>

<style scoped>
.about-hero__skeleton-title,
.about-hero__skeleton-copy {
  display: grid;
  grid-auto-rows: 1lh;
  align-items: center;
}
.about-hero__skeleton-copy {
  block-size: calc(var(--about-hero-skeleton-lines, 2) * 1lh);
  overflow: clip;
}
</style>
