<script setup lang="ts">
import { UiToast } from "@neoverse-ui/vue";
import { computed, ref, watch } from "vue";

const props = defineProps<{ visible: boolean }>();
const emit = defineEmits<{ skip: [] }>();
const { t } = useSiteLocale();
// The toast is only a notice: dismissing it hides the hint and leaves the intro playing.
// 提示条只负责告知：关闭仅收起通知，入场动画继续播放。
const dismissed = ref(false);
const open = computed(() => props.visible && !dismissed.value);
watch(
  () => props.visible,
  (visible) => {
    if (visible) dismissed.value = false;
  },
);

function dismiss() {
  dismissed.value = true;
}
</script>

<template>
  <!-- The skip notice is a viewport toast, so it reuses the shared container, material, layer,
       presence and dismiss control instead of owning a second bottom-centre overlay.
       跳过提示属于视口提示条，复用共享容器、材质、层级、出现动效与关闭控件，
       不再维护第二套底部居中浮层。 -->
  <UiToast
    :class="{ 'xca-intro-skip-hint': open }"
    :open="open"
    :message="t('intro.skipHint')"
    :dismiss-label="t('intro.dismissHint')"
    :duration="0"
    @update:open="!$event && dismiss()"
  >
    <span class="xca-intro-skip-hint__keys">{{ t("intro.skipHint") }}</span>
    <button type="button" class="xca-intro-skip-hint__tap" @click="emit('skip')">
      {{ t("intro.skipTap") }}
    </button>
  </UiToast>
</template>
