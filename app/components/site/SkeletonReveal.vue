<script setup lang="ts">
import { skeletonSwap } from "./skeleton-swap";

defineProps<{ loading: boolean; label?: string }>();
</script>

<template>
  <div
    class="skeleton-reveal"
    :aria-busy="loading"
    :role="loading && label ? 'status' : undefined"
    :aria-label="loading ? label : undefined"
  >
    <!-- Only a skeleton may linger; remove private content immediately on invalidation.
         只保留正在淡出的骨架，身份或权限失效时立即移除私人内容。 -->
    <Transition v-bind="skeletonSwap(!loading)">
      <div v-if="loading" class="skeleton-reveal__skeleton" aria-hidden="true" inert>
        <slot name="skeleton" />
      </div>
      <div v-else class="skeleton-reveal__content"><slot /></div>
    </Transition>
  </div>
</template>

<style scoped>
.skeleton-reveal,
.skeleton-reveal__skeleton,
.skeleton-reveal__content {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-inline-size: 0;
}
.skeleton-reveal__skeleton,
.skeleton-reveal__content {
  align-content: inherit;
  gap: inherit;
}
</style>
