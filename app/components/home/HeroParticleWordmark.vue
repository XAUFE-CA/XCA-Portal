<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useSiteTheme } from "~/composables/useSiteTheme";
import {
  createTitleParticles,
  particleDuration,
  particlePosition,
  sampleTextTargets,
  type TitleParticle,
} from "./particle-title";

const props = defineProps<{
  text: string;
  instant: boolean;
}>();
const emit = defineEmits<{ complete: []; unavailable: [] }>();
const canvas = ref<HTMLCanvasElement | null>(null);
const { theme } = useSiteTheme();
let context: CanvasRenderingContext2D | null = null;
let particles: TitleParticle[] = [];
let fill: CanvasGradient | string = "currentColor";
let glowFill: CanvasGradient | string = "transparent";
let width = 0;
let height = 0;
let total = 0;
let frame = 0;
let startedAt = 0;
let finished = false;
let disposed = false;
let observer: ResizeObserver | undefined;
let lastWidth = 0;
let lastHeight = 0;

function resolveColor(expression: string, fallback: string): string {
  const probe = document.createElement("span");
  probe.style.cssText = "position:absolute;visibility:hidden;pointer-events:none";
  probe.style.color = expression;
  document.body.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color && color !== "rgba(0, 0, 0, 0)" ? color : fallback;
}

function buildFill() {
  if (!context || width <= 0 || height <= 0) {
    fill = "currentColor";
    glowFill = "transparent";
    return;
  }
  const root = getComputedStyle(document.documentElement);
  const primary = root.getPropertyValue("--neoverse-color-accent-primary").trim();
  const secondary = root.getPropertyValue("--neoverse-color-accent-secondary").trim();
  // Mirror the terminal banner gradient: blue mixed with white into mint mixed with white.
  // 复刻终端字标的渐变：蓝色混白过渡到薄荷绿混白。
  const start = resolveColor(
    "color-mix(in srgb, var(--neoverse-color-accent-primary) 65%, var(--neoverse-color-white))",
    primary,
  );
  const end = resolveColor(
    "color-mix(in srgb, var(--neoverse-color-accent-secondary) 75%, var(--neoverse-color-white))",
    secondary,
  );
  const glowStart = resolveColor(
    "color-mix(in srgb, var(--neoverse-color-accent-primary) 40%, transparent)",
    "transparent",
  );
  const glowEnd = resolveColor(
    "color-mix(in srgb, var(--neoverse-color-accent-secondary) 25%, transparent)",
    "transparent",
  );
  const gradient = context.createLinearGradient(0, 0, width, 0);
  gradient.addColorStop(0, start);
  gradient.addColorStop(1, end);
  fill = gradient;
  const glow = context.createLinearGradient(0, 0, width, 0);
  glow.addColorStop(0, glowStart);
  glow.addColorStop(1, glowEnd);
  glowFill = glow;
}

function paint(elapsed: number) {
  if (!context) return;
  context.clearRect(0, 0, width, height);
  for (const particle of particles) {
    const point = particlePosition(particle, elapsed);
    if (point.alpha <= 0) continue;
    const half = particle.size / 2;
    context.globalAlpha = point.alpha * 0.2;
    context.fillStyle = glowFill;
    context.fillRect(
      point.x - half * 1.8,
      point.y - half * 1.8,
      particle.size * 1.8,
      particle.size * 1.8,
    );
    context.globalAlpha = point.alpha;
    context.fillStyle = fill;
    context.fillRect(point.x - half, point.y - half, particle.size, particle.size);
  }
  context.globalAlpha = 1;
}

function buildParticles(): boolean {
  const node = canvas.value;
  const host = node?.parentElement;
  if (!node || !host || !context) return false;
  const box = host.getBoundingClientRect();
  if (box.width < 1 || box.height < 1) return false;
  const sizer = host.querySelector<HTMLElement>(".xca-terminal-title__wordmark-sizer");
  if (!sizer) return false;
  width = box.width;
  height = box.height;
  lastWidth = width;
  lastHeight = height;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  node.width = Math.round(width * ratio);
  node.height = Math.round(height * ratio);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  const style = getComputedStyle(sizer);
  const sample = document.createElement("canvas");
  sample.width = Math.ceil(width);
  sample.height = Math.ceil(height);
  const sampleContext = sample.getContext("2d", { willReadFrequently: true });
  if (!sampleContext) return false;
  sampleContext.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  // Canvas letter spacing exists in current Chromium and is ignored by older engines.
  // 当前 Chromium 支持画布字距，较旧的引擎会忽略该属性。
  if ("letterSpacing" in sampleContext) {
    const spacing = style.letterSpacing === "normal" ? "0px" : style.letterSpacing;
    (sampleContext as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = spacing;
  }
  sampleContext.textAlign = "center";
  sampleContext.textBaseline = "middle";
  sampleContext.fillStyle = "#fff";
  sampleContext.fillText(props.text, width / 2, height / 2);
  const image = sampleContext.getImageData(0, 0, sample.width, sample.height);
  const fontSize = Number.parseFloat(style.fontSize) || 32;
  const textWidth = Math.max(1, sampleContext.measureText(props.text).width);
  const gap = Math.min(4, Math.max(2, Math.round(Math.sqrt((textWidth * fontSize) / 4200))));
  const targets = sampleTextTargets(image.data, sample.width, sample.height, gap);
  particles = createTitleParticles(targets, width, height);
  buildFill();
  total = particleDuration(particles) + 0.08;
  return particles.length > 0;
}

function finish() {
  if (finished) return;
  finished = true;
  cancelAnimationFrame(frame);
  frame = 0;
  paint(total);
  emit("complete");
}

function step(now: number) {
  if (disposed) return;
  const elapsed = (now - startedAt) / 1000;
  paint(elapsed);
  if (elapsed >= total) {
    finish();
    return;
  }
  frame = requestAnimationFrame(step);
}

function start() {
  finished = false;
  cancelAnimationFrame(frame);
  startedAt = performance.now();
  frame = requestAnimationFrame(step);
}

function rebuild(instant: boolean) {
  cancelAnimationFrame(frame);
  frame = 0;
  finished = false;
  if (!buildParticles()) {
    emit("unavailable");
    emit("complete");
    return;
  }
  if (instant) finish();
  else start();
}

function resize() {
  const host = canvas.value?.parentElement;
  if (!host) return;
  const box = host.getBoundingClientRect();
  if (Math.abs(box.width - lastWidth) < 1 && Math.abs(box.height - lastHeight) < 1) return;
  rebuild(finished || props.instant);
}

watch(
  () => props.instant,
  (instant) => {
    if (instant) finish();
  },
);
watch(
  () => props.text,
  () => rebuild(props.instant),
);
watch(theme, () => {
  buildFill();
  paint(finished ? total : (performance.now() - startedAt) / 1000);
});

onMounted(() => {
  context = canvas.value?.getContext("2d") ?? null;
  if (!context) {
    emit("unavailable");
    emit("complete");
    return;
  }
  const host = canvas.value?.parentElement;
  if (host) {
    observer = new ResizeObserver(resize);
    observer.observe(host);
  }
  void document.fonts.ready.then(() => {
    if (!disposed) rebuild(props.instant);
  });
});
onBeforeUnmount(() => {
  disposed = true;
  cancelAnimationFrame(frame);
  observer?.disconnect();
});
</script>

<template>
  <canvas ref="canvas" class="xca-terminal-title__particles" aria-hidden="true" />
</template>

<style scoped>
.xca-terminal-title__particles {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
</style>
