<script setup lang="ts">
import { UiButton, UiDialog, UiIconButton, UiNotice } from "@neoverse-ui/vue";
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { parsePulseQR } from "~/features/activity/participation";
import type { MessageKey } from "~/i18n";

const props = defineProps<{ slug?: string; dialog?: boolean }>();
const emit = defineEmits<{ scanned: [slug: string, token: string]; close: [] }>();
const { t } = useSiteLocale();
const video = ref<HTMLVideoElement>();
const picker = ref<HTMLInputElement>();
const mode = ref<"starting" | "camera" | "image">();
const cameraOpen = computed(() => mode.value === "starting" || mode.value === "camera");
const error = ref<MessageKey>();
let stream: MediaStream | undefined;
let timeout: number | undefined;
let attempt = 0;

function stop() {
  attempt++;
  window.clearTimeout(timeout);
  for (const track of stream?.getTracks() ?? []) track.stop();
  if (video.value) video.value.srcObject = null;
  stream = undefined;
  mode.value = undefined;
  error.value = undefined;
}

function close() {
  stop();
  emit("close");
}

function pickImage() {
  stop();
  picker.value?.click();
}

async function decoder() {
  const { default: jsQR } = await import("jsqr");
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas unavailable");
  return (source: HTMLVideoElement | ImageBitmap, width: number, height: number) => {
    // Match the square preview's centered object-fit crop. Keep selected photos intact.
    // 相机只读取正方形预览内的画面，所选图片则保留全幅。
    const side = source instanceof HTMLVideoElement ? Math.min(width, height) : undefined;
    const sw = side ?? width;
    const sh = side ?? height;
    const scale = Math.min(1, 960 / Math.max(sw, sh));
    const w = Math.round(sw * scale);
    const h = Math.round(sh * scale);
    if (!w || !h) return;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.drawImage(source, (width - sw) / 2, (height - sh) / 2, sw, sh, 0, 0, w, h);
    return jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: "dontInvert" })?.data;
  };
}

function accept(value: string) {
  const result = parsePulseQR(value, window.location.origin);
  if (result && (!props.slug || props.slug === result.slug)) {
    stop();
    emit("scanned", result.slug, result.token);
    return;
  }
  if (mode.value === "image") stop();
  error.value = result ? "activity.scan.wrongActivity" : "activity.scan.invalid";
}

async function start() {
  if (!navigator.mediaDevices?.getUserMedia) {
    error.value = "activity.scan.unavailable";
    return;
  }
  const current = ++attempt;
  mode.value = "starting";
  error.value = undefined;
  try {
    const camera = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
      audio: false,
    });
    // A permission prompt can outlive the dialog, tab visibility or account.
    // 授权返回时，弹窗可能已关闭、页面可能已隐藏或账户已经切换。
    if (current !== attempt) {
      for (const track of camera.getTracks()) track.stop();
      return;
    }
    stream = camera;
    await nextTick();
    const preview = video.value;
    if (current !== attempt) return;
    if (!preview) throw new Error("Camera preview unavailable");
    preview.srcObject = camera;
    const [decode] = await Promise.all([decoder(), preview.play()]);
    if (current !== attempt) return;
    mode.value = "camera";
    const readFrame = () => {
      if (current !== attempt) return;
      if (!camera.active) {
        stop();
        error.value = "activity.scan.cameraError";
        return;
      }
      if (preview.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        const value = decode(preview, preview.videoWidth, preview.videoHeight);
        if (value) accept(value);
      }
      if (current === attempt) timeout = window.setTimeout(readFrame, 180);
    };
    readFrame();
  } catch (cause) {
    if (current !== attempt) return;
    stop();
    error.value =
      cause instanceof DOMException && cause.name === "NotAllowedError"
        ? "activity.scan.denied"
        : "activity.scan.cameraError";
  }
}

async function readFile(event: Event) {
  const input = event.currentTarget as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  input.value = "";
  stop();
  mode.value = "image";
  const current = attempt;
  let bitmap: ImageBitmap | undefined;
  try {
    bitmap = await createImageBitmap(file);
    const decode = await decoder();
    if (current !== attempt) return;
    accept(decode(bitmap, bitmap.width, bitmap.height) ?? "");
  } catch {
    if (current !== attempt) return;
    stop();
    error.value = "activity.scan.imageError";
  } finally {
    bitmap?.close();
  }
}

function onVisibility() {
  if (document.hidden && cameraOpen.value) stop();
}
onMounted(() => document.addEventListener("visibilitychange", onVisibility));
onBeforeUnmount(() => {
  document.removeEventListener("visibilitychange", onVisibility);
  stop();
});
</script>

<template>
  <input
    ref="picker"
    type="file"
    hidden
    accept="image/*"
    data-testid="pulse-image"
    @change="readFile"
  >
  <component
    :is="dialog || cameraOpen ? UiDialog : 'div'"
    v-bind="dialog || cameraOpen ? { open: true, title: t('activity.scan.title'), size: 'sm' } : {}"
    class="pulse-scanner"
    @update:open="close"
  >
    <div class="pulse-scan-content" :class="{ 'pulse-scan-live': cameraOpen }">
      <div v-if="cameraOpen" class="pulse-viewfinder" :aria-busy="mode === 'starting'">
        <video ref="video" playsinline muted :aria-label="t('activity.scan.aim')" />
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <path
            d="M14 3H6Q3 3 3 6V14M86 3H94Q97 3 97 6V14M3 86V94Q3 97 6 97H14M97 86V94Q97 97 94 97H86"
          />
        </svg>
      </div>
      <div class="pulse-scan-controls">
        <p v-if="cameraOpen" role="status">
          {{ t(error ?? (mode === "starting" ? "activity.scan.starting" : "activity.scan.aim")) }}
        </p>
        <p v-else class="activity-muted">{{ t("activity.scan.privacy") }}</p>
        <UiNotice v-if="error && !cameraOpen" role="alert" variant="warning">{{
          t(error)
        }}</UiNotice>
        <div class="pulse-scan-actions">
          <UiButton v-if="cameraOpen" variant="secondary" @click="stop">
            {{ t("activity.scan.stop") }}
          </UiButton>
          <UiButton v-else :disabled="!!mode" data-testid="pulse-camera" @click="start">
            <template #leading><SiteIcon name="scan" /></template>
            {{ t("activity.scan.camera") }}
          </UiButton>
          <UiButton variant="secondary" :loading="mode === 'image'" @click="pickImage">
            {{ t("activity.scan.image") }}
          </UiButton>
        </div>
      </div>
    </div>
    <template v-if="dialog || cameraOpen" #footer>
      <UiIconButton variant="ghost" :label="t('activity.scan.close')" @click="close">
        <SiteIcon name="close" />
      </UiIconButton>
    </template>
  </component>
</template>

<style scoped>
:global(.pulse-scanner .ui-dialog__header) {
  min-block-size: 1.75rem;
  align-items: center;
  padding-inline-end: 2.75rem;
  margin-block-end: var(--neoverse-space-2);
}
:global(.pulse-scanner .ui-dialog__footer) {
  position: absolute;
  inset-block-start: calc(var(--neoverse-dialog-padding) - 0.5rem);
  inset-inline-end: calc(var(--neoverse-dialog-padding) - 0.5rem);
  margin: 0;
}
:global(.pulse-scanner button) {
  min-block-size: 2.75rem;
  min-inline-size: 2.75rem;
}
.pulse-scan-content,
.pulse-scan-controls {
  display: grid;
  gap: var(--neoverse-space-3);
  align-items: center;
}
.pulse-scan-controls p {
  margin: 0;
  line-height: 1.5;
  text-wrap: balance;
}
.pulse-scan-live .pulse-scan-controls {
  text-align: center;
}
.pulse-scan-actions {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 8.5rem), 1fr));
  gap: var(--neoverse-space-2);
}
.pulse-viewfinder {
  position: relative;
  justify-self: center;
  inline-size: min(100%, 50dvh, 24rem);
  aspect-ratio: 1;
  overflow: hidden;
  border-radius: var(--neoverse-radius-lg);
  background: var(--neoverse-color-black);
}
.pulse-viewfinder :is(video, svg) {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.pulse-viewfinder svg {
  fill: none;
  stroke: var(--neoverse-color-white);
  stroke-linecap: round;
  filter: drop-shadow(0 1px 2px var(--neoverse-color-black));
  pointer-events: none;
}
@media (max-width: 38rem), (max-height: 30rem) {
  :global(.ui-dialog.pulse-scanner) {
    --neoverse-dialog-padding: var(--neoverse-space-4);
  }
}
@media (orientation: landscape) and (max-height: 30rem) {
  :global(.ui-dialog.pulse-scanner:has(.pulse-scan-live)) {
    --neoverse-dialog-inline-size: 36rem;
  }
  .pulse-scan-live {
    grid-template-columns: minmax(0, 1fr) minmax(10rem, 1fr);
  }
  .pulse-viewfinder {
    inline-size: min(100%, 100dvh - 8rem);
  }
}
</style>
