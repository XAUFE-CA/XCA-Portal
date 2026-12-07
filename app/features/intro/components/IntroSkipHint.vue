<script setup lang="ts">
import { UiToast } from "@neoverse-ui/vue";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";

const props = defineProps<{ visible: boolean; touchVisible: boolean }>();
const emit = defineEmits<{ skip: [] }>();
const { t } = useSiteLocale();
const dismissed = ref(false);
const touch = ref(false);
const open = computed(() => (touch.value ? props.touchVisible : props.visible && !dismissed.value));
let pointer: MediaQueryList | undefined;

function updatePointer() {
  touch.value = pointer?.matches ?? false;
}

onMounted(() => {
  pointer = window.matchMedia("(pointer: coarse)");
  updatePointer();
  pointer.addEventListener("change", updatePointer);
});
onBeforeUnmount(() => pointer?.removeEventListener("change", updatePointer));
watch(
  () => props.visible,
  (visible) => {
    if (visible) dismissed.value = false;
  },
);
</script>

<template>
  <UiToast
    class="xca-intro-skip-hint"
    :class="{ 'xca-intro-skip-hint--touch': touch }"
    :open="open"
    :message="t('intro.skipHint')"
    :dismiss-label="t('intro.dismissHint')"
    :duration="0"
    @update:open="dismissed = !$event"
  >
    <template v-if="touch" #default>
      <button type="button" class="xca-intro-touch-skip" @click="emit('skip')">
        {{ t("intro.skipTap") }}
      </button>
    </template>
  </UiToast>
</template>
