<script setup lang="ts">
import { type TerminalPromptSegment, UiTerminalPrompt } from "@neoverse-ui/vue";
import { computed, ref } from "vue";
import type { PromptIdentity } from "../core/types";

const props = defineProps<{ identity: PromptIdentity; label: string; suggestion?: string }>();
const command = defineModel<string>({ required: true });
const prompt = ref<InstanceType<typeof UiTerminalPrompt> | null>(null);
defineExpose({ inputElement: computed(() => prompt.value?.inputElement ?? null) });
const segments = computed<TerminalPromptSegment[]>(() => [
  {
    id: "host",
    label: `${props.identity.user}@${props.identity.host}`,
    tone: "host",
    icon: "auto",
  },
  // Omit the folder glyph so the path text stays optically aligned with the host segment.
  // 省略路径前的文件夹图标，使路径文本与主机分段保持视觉对齐。
  { id: "path", label: props.identity.directory, tone: "path" },
]);
</script>

<template>
  <UiTerminalPrompt
    ref="prompt"
    v-model="command"
    :label="label"
    :segments="segments"
    :suggestion="suggestion"
    :error="identity.status !== 0"
    enterkeyhint="go"
  />
</template>
