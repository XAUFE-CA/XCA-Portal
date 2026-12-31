<script setup lang="ts">
import { UiButton, UiSurface } from "@neoverse-ui/vue";
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from "vue";
import { skeletonSwap } from "~/components/site/skeleton-swap";
import CoverSkeleton from "./CoverSkeleton.vue";

const props = defineProps<{
  src?: string;
  alt: string;
  unavailable: string;
  retryLabel?: string;
  lazy?: boolean;
  full?: boolean;
}>();
const emit = defineEmits<{ available: [ready: boolean] }>();
const image = useTemplateRef<HTMLImageElement>("image");
const ready = ref(false);
const failed = ref(false);
const slow = ref(false);
const pending = computed(() => !!props.src && !failed.value && !ready.value);
defineExpose({ image, ready });

function reset() {
  failed.value = false;
  slow.value = false;
  ready.value = false;
  emit("available", false);
}
watch(() => props.src, reset);
onBeforeUnmount(() => emit("available", false));

// Wait for native lazy loading before decoding. A replaced or unmounted image cannot settle its successor.
// 原生懒加载完成后再解码。换图或卸载时使旧回调失效，避免误放行新封面的审核。
watch(image, (node, _, cleanup) => {
  if (!node) return;
  const timer = window.setTimeout(() => {
    slow.value = true;
  }, 300);
  function settle(ok: boolean) {
    if (image.value !== node) return;
    window.clearTimeout(timer);
    failed.value = !ok;
    ready.value = ok;
    emit("available", ok);
  }
  const decode = () =>
    node.decode().then(
      () => settle(true),
      () => settle(false),
    );
  if (node.complete) void decode();
  else {
    node.onload = decode;
    node.onerror = () => settle(false);
  }
  cleanup(() => {
    window.clearTimeout(timer);
    node.onload = null;
    node.onerror = null;
  });
});
</script>

<template>
  <span class="cover-image" :aria-busy="pending">
    <img
      v-if="src && !failed"
      :key="src"
      ref="image"
      data-cover
      :src="src"
      :alt="alt"
      :loading="lazy ? 'lazy' : 'eager'"
      decoding="async"
      width="16"
      height="9"
      :class="{ 'cover-image__full': full, 'skeleton-swap-enter-active': ready && slow }"
    >
    <UiSurface v-else as="span" class="cover-image__failure" surface="auto">
      <span role="status">{{ unavailable }}</span>
      <UiButton v-if="src && retryLabel" type="button" size="sm" variant="ghost" @click="reset">
        {{ retryLabel }}
      </UiButton>
    </UiSurface>
    <Transition v-bind="skeletonSwap(ready)" @after-leave="slow = false">
      <CoverSkeleton v-if="slow && pending" />
    </Transition>
  </span>
</template>

<style scoped>
.cover-image {
  display: grid;
  position: relative;
  inline-size: 100%;
  min-inline-size: 0;
  aspect-ratio: var(--cover-ratio, 16 / 9);
  border-radius: var(--cover-radius, var(--neoverse-radius-md));
  corner-shape: var(--neoverse-corner-shape);
}
.cover-image img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  aspect-ratio: inherit;
  border-radius: inherit;
  corner-shape: inherit;
  object-fit: cover;
}
.cover-image[aria-busy="true"] img {
  visibility: hidden;
}
.cover-image img.cover-image__full {
  object-fit: contain;
}
.cover-image__failure {
  display: grid;
  place-content: center;
  justify-items: center;
  border-radius: inherit;
  corner-shape: inherit;
  color: var(--neoverse-color-text-secondary);
  font-size: var(--neoverse-font-size-sm);
  overflow-wrap: anywhere;
}
</style>
