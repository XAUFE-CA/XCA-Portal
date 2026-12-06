import { computed, onBeforeUnmount, onMounted, type Ref, ref, watch } from "vue";
import heroSubtitles from "~/data/hero-subtitles.json";
import { SubtitleTypist } from "./subtitle-typist";
import { useTypewriterCursor } from "./useTypewriterCursor";

interface HeroSubtitleOptions {
  active: Ref<boolean>;
  engaged: Ref<boolean>;
}

/**
 * Expose the hero subtitle rotation and the rendered state consumed by the template.
 * 公开首页副标题轮播及模板消费的渲染状态。
 */
export function useHeroSubtitle({ active, engaged }: HeroSubtitleOptions) {
  const { locale } = useSiteLocale();
  // The data file is the single source for every subtitle candidate.
  // 数据文件是全部副标题候选文案的唯一来源。
  const variants = computed(() =>
    heroSubtitles[locale.value].map((line) => line.trim()).filter(Boolean),
  );
  const line = ref(variants.value[0] ?? "");
  const letters = computed(() => Array.from(line.value, (letter, index) => ({ letter, index })));
  const visible = ref(letters.value.length);
  const paused = ref(true);
  const root = ref<HTMLElement | null>(null);
  const cursorReady = useTypewriterCursor(root, line, visible);
  // A settled subtitle keeps the complete line and drops the caret while the terminal is in use.
  // 终端使用期间，落定的副标题保留整行并隐藏光标。
  const settled = computed(() => engaged.value && visible.value >= letters.value.length);
  let motionPreference: MediaQueryList | undefined;
  const typist = new SubtitleTypist({
    line,
    visible,
    paused,
    variants,
    active,
    engaged,
    reduced: () => motionPreference?.matches ?? false,
  });

  watch(active, typist.restart, { immediate: true });
  watch(engaged, (value) => (value ? typist.engage() : typist.release()));
  watch(locale, typist.reset);
  onMounted(() => {
    motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
    motionPreference.addEventListener("change", typist.restart);
    if (motionPreference.matches && active.value) visible.value = letters.value.length;
  });
  onBeforeUnmount(() => {
    motionPreference?.removeEventListener("change", typist.restart);
    typist.dispose();
  });

  return {
    variants,
    line,
    letters,
    visible,
    paused,
    cursorReady,
    settled,
    root,
    engage: typist.engage,
    release: typist.release,
  };
}
