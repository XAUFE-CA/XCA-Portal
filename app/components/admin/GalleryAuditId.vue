<script setup lang="ts">
import { UiButton } from "@neoverse-ui/vue";
import { computed } from "vue";

const props = defineProps<{ value: string }>();
const emit = defineEmits<{ copy: [value: string] }>();
const { t } = useSiteLocale();
const label = computed(() => t("galleryAudit.copyId", { id: props.value }));
</script>

<template>
  <UiButton
    type="button"
    variant="ghost"
    size="sm"
    :title="label"
    :aria-label="label"
    @click="emit('copy', value)"
  >
    <bdi dir="ltr" translate="no"
      >{{ value.slice(0, 8) }}<span>{{ value.slice(8, -4) }}</span>{{ value.slice(-4) }}</bdi
    >
  </UiButton>
</template>

<style scoped>
bdi {
  font-family: var(--neoverse-font-family-mono);
  white-space: nowrap;
  user-select: all;
}
bdi span {
  display: inline-block;
  inline-size: 1ch;
  overflow: hidden;
  vertical-align: bottom;
}
bdi span::before {
  content: "…";
}
</style>
