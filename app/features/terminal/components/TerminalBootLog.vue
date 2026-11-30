<script setup lang="ts">
import { UiTerminalLine } from "@neoverse-ui/vue";
import { computed } from "vue";
import type { BootLine, TerminalPresentationStage } from "./presentation-contract";

const props = defineProps<{
  lines: readonly BootLine[];
  progress: number;
  columns: number;
  stage: TerminalPresentationStage;
}>();
const { t } = useSiteLocale();

// Reserve room for brackets, spacing and the percentage on narrow terminals.
// 在窄终端上为方括号、间距和百分比预留空间。
const bar = computed(() => {
  const cells = Math.max(8, Math.min(32, props.columns - 8));
  const filled = Math.floor((props.progress / 100) * cells);
  const head = props.progress < 100 ? ">" : "";
  return {
    filled: "=".repeat(filled),
    head,
    empty: ".".repeat(cells - filled - head.length),
  };
});
</script>

<template>
  <div class="xca-terminal-intro-output" aria-hidden="true">
    <div class="xca-terminal-bootlog">
      <UiTerminalLine
        v-for="(line, index) in lines"
        :key="index"
        class="xca-terminal-bootlog__line"
        :style="{ gridRow: index + 1 }"
        :tone="line.tone === 'ok' ? 'success' : 'muted'"
      >
        <span class="xca-terminal-bootlog__status"><span>{{ line.status }}</span></span>
        <span>{{ t(line.message.key, line.message.params) }}</span>
      </UiTerminalLine>
      <!-- A bar with no printed line belongs to no screen, so handoff and skip docking show none.
           没有日志行的进度条不属于任何屏幕，交接与跳过停靠都不显示。 -->
      <div
        v-if="stage === 'boot' || lines.length"
        class="xca-terminal-boot-progress"
        role="progressbar"
        :aria-label="t('terminal.boot')"
        aria-valuemin="0"
        aria-valuemax="100"
        :aria-valuenow="progress"
      >
        <span class="xca-terminal-boot-progress__track"
          >[<span class="xca-terminal-boot-progress__fill">{{ bar.filled }}</span
          ><span class="xca-terminal-boot-progress__head">{{ bar.head }}</span
          ><span class="xca-terminal-boot-progress__empty">{{ bar.empty }}</span>]</span
        >
        <span class="xca-terminal-boot-progress__value">{{ progress }}%</span>
      </div>
    </div>
  </div>
</template>
