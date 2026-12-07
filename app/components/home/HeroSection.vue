<script setup lang="ts">
import type { VNodeRef } from "vue";
import { computed, markRaw, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { SITE } from "~/config/site";
import { type AuthSnapshot, getAuthClient } from "~/features/auth/session/client";
import {
  applyPreferenceRow,
  ContextMenuHost,
  copyText,
  preferenceMenuEntries,
  type RegionRef,
  readClipboard,
  runTerminalMenuAction,
  terminalMenuEntries,
  useContextMenu,
  useTitleMenu,
} from "~/features/context-menu";
import { CaIntroMark, IntroSkipHint, useIntroPresentation } from "~/features/intro";
import { createTerminalAuth } from "~/features/terminal/client-auth";
import { useTerminalSession } from "~/features/terminal/client-session";
import TerminalFocusBackdrop from "~/features/terminal/components/TerminalFocusBackdrop.vue";
import TerminalHost from "~/features/terminal/components/TerminalHost.vue";
import type { TerminalServices } from "~/features/terminal/core/types";
import HeroTitle from "./HeroTitle.vue";
import { useHeroSubtitle } from "./useHeroSubtitle";

const { locale, setLocale, t } = useSiteLocale();
// Finish the current subtitle before pausing it while the terminal is in use.
// 使用终端时，副标题打完当前句再暂停。
const terminalEngaged = ref(false);
const headingSettled = ref(false);
const { theme, setTheme } = useSiteTheme();
const {
  phase,
  fullEntry,
  revealing,
  introScene,
  markStage,
  bootLines,
  bootProgress,
  bannerRowsVisible,
  bannerCaptionLines,
  expanded,
  shadeActive,
  anchor,
  terminalRef,
  markRef,
  startIntro,
  skipIntro,
  toggleExpanded,
} = useIntroPresentation(() => session.registry.list().length);
const {
  variants: subtitleVariants,
  line: subtitleLine,
  letters: subtitleLetters,
  visible: subtitleVisibleLetters,
  paused: subtitlePaused,
  cursorReady: subtitleCursorReady,
  settled: subtitleSettled,
  root: subtitleRoot,
} = useHeroSubtitle({
  active: computed(() => headingSettled.value),
  engaged: terminalEngaged,
});
// Start typing once the terminal is ready, not while the intro is still revealing the heading.
// 终端就绪后才开始打字，不在入场仍在显现标题时提前打印。
const headingActive = computed(() => phase.value === "ready");
watch(headingActive, (active) => {
  if (active) return;
  headingSettled.value = false;
  terminalEngaged.value = false;
});
const terminalActions = {
  toggleExpanded,
  expanded: () => expanded.value,
  insertText: (text: string) => terminalRef.value?.insertText(text),
};
// The page centre is empty until the mark draws, and the spatial hint waits for the city.
// 标识开始绘制前页面中央是空的，空间入场的提示则等到进入城市场景才出现。
const caPreparing = computed(() => phase.value === "logo" && markStage.value === "preparing");
const skipHintVisible = computed(
  () => phase.value === "logo" && (introScene.value === "flat" || markStage.value === "journey"),
);
const touchSkipVisible = computed(
  () => phase.value === "logo" || (phase.value === "handoff" && !revealing.value),
);
// The terminal menu owns the command-line field: it offers paste, which is the browser
// command a custom menu has to replace rather than drop.
// 终端菜单接管命令行输入框：它提供粘贴，这正是自定义菜单必须替代而不能丢弃的浏览器命令。
const terminalMenu = useContextMenu({
  label: () => t("contextMenu.terminal"),
  entries: () => terminalMenuEntries(session, terminalActions, t, anchor.value),
  sharedEntries: () => preferenceMenuEntries(t, theme.value, locale.value),
  keepNativeMenu: () => false,
  select: (id) => {
    if (applyPreferenceRow(id, { setTheme, setLocale })) return undefined;
    if (id === "paste") {
      return readClipboard().then((text) => {
        if (!text) return t("contextMenu.pasteFailed");
        terminalActions.insertText(text);
        return undefined;
      });
    }
    const copied = runTerminalMenuAction(id, session, terminalActions, anchor.value);
    if (copied === undefined) return undefined;
    return copyText(copied).then((ok) =>
      ok ? t("contextMenu.copied") : t("contextMenu.copyFailed"),
    );
  },
});
const titleMenu = useTitleMenu(
  () => SITE.brand.portalName,
  () => subtitleLine.value,
  () => void session.execute("xca intro"),
);
// The anchor feeds the intro presentation, the menu listeners and the focus target.
// 锚点同时提供入场编排、菜单监听与焦点目标。
const bindTerminalRegion: RegionRef = (instance) => {
  anchor.value = instance instanceof HTMLElement ? instance : null;
  terminalMenu.regionRef(instance);
};
const bindTerminal: VNodeRef = (instance) => {
  terminalRef.value = instance as InstanceType<typeof TerminalHost> | null;
};
const bindIntroMark: VNodeRef = (instance) => {
  markRef.value = instance as InstanceType<typeof CaIntroMark> | null;
};
const bindSubtitle: VNodeRef = (instance) => {
  subtitleRoot.value = instance instanceof HTMLElement ? instance : null;
};
function engageTerminal() {
  if (terminalEngaged.value || phase.value !== "ready") return;
  terminalEngaged.value = true;
}
function resumeTitleOutsideTerminal(event: PointerEvent) {
  if (
    !terminalEngaged.value ||
    phase.value !== "ready" ||
    (event.target instanceof Node && anchor.value?.contains(event.target))
  )
    return;
  terminalEngaged.value = false;
}
function onTerminalKeydown(event: KeyboardEvent) {
  // Escape skips the intro and Tab traverses the UI; neither signals interest.
  // Escape 跳过开场，Tab 切换界面焦点。两者都不算开始使用终端。
  if (event.key !== "Escape" && event.key !== "Tab") engageTerminal();
}
const services: TerminalServices = {
  getLocale: () => locale.value,
  navigate: async (path) => {
    await navigateTo(path);
  },
  getTheme: () => theme.value,
  setTheme: (value) => setTheme(value),
  replayIntro: () => {
    void nextTick().then(() => startIntro({ explicit: true }));
  },
};
const session = markRaw(useTerminalSession(services));
let stopAuth: (() => void) | undefined;
let unsubscribeAuth: (() => void) | undefined;

onMounted(() => {
  const auth = getAuthClient();
  services.auth = createTerminalAuth(auth);
  const syncAuth = (snapshot: AuthSnapshot) => {
    if (snapshot.status === "authenticated" || snapshot.status === "guest")
      session.syncIdentity(snapshot.identity);
  };
  unsubscribeAuth = auth.subscribe(syncAuth);
  syncAuth(auth.getSnapshot());
  stopAuth = auth.start();
  document.addEventListener("pointerdown", resumeTitleOutsideTerminal);
});
onBeforeUnmount(() => {
  unsubscribeAuth?.();
  stopAuth?.();
  document.removeEventListener("pointerdown", resumeTitleOutsideTerminal);
});
</script>

<template>
  <section
    class="xca-terminal-hero page-container"
    :class="{
      'xca-terminal-hero--intro': phase !== 'ready',
      'xca-terminal-hero--logo': phase === 'logo',
      'xca-terminal-hero--boot': phase === 'boot',
      'xca-terminal-hero--branding': phase === 'brand',
      'xca-terminal-hero--docking': revealing,
      'xca-terminal-hero--revealing': revealing,
      'xca-terminal-hero--focused': expanded,
      'xca-terminal-hero--en': locale === 'en',
    }"
    aria-labelledby="xca-terminal-title"
  >
    <div v-if="phase !== 'ready'" class="xca-terminal-hero__intro-backdrop" aria-hidden="true" />
    <IntroSkipHint :visible="skipHintVisible" :touch-visible="touchSkipVisible" @skip="skipIntro" />
    <CaIntroMark
      v-if="introScene"
      :ref="bindIntroMark"
      :preparing="caPreparing"
      :flat="introScene === 'flat'"
    />
    <TerminalFocusBackdrop
      :expanded="expanded"
      :shade-active="shadeActive"
      @dismiss="toggleExpanded"
    />
    <div class="xca-terminal-hero__heading" :ref="titleMenu.regionRef">
      <HeroTitle
        :active="headingActive"
        :first-entry="fullEntry"
        @settled="headingSettled = true"
      />
      <p
        class="xca-terminal-hero__subtitle"
        :class="{ 'xca-terminal-hero__subtitle--waiting': !headingSettled }"
      >
        <span
          v-for="(value, index) in subtitleVariants"
          :key="index"
          class="xca-terminal-hero__subtitle-sizing"
          aria-hidden="true"
          >{{
            value
          }}</span
        >
        <span :ref="bindSubtitle" class="xca-terminal-subtitle">
          <span class="xca-terminal-sr-only">{{ subtitleLine }}</span>
          <span class="xca-typewriter__text xca-terminal-subtitle__text" aria-hidden="true">
            <span
              v-for="(letter, index) in subtitleLetters"
              :key="index"
              class="xca-typewriter__letter xca-terminal-subtitle__letter"
              :class="{
                'xca-typewriter__letter--visible': index < subtitleVisibleLetters,
                'xca-typewriter__letter--cursor':
                  !subtitleSettled && index === Math.max(0, subtitleVisibleLetters - 1),
                'xca-typewriter__letter--cursor-before':
                  subtitleVisibleLetters === 0 && index === 0,
                'xca-terminal-subtitle__letter--punctuation': /[，,。.!！?？;；:：]/u.test(letter),
              }"
              >{{
                letter
              }}</span
            >
            <span
              class="xca-typewriter__caret xca-terminal-subtitle__caret"
              :class="{
                'xca-typewriter__caret--hidden':
                  subtitleSettled || (subtitleVisibleLetters === 0 && subtitlePaused),
                'xca-typewriter__caret--paused': subtitlePaused,
                'xca-typewriter__caret--ready': subtitleCursorReady,
              }"
              aria-hidden="true"
            />
          </span>
        </span>
      </p>
    </div>
    <ContextMenuHost :menu="terminalMenu" />
    <ContextMenuHost :menu="titleMenu" />
    <section
      :aria-label="t('terminal.label')"
      class="xca-terminal-anchor"
      :ref="bindTerminalRegion"
      @pointerdown="engageTerminal"
      @keydown="onTerminalKeydown"
      @input="engageTerminal"
    >
      <TerminalHost
        :ref="bindTerminal"
        :session="session"
        :intro="phase !== 'ready'"
        :intro-stage="phase"
        :projected="introScene === 'spatial' && !revealing"
        :boot-lines="bootLines"
        :boot-progress="bootProgress"
        :banner-rows-visible="bannerRowsVisible"
        :banner-caption-lines="bannerCaptionLines"
        :expanded="expanded"
        :engaged="terminalEngaged"
        @skip="skipIntro"
        @expand="toggleExpanded"
      />
    </section>
  </section>
</template>
