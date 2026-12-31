<script setup lang="ts">
const { t } = useSiteLocale();

import {
  UiButton,
  UiTerminalLine,
  UiTerminalSurface,
  UiTerminalTranscript,
} from "@neoverse-ui/vue";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { bannerRowCount } from "../branding/banners";
import { TERMINAL } from "../config";
import type { TerminalSession } from "../core/session";
import type {
  TerminalInteraction as Interaction,
  PromptIdentity,
  TerminalApplication,
  TerminalEntry,
} from "../core/types";
import { useTerminalMetrics } from "../presentation/useTerminalMetrics";
import type { BootLine, TerminalPresentationStage } from "./presentation-contract";
import TerminalBootLog from "./TerminalBootLog.vue";
import TerminalCommandInput from "./TerminalCommandInput.vue";
import TerminalInteraction from "./TerminalInteraction.vue";
import TerminalStatusBar from "./TerminalStatusBar.vue";
import TerminalTranscript from "./TerminalTranscript.vue";

const { $glassRenderer } = useNuxtApp();

const props = defineProps<{
  session: TerminalSession;
  intro: boolean;
  introStage: TerminalPresentationStage;
  projected: boolean;
  bootLines: readonly BootLine[];
  bootProgress: number;
  bannerRowsVisible: number;
  bannerCaptionLines: number;
  expanded: boolean;
  engaged: boolean;
}>();
const emit = defineEmits<{ skip: []; expand: [] }>();
const entries = ref<TerminalEntry[]>([...props.session.entries]);
const input = ref(props.session.draft);
const commandInput = ref<InstanceType<typeof TerminalCommandInput> | null>(null);
const editor = computed(() => commandInput.value?.inputElement ?? null);
const transcript = ref<InstanceType<typeof UiTerminalTranscript> | null>(null);
const viewport = computed<HTMLElement | null>(() => transcript.value?.$el ?? null);
const screen = ref<HTMLElement | null>(null);
const transcriptScrolled = ref(false);
const transcriptMoreBelow = ref(false);
const probe = ref<InstanceType<typeof UiTerminalLine> | null>(null);
const probeElement = computed<HTMLElement | null>(() => probe.value?.$el ?? null);
const appRegion = useScrollport("appRegion");
const { columns, bannerColumns, bannerScale, scheduleMeasurement } = useTerminalMetrics({
  session: props.session,
  editor,
  screen,
  viewport,
  probe: probeElement,
});
const interaction = ref<Interaction | null>(props.session.interaction);
const application = ref<TerminalApplication | null>(props.session.application);
const appLines = ref<readonly string[]>([]);
const identity = ref<PromptIdentity>(props.session.identity());
const appearance = ref(props.session.appearanceRegistry.resolve(props.session.appearance));
const sessionTitle = computed(() => `${identity.value.user}@${identity.value.host}`);
const skipVisible = computed(
  () => props.intro && props.introStage !== "logo" && props.introStage !== "handoff",
);
const introComplete = ref(false);
const mounted = ref(false);
const glassScreen = computed(
  () =>
    props.intro &&
    (props.introStage === "logo" || (props.introStage === "reveal" && !props.bootLines.length)),
);
const composing = ref(false);
const suggestionDismissed = ref(false);
const sessionRevision = ref(0);
const suggestion = computed(() => {
  // History, cwd and registered candidates always come from the live session.
  // 历史、当前目录和补全候选项始终从当前会话读取。
  sessionRevision.value;
  if (suggestionDismissed.value || composing.value || props.intro || running.value) return "";
  return props.session.suggest(input.value);
});
const historyIndex = ref(-1);
const running = ref(props.session.running);
// Keep the field mounted between submitting an answer and receiving the next prompt.
// 等待下一步时保留输入框，避免焦点和软键盘切回命令行。
const visibleInteraction = computed<Interaction | null>(
  (previous) =>
    interaction.value ?? (running.value && previous?.type === "prompt" ? previous : null),
);
let draftBeforeHistory = "";
let completion: { matches: string[]; index: number; value: string } | null = null;
let unsubscribe: (() => void) | undefined;

function focusInput() {
  if (application.value) appRegion.value?.focus({ preventScroll: true });
  else if (!props.intro) {
    const target = visibleInteraction.value
      ? screen.value?.querySelector<HTMLElement>(
          '.xca-terminal-interaction :is(input, [data-menu-item][tabindex="0"])',
        )
      : editor.value;
    target?.focus({ preventScroll: true });
  }
}
function focusFromScreen(event: MouseEvent) {
  if (event.target instanceof Element && event.target.closest("button, input, label, a")) return;
  const selection = window.getSelection();
  if (selection && !selection.isCollapsed && screen.value?.contains(selection.anchorNode)) return;
  focusInput();
}
function scrollToLatest() {
  const node = viewport.value;
  if (!node?.isConnected || props.intro || application.value) return;
  // Scroll only the terminal; scrollIntoView would also move the surrounding page.
  // 只滚动终端。scrollIntoView 会连带滚动周围的页面。
  node.scrollTop = node.scrollHeight;
}
function syncTranscriptScroll() {
  const node = viewport.value;
  const top = node?.scrollTop ?? 0;
  transcriptScrolled.value = top > 0;
  transcriptMoreBelow.value = node ? node.scrollHeight - node.clientHeight - top > 1 : false;
}
function updateFromSession() {
  sessionRevision.value++;
  entries.value = [...props.session.entries];
  running.value = props.session.running;
  identity.value = props.session.identity();
  appearance.value = props.session.appearanceRegistry.resolve(props.session.appearance);
  interaction.value = props.session.interaction;
  application.value = props.session.application;
  appLines.value = [...(application.value?.lines ?? [])];
}
watch([visibleInteraction, application], async () => {
  // Wait for v-show to restore the command line, then respect focus moved outside the screen.
  // 等待 v-show 恢复命令行；如果用户已移到其他控件，不抢回焦点。
  await nextTick();
  const active = document.activeElement;
  if (active === document.body || screen.value?.contains(active)) focusInput();
});
watch(
  [interaction, running],
  ([prompt, busy]) => {
    if (prompt || !busy) scrollToLatest();
  },
  { flush: "post" },
);
watch(input, (value) => {
  props.session.draft = value;
});
watch(appearance, () => {
  void nextTick(scheduleMeasurement);
});
watch(
  () => props.intro,
  (intro) => {
    introComplete.value = !intro;
    if (!intro) {
      void nextTick(scheduleMeasurement);
      void nextTick(scrollToLatest);
    }
  },
);
watch(
  () => props.projected,
  () => {
    // Commit the edge backend with its DOM switch, before a stale document rim can paint.
    // 边缘后端随 DOM 切换同步提交，避免文档画布的旧轮廓残留到下一帧。
    $glassRenderer?.refresh();
  },
  { flush: "post" },
);
watch(viewport, (node, previous) => {
  previous?.removeEventListener("scroll", syncTranscriptScroll);
  node?.addEventListener("scroll", syncTranscriptScroll, { passive: true });
  syncTranscriptScroll();
});
onMounted(() => {
  unsubscribe = props.session.subscribe(updateFromSession);
  mounted.value = true;
});
onBeforeUnmount(() => {
  unsubscribe?.();
  viewport.value?.removeEventListener("scroll", syncTranscriptScroll);
  props.session.cancel();
});
async function submit() {
  if (composing.value || props.intro || running.value || application.value) return;
  const value = input.value.trim();
  if (!value) return;
  resetCompletion();
  input.value = "";
  historyIndex.value = -1;
  void props.session.execute(value);
  await nextTick();
  scrollToLatest();
}
function resetCompletion() {
  completion = null;
}
function editInput() {
  resetCompletion();
  suggestionDismissed.value = false;
}
function moveCaretToEnd() {
  editor.value?.setSelectionRange(input.value.length, input.value.length);
}
function acceptSuggestion(event: KeyboardEvent): boolean {
  if (
    !suggestion.value ||
    editor.value?.selectionStart !== input.value.length ||
    editor.value.selectionEnd !== input.value.length ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey ||
    event.shiftKey
  )
    return false;
  event.preventDefault();
  input.value = suggestion.value;
  resetCompletion();
  void nextTick(moveCaretToEnd);
  return true;
}
function completeInput() {
  if (!completion || completion.value !== input.value) {
    const source = input.value;
    const matches = props.session.complete(source);
    if (!matches.length) {
      resetCompletion();
      return;
    }
    if (matches.length > 1) {
      // Values keep the command and earlier arguments; list only the incomplete token.
      // 替换值保留命令与先前参数。列表仅显示正在补全的标记。
      const base = source.slice(0, source.lastIndexOf(" ") + 1);
      props.session.append({
        type: "line",
        text: matches.map((match) => match.slice(base.length)).join("    "),
        tone: "muted",
      });
    }
    completion = { matches, index: -1, value: source };
  }
  completion.index = (completion.index + 1) % completion.matches.length;
  const match = completion.matches[completion.index];
  if (match === undefined) throw new Error("Terminal completion index is outside its candidates.");
  input.value = match + (match.endsWith("/") ? "" : " ");
  completion.value = input.value;
  // A unique match restarts argument or path completion on the next Tab.
  // 唯一匹配可在下次按 Tab 时重新开始参数或路径补全。
  if (completion.matches.length === 1) resetCompletion();
  void nextTick(() => {
    scrollToLatest();
    moveCaretToEnd();
  });
}
function recallHistory(event: KeyboardEvent) {
  const { history } = props.session;
  if (!history.length) return;
  event.preventDefault();
  if (historyIndex.value === -1) draftBeforeHistory = input.value;
  historyIndex.value =
    event.key === "ArrowUp"
      ? Math.min(history.length - 1, historyIndex.value + 1)
      : Math.max(-1, historyIndex.value - 1);
  input.value =
    historyIndex.value < 0
      ? draftBeforeHistory
      : (history[history.length - 1 - historyIndex.value] ?? "");
}
function keydown(event: KeyboardEvent) {
  if (event.isComposing || composing.value || event.keyCode === 229) return;
  if (!(event.key === "Tab" && event.shiftKey)) scrollToLatest();
  if (event.key !== "Tab" || event.shiftKey) resetCompletion();
  if (event.key === "Escape") suggestionDismissed.value = true;
  if (event.key === "ArrowRight" && acceptSuggestion(event)) return;
  if (event.key === "Enter") {
    event.preventDefault();
    submit();
    return;
  }
  if (event.ctrlKey && event.key.toLowerCase() === "c") {
    event.preventDefault();
    props.session.cancel();
    input.value = "";
    return;
  }
  if (event.ctrlKey && event.key.toLowerCase() === "l") {
    event.preventDefault();
    props.session.clear();
    return;
  }
  if (event.key === "ArrowUp" || event.key === "ArrowDown") {
    recallHistory(event);
    return;
  }
  if (event.key === "Tab") {
    // Shift+Tab leaves the editor; plain Tab stays with the shell even with no candidates.
    // Shift+Tab 可离开编辑器。即使没有候选项，普通 Tab 仍交由 shell 处理。
    if (event.shiftKey) return;
    event.preventDefault();
    if (!running.value && !props.intro) completeInput();
  }
}
function appKeydown(event: KeyboardEvent) {
  if (event.isComposing || (event.key === "Tab" && event.shiftKey)) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.ctrlKey && event.key.toLowerCase() === "c") props.session.cancel();
  else application.value?.onKey(event.key);
}
/**
 * Insert text at the caret through the native editing path, so the shared prompt keeps
 * its own undo stack, caret placement and suggestion state.
 * 通过原生编辑路径在光标处插入文本，共享命令行因此保留自身的撤销记录、光标位置与建议状态。
 */
function insertText(text: string) {
  const field = editor.value;
  if (!field || props.session.running) return;
  const start = field.selectionStart ?? field.value.length;
  const end = field.selectionEnd ?? start;
  field.setRangeText(text, start, end, "end");
  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.focus({ preventScroll: true });
}

defineExpose({
  focusInput,
  insertText,
  getBannerRowCount: () => bannerRowCount(bannerColumns.value),
  getWelcomeLineCount: () => TERMINAL.welcome.length,
});
</script>

<template>
  <UiTerminalSurface
    :title="sessionTitle"
    :aria-label="t('terminal.label')"
    :aria-hidden="glassScreen || undefined"
    :inert="glassScreen"
    :data-neoverse-glass-edge-pass="projected ? 'css' : undefined"
    surface="auto"
    titlebar="auto"
    :maximized="expanded"
    :show-expand="!intro"
    :maximize-label="t('terminal.expandLabel')"
    :restore-label="t('terminal.restoreLabel')"
    class="xca-terminal-window"
    :style="appearance"
    :class="{
      'xca-terminal-window--intro': intro,
      'xca-terminal-window--intro-complete': introComplete,
      'xca-terminal-window--screen': glassScreen,
      'xca-terminal-window--projected': projected,
      'xca-terminal-window--expanded': expanded,
    }"
    @window-action="emit('expand')"
  >
    <template #status>
      <span class="xca-terminal-directory" :title="identity.directory">{{
        identity.directory
      }}</span>
    </template>
    <template #actions>
      <slot v-if="!intro" name="actions" />
      <UiButton
        v-if="skipVisible"
        variant="ghost"
        size="sm"
        :aria-label="t('terminal.skipLabel')"
        @click="emit('skip')"
        >{{
          t("terminal.skip")
        }}</UiButton
      >
    </template>
    <section
      ref="screen"
      :aria-label="t('terminal.output')"
      class="xca-terminal-screen"
      :style="{ '--xca-terminal-banner-scale': bannerScale }"
      :class="[`xca-terminal-screen--${introStage}`, { 'xca-terminal-screen--idle': !engaged }]"
      @click="focusFromScreen"
      @keydown.self.enter="focusInput"
    >
      <UiTerminalLine
        ref="probe"
        class="xca-terminal-brand-probe"
        :style="{ '--xca-terminal-banner-scale': 1 }"
        text="M"
        aria-hidden="true"
      />
      <UiTerminalTranscript
        ref="transcript"
        class="xca-terminal-transcript"
        :class="{
          'xca-terminal-transcript--hidden': application,
          'xca-terminal-transcript--scrolled': transcriptScrolled,
          'xca-terminal-transcript--more-below': transcriptMoreBelow,
        }"
        :label="t('terminal.output')"
        live="off"
      >
        <div v-show="!application" class="xca-terminal-flow">
          <div class="xca-terminal-history">
            <TerminalTranscript
              :entries="intro ? session.welcome : entries"
              :columns="bannerColumns"
              :banner-rows-visible="
                intro && introStage !== 'reveal' ? bannerRowsVisible : undefined
              "
              :caption-lines-visible="
                !intro || introStage === 'reveal' ? undefined : bannerCaptionLines
              "
            />
          </div>
          <slot v-if="!intro && !running && !application" name="signin" />
          <TerminalInteraction
            v-if="visibleInteraction"
            :interaction="visibleInteraction"
            :pending="!interaction"
            :cancel="() => session.cancel()"
          />
          <form
            v-show="!visibleInteraction"
            class="xca-terminal-prompt"
            autocomplete="off"
            @submit.prevent="submit"
          >
            <TerminalCommandInput
              ref="commandInput"
              id="xca-command-input"
              v-model="input"
              :busy="running"
              :disabled="!mounted || intro"
              :identity="identity"
              :suggestion="suggestion"
              :label="running ? t('terminal.inputRunning') : t('terminal.input')"
              @input="editInput"
              @blur="resetCompletion"
              @compositionstart="
                resetCompletion();
                composing = true;
              "
              @compositionend="composing = false"
              @keydown="keydown"
            />
          </form>
        </div>
      </UiTerminalTranscript>
      <div
        v-if="application"
        ref="appRegion"
        class="xca-terminal-application"
        tabindex="-1"
        role="application"
        :aria-label="application.title"
        @keydown="appKeydown"
        @click.stop="appRegion?.focus({ preventScroll: true })"
      >
        <UiTerminalLine class="xca-terminal-line xca-terminal-application__title" kind="command">
          {{ application.title }}
        </UiTerminalLine>
        <UiTerminalLine class="xca-terminal-application__output" :text="appLines.join('\n')" />
        <div class="xca-terminal-application__footer">
          <UiButton variant="ghost" size="sm" @click.stop="session.closeApplication()">{{
            t("terminal.exitReader")
          }}</UiButton>
        </div>
      </div>
      <TerminalBootLog
        v-if="intro"
        :lines="bootLines"
        :progress="bootProgress"
        :columns="columns"
        :stage="introStage"
      />
    </section>
    <TerminalStatusBar
      :directory="identity.directory"
      :columns="columns"
      :intro="intro"
      :intro-stage="introStage"
      :running="running"
      :interaction="interaction?.type"
      :application="!!application"
    />
    <span class="xca-terminal-sr-only" aria-live="polite">{{
      intro ? t("terminal.starting") : running ? t("terminal.runningLabel") : t("terminal.ready")
    }}</span>
  </UiTerminalSurface>
</template>
