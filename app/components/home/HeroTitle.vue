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
  engaged: boolean;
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
type TitlePhase = "welcome" | "forming" | "settled";
const phase = ref<TitlePhase>("welcome");
const particleFailed = ref(false);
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
  if (phase.value === "settled") return;
  stopTimer();
  welcomePaused.value = true;
  phase.value = "settled";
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
  particleFailed.value = false;
  phase.value = "welcome";
  if (!props.active) {
    welcomeVisible.value = 0;
    welcomePaused.value = true;
    return;
  }
  if (!props.firstEntry || props.engaged || reduced.value) {
    welcomeVisible.value = welcomeLetters.value.length;
    welcomePaused.value = true;
    beginForming();
    settle();
    return;
  }
  welcomeVisible.value = 0;
  welcomePaused.value = false;
  schedule(typeNext, HERO_TYPING.welcomeLetter);
}

function onMotionChange() {
  reduced.value = motion?.matches ?? false;
  if (reduced.value && props.active) {
    beginForming();
    settle();
  }
}

watch(
  () => props.active,
  () => start(),
);
watch(
  () => props.engaged,
  (engaged) => {
    if (engaged && props.active) settle();
  },
);
watch(welcome, () => {
  if (phase.value === "welcome" && props.active && !reduced.value && !props.engaged) start();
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
    :aria-label="phase === 'settled' ? wordmark : welcome"
  >
    <span class="xca-terminal-sr-only">{{ phase === "settled" ? wordmark : welcome }}</span>
    <span ref="welcomeElement" class="xca-terminal-title__welcome" aria-hidden="true">
      <span class="xca-terminal-title__welcome-sizing">{{ welcome }}</span>
      <span class="xca-typewriter__text xca-terminal-title__welcome-text">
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
      <span class="xca-terminal-title__wordmark-sizer">{{ wordmark }}</span>
      <span
        class="xca-terminal-title__wordmark-fallback"
        :class="{ 'xca-terminal-title__wordmark-fallback--visible': particleFailed }"
        >{{
          wordmark
        }}</span
      >
      <HeroParticleWordmark
        v-if="phase !== 'welcome'"
        :text="wordmark"
        :instant="phase === 'settled'"
        @unavailable="particleFailed = true"
        @complete="settle"
      />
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
  transition:
    opacity var(--neoverse-motion-duration-expressive) var(--neoverse-motion-easing-standard),
    transform var(--neoverse-motion-duration-expressive) var(--neoverse-motion-easing-emphasized),
    filter var(--neoverse-motion-duration-expressive) var(--neoverse-motion-easing-standard);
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
.xca-terminal-title[data-title-phase="forming"] .xca-terminal-title__welcome,
.xca-terminal-title[data-title-phase="settled"] .xca-terminal-title__welcome {
  opacity: 0;
  transform: translateY(-0.22em);
  filter: blur(0.2em);
  pointer-events: none;
}
.xca-terminal-title__wordmark {
  position: relative;
  display: grid;
  place-items: center;
  transform: translateY(0.42em);
  transition: transform var(--neoverse-motion-duration-expressive)
    var(--neoverse-motion-easing-emphasized);
}
.xca-terminal-title[data-title-phase="settled"] .xca-terminal-title__wordmark {
  transform: translateY(0);
}
.xca-terminal-title__wordmark-sizer,
.xca-terminal-title__wordmark-fallback {
  grid-area: 1 / 1;
  white-space: nowrap;
  font-size: var(--neoverse-typography-display-lg-size);
  font-weight: var(--neoverse-typography-display-lg-weight);
  letter-spacing: var(--neoverse-typography-display-lg-letter-spacing);
  line-height: var(--neoverse-typography-display-lg-line-height);
}
.xca-terminal-title__wordmark-sizer {
  visibility: hidden;
}
.xca-terminal-title__wordmark-fallback {
  opacity: 0;
}
.xca-terminal-title__wordmark-fallback--visible {
  opacity: 1;
}
</style>
