<script setup lang="ts">
import { UiSkeleton } from "@neoverse-ui/vue";

defineProps<{
  tags?: boolean;
  description?: boolean;
  multiline?: boolean;
  limit?: boolean;
}>();
</script>

<template>
  <div class="field-skeleton">
    <div class="field-skeleton__label" :class="{ 'field-skeleton__label--tags': tags }">
      <UiSkeleton width="min(48%, 6rem)" effect="none" />
    </div>
    <div v-if="tags" class="field-skeleton__description">
      <UiSkeleton width="86%" effect="none" />
      <UiSkeleton width="55%" effect="none" />
      <UiSkeleton width="28%" effect="none" />
    </div>
    <UiSkeleton
      variant="rect"
      :height="
        multiline
          ? 'var(--neoverse-textarea-min-block-size)'
          : 'var(--neoverse-form-control-min-height)'
      "
      radius="var(--neoverse-form-control-radius)"
      effect="none"
    />
    <div v-if="limit" class="field-skeleton__limit">
      <UiSkeleton v-if="description" width="86%" effect="none" />
      <UiSkeleton width="min(50%, 5rem)" effect="none" />
    </div>
  </div>
</template>

<style scoped>
.field-skeleton {
  display: grid;
  gap: var(--neoverse-space-2);
}
.field-skeleton__label,
.field-skeleton__description,
.field-skeleton__limit {
  display: grid;
  grid-auto-rows: 1lh;
  align-items: center;
}
/* ProjectField reserves a full line even for optional labels; only tags use UiField directly.
   ProjectField 为选填和必填标签都预留一行，只有自定义标签直接使用 UiField。 */
.field-skeleton__label--tags {
  font-size: var(--neoverse-typography-label-sm-size);
  line-height: var(--neoverse-typography-label-sm-line-height);
}
.field-skeleton__description,
.field-skeleton__limit {
  font-size: var(--neoverse-font-size-xs);
}
@container (width > 33rem) {
  .field-skeleton__description > :nth-child(2) {
    display: none;
  }
}
@container (width > 17rem) {
  .field-skeleton__description > :nth-child(3) {
    display: none;
  }
}
</style>
