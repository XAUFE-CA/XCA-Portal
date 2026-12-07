<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { SITE } from "~/config/site";
import { HERO_TYPING } from "~/features/intro/core/timing";
import { INTRO_READING_UNIT_MS } from "~/utils/motion";
import HeroParticleWordmark from "./HeroParticleWordmark.vue";
import { useTypewriterCursor } from "./useTypewriterCursor";

const props = defineProps<{
  active: boolean;
  firstEntry: boolean;
}>();
const emit = defineEmits<{ settled: [] }>();
const { t } = useSiteLocale();
const welcome = computed(() => t("home.heroWelcome"));
const wordmark = SITE.brand.portalName;
const welcomeElement = ref<HTMLElement | null>(null);
const welcomeLetters = computed(() =>
  Array.from(welcome.value, (letter, index) => ({ letter, index })),
);
const welcomeVisible = ref(welcomeLetters.value.length);
const welcomePaused = ref(true);
const welcomeCursorReady = useTypewriterCursor(welcomeElement, welcome, welcomeVisible);
type TitlePhase = "waiting" | "welcome" | "forming" | "settled";
// SSR and return visits start with the finished wordmark, not the intro copy.
// 服务端首屏与返回首页直接显示完成态字标，不先渲染开场文案。
const phase = ref<TitlePhase>("settled");
const showingWelcome = computed(() => phase.value === "welcome" || phase.value === "forming");
const reduced = ref(false);
let motion: MediaQueryList | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let announced = false;

function stopTimer() {
  clearTimeout(timer);
  timer = undefined;
}

function schedule(callback: () => void, factor: number) {
  stopTimer();
  timer = setTimeout(callback, INTRO_READING_UNIT_MS * factor);
}

function beginForming() {
  phase.value = "forming";
  welcomePaused.value = true;
}

function settle() {
  stopTimer();
  welcomePaused.value = true;
  phase.value = "settled";
  welcomeVisible.value = welcomeLetters.value.length;
  if (announced) return;
  announced = true;
  emit("settled");
}

function typeNext() {
  welcomePaused.value = false;
  welcomeVisible.value += 1;
  if (welcomeVisible.value >= welcomeLetters.value.length) {
    welcomePaused.value = true;
    schedule(beginForming, HERO_TYPING.welcomeHold);
    return;
  }
  schedule(typeNext, HERO_TYPING.welcomeLetter);
}

function start() {
  stopTimer();
  announced = false;
  if (!props.active) {
    phase.value = "waiting";
    return;
  }
  if (!props.firstEntry || reduced.value) {
    settle();
    return;
  }
  phase.value = "welcome";
  welcomeVisible.value = 0;
  welcomePaused.value = false;
  schedule(typeNext, HERO_TYPING.welcomeLetter);
}

function onMotionChange() {
  reduced.value = motion?.matches ?? false;
  if (reduced.value && props.active) settle();
}

watch(
  () => props.active,
  () => start(),
);
watch(welcome, () => {
  if (phase.value === "welcome") start();
});

onMounted(() => {
  motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  motion.addEventListener("change", onMotionChange);
  reduced.value = motion.matches;
  if (props.active) start();
});
onBeforeUnmount(() => {
  stopTimer();
  motion?.removeEventListener("change", onMotionChange);
});
</script>

<template>
  <h1
    id="xca-terminal-title"
    class="xca-terminal-title"
    :data-title-phase="phase"
    :aria-label="showingWelcome ? welcome : wordmark"
  >
    <span class="xca-terminal-sr-only">{{ showingWelcome ? welcome : wordmark }}</span>
    <span ref="welcomeElement" class="xca-terminal-title__welcome" aria-hidden="true">
      <span class="xca-terminal-title__welcome-sizing">{{ welcome }}</span>
      <span v-if="showingWelcome" class="xca-typewriter__text xca-terminal-title__welcome-text">
        <span
          v-for="{ letter, index } in welcomeLetters"
          :key="index"
          class="xca-typewriter__letter"
          :class="{
            'xca-typewriter__letter--visible': index < welcomeVisible,
            'xca-typewriter__letter--cursor':
              phase === 'welcome' && index === Math.max(0, welcomeVisible - 1),
            'xca-typewriter__letter--cursor-before': welcomeVisible === 0 && index === 0,
          }"
          >{{
            letter
          }}</span
        >
        <span
          class="xca-typewriter__caret xca-terminal-title__welcome-caret"
          :class="{
            'xca-typewriter__caret--hidden':
              phase !== 'welcome' || (welcomeVisible === 0 && welcomePaused),
            'xca-typewriter__caret--paused': welcomePaused,
            'xca-typewriter__caret--ready': welcomeCursorReady,
          }"
          aria-hidden="true"
        />
      </span>
    </span>
    <span class="xca-terminal-title__wordmark" aria-hidden="true">
      <span class="xca-terminal-title__wordmark-ink">{{ wordmark }}</span>
      <HeroParticleWordmark v-if="phase === 'forming'" :text="wordmark" @complete="settle" />
    </span>
  </h1>
</template>

<style scoped>
.xca-terminal-title {
  display: grid;
  justify-items: center;
}
.xca-terminal-title__welcome,
.xca-terminal-title__wordmark {
  grid-area: 1 / 1;
  align-self: center;
}
.xca-terminal-title__welcome {
  position: relative;
  display: grid;
  place-items: center;
  white-space: pre-wrap;
}
.xca-terminal-title__welcome-sizing {
  grid-area: 1 / 1;
  visibility: hidden;
}
.xca-terminal-title__welcome-text {
  grid-area: 1 / 1;
  position: relative;
  white-space: pre-wrap;
}
.xca-terminal-title[data-title-phase="forming"] .xca-terminal-title__welcome {
  opacity: 0;
  transform: translateY(-0.22em);
  filter: blur(0.2em);
  pointer-events: none;
  transition:
    opacity var(--neoverse-motion-duration-expressive) var(--neoverse-motion-easing-standard),
    transform var(--neoverse-motion-duration-expressive) var(--neoverse-motion-easing-emphasized),
    filter var(--neoverse-motion-duration-expressive) var(--neoverse-motion-easing-standard);
}
.xca-terminal-title__wordmark {
  --xca-wordmark-step: 3px;
  --xca-wordmark-bleed: 24px;
  position: relative;
  color: var(--neoverse-color-text-primary);
  white-space: nowrap;
  font-size: min(12vw, calc(2.5rem + 2.2vw), 4.8rem);
  font-weight: var(--neoverse-typography-display-lg-weight);
  letter-spacing: var(--neoverse-typography-display-lg-letter-spacing);
  line-height: var(--neoverse-typography-display-lg-line-height);
}
.xca-terminal-title:is([data-title-phase="waiting"], [data-title-phase="welcome"])
  .xca-terminal-title__wordmark-ink {
  visibility: hidden;
}
.xca-terminal-title[data-title-phase="forming"] .xca-terminal-title__wordmark-ink {
  opacity: var(--xca-wordmark-merge, 0);
}
@supports (background-clip: text) {
  .xca-terminal-title__wordmark-ink {
    display: block;
    /* Negative tracking ends the advance before the last glyph's right overhang, and the default
       padding box would shave that overhang from the clipped gradient. Extend the paint box without
       moving the wordmark by cancelling the padding with a negative margin.
       负字距使末字形右缘越过排字盒，默认内边距盒会把渐变裁掉这一截；用负外边距抵消内边距，
       扩大绘制盒而不移动字标。 */
    padding-inline-end: max(0px, calc(-1 * var(--neoverse-typography-display-lg-letter-spacing)));
    margin-inline-end: min(0px, var(--neoverse-typography-display-lg-letter-spacing));
    color: transparent;
    background-image: linear-gradient(
      176deg,
      var(--neoverse-color-text-primary) 28%,
      color-mix(
        in srgb,
        var(--neoverse-color-text-primary) 74%,
        var(--neoverse-color-text-secondary)
      )
    );
    background-clip: text;
  }
}
@media (max-width: 38rem) {
  .xca-terminal-title__wordmark {
    --xca-wordmark-step: 2px;
    --xca-wordmark-bleed: 14px;
  }
}
@media (forced-colors: active) {
  .xca-terminal-title__wordmark-ink {
    color: CanvasText;
    background: none;
  }
}
</style>
