<script setup lang="ts">
import { UiSkeleton } from "@neoverse-ui/vue";
import CoverSkeleton from "./CoverSkeleton.vue";

defineProps<{ preview?: boolean }>();
</script>

<template>
  <div class="cover-picker-skeleton" aria-busy="true" inert>
    <UiSkeleton
      class="cover-picker-skeleton__drop"
      variant="rect"
      height="10.25rem"
      radius="var(--neoverse-file-upload-radius)"
      effect="none"
    />
    <CoverSkeleton v-if="preview" />
  </div>
</template>

<style scoped>
.cover-picker-skeleton {
  display: grid;
  container-type: inline-size;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--neoverse-space-3);
}
/* The format hint wraps inside the drop zone, independently of viewport width.
   支持格式提示按上传区宽度换行，不随视口宽度直接切换。 */
@container (max-width: 34.25rem) {
  .cover-picker-skeleton__drop {
    min-block-size: 11.5rem;
  }
}
@container (max-width: 18.5rem) {
  .cover-picker-skeleton__drop {
    min-block-size: 12.75rem;
  }
}
</style>
