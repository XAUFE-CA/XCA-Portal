<script setup lang="ts">
import {
  type SliderValue,
  UiButton,
  UiFileUpload,
  UiImagePreview,
  UiNotice,
  UiSlider,
} from "@neoverse-ui/vue";
import { computed, onMounted, onScopeDispose, ref, shallowRef, useTemplateRef, watch } from "vue";
import CoverImage from "./CoverImage.vue";
import CoverSkeleton from "./CoverSkeleton.vue";
import {
  type CoverPurpose,
  type Crop,
  center,
  coverFrame,
  decodeCover,
  drawCover,
  encodeCover,
} from "./cover-crop";
import { CoverError, maxCoverMiB } from "./cover-header";

const props = defineProps<{
  purpose: CoverPurpose;
  disabled?: boolean;
  current?: string;
  modelValue?: File;
  blocked?: boolean;
}>();
const emit = defineEmits<{
  "update:modelValue": [file: File | undefined];
  "update:blocked": [blocked: boolean];
  preview: [url?: string];
  processing: [pending: boolean];
  remove: [];
}>();
const { t } = useSiteLocale();
const gallery = computed(() => props.purpose === "gallery-thumbnail");
const cover = computed(() => t(gallery.value ? "media.gallery" : "media.activity"));
const canvas = ref<HTMLCanvasElement>();
const thumbnail = useTemplateRef<InstanceType<typeof CoverImage>>("thumbnail");
const previewOpen = ref<boolean>();
const url = ref<string>();
const image = shallowRef<ImageBitmap>();
const crop = shallowRef<Crop>(center);
type Issue = CoverError["key"] | "media.single" | "media.interrupted";
const issue = ref<Issue>();
const pending = ref(false);
watch(pending, (value) => emit("processing", value));
const source = computed(() => {
  if (pending.value || issue.value) return;
  if (url.value) return url.value;
  if (props.current?.startsWith("/") && !/^\/[\s/\\]/.test(props.current)) return props.current;
});
const choose = computed(() =>
  t(source.value || image.value ? "media.replace" : "media.choose", { cover: cover.value }),
);
const frame = computed(() => {
  const bitmap = image.value;
  if (bitmap) return coverFrame(bitmap.width, bitmap.height, crop.value, props.purpose);
});
const controls = computed(() => {
  const bitmap = image.value;
  const rect = frame.value;
  if (!bitmap || !rect) return [];
  return [
    {
      key: "zoom",
      label: t("media.zoom"),
      min: 100,
      max: rect.maxZoom,
      active: rect.maxZoom > 100,
    },
    { key: "x", label: t("media.horizontal"), min: 0, max: 100, active: rect.w < bitmap.width },
    { key: "y", label: t("media.vertical"), min: 0, max: 100, active: rect.h < bitmap.height },
  ] as const;
});

let output: File | undefined;
let opaque = false;
let task: AbortController | undefined;
let timer: number | undefined;

function cancel() {
  task?.abort();
  if (timer !== undefined) window.clearTimeout(timer);
  if (url.value) {
    URL.revokeObjectURL(url.value);
    url.value = undefined;
    emit("preview", undefined);
  }
  previewOpen.value = undefined;
}

function release() {
  cancel();
  image.value?.close();
  image.value = undefined;
  crop.value = center;
  if (canvas.value) canvas.value.width = 0;
}

function setOutput(file?: File) {
  output = file;
  if (file !== props.modelValue) emit("update:modelValue", file);
}

function clear(error?: Issue) {
  release();
  setOutput();
  pending.value = false;
  issue.value = error;
  emit("update:blocked", Boolean(error));
}

function begin() {
  task = new AbortController();
  pending.value = true;
  issue.value = undefined;
  emit("update:blocked", true);
  return task.signal;
}

function complete(file: File) {
  url.value = URL.createObjectURL(file);
  setOutput(file);
  emit("preview", url.value);
  pending.value = false;
  emit("update:blocked", false);
}

function render(signal: AbortSignal, delay: boolean) {
  const bitmap = image.value;
  const rect = frame.value;
  if (!bitmap || !rect || !canvas.value) return clear("media.encode");
  const failed = () => {
    if (!signal.aborted) clear("media.encode");
  };
  try {
    const context = drawCover(canvas.value, bitmap, rect);
    const encode = () => {
      encodeCover(context, bitmap, rect, signal, opaque)
        .then((file) => {
          if (!signal.aborted) complete(file);
        })
        .catch(failed);
    };
    if (delay) timer = window.setTimeout(encode, 150);
    else encode();
  } catch {
    failed();
  }
}

function adjust(next: Crop) {
  cancel();
  const signal = begin();
  setOutput();
  crop.value = next;
  render(signal, true);
}

function move(key: keyof Crop, value: SliderValue) {
  if (typeof value === "number" && value !== crop.value[key])
    adjust({ ...crop.value, [key]: value });
}

async function load(file: File, restore = false) {
  release();
  const signal = begin();
  setOutput(restore ? file : undefined);
  try {
    const decoded = await decodeCover(file, signal);
    if (signal.aborted) return decoded.close();
    image.value = decoded;
    opaque = file.type === "image/jpeg";
    if (restore) complete(file);
    else render(signal, false);
  } catch (error) {
    if (!signal.aborted) clear(error instanceof CoverError ? error.key : "media.decode");
  }
}

function select(files: FileList | File[]) {
  if (props.disabled || !files.length) return;
  const file = files[0];
  if (!file || files.length !== 1) return clear("media.single");
  void load(file);
}

function paste(event: ClipboardEvent) {
  const files = event.clipboardData?.files;
  if (props.disabled || !files?.length) return;
  event.preventDefault();
  select(files);
}

onMounted(() => {
  if (props.modelValue) void load(props.modelValue, true);
  else if (props.blocked) issue.value = "media.interrupted";
});
watch(
  () => props.modelValue,
  (file) => {
    if (file === output) return;
    if (file) void load(file, true);
    else clear();
  },
);
onScopeDispose(release);
defineExpose({ clear });
</script>

<template>
  <section class="cover-picker" :aria-label="cover" @paste="paste">
    <!-- Keep the picker single and validate a dropped batch as a whole, without accepting the first file alone. -->
    <!-- 点选只选一张，拖放时检查整批文件，不单独接受第一张。 -->
    <UiFileUpload
      :max-files="Number.MAX_SAFE_INTEGER"
      :disabled="disabled"
      :validation="issue ? 'error' : 'none'"
      :label="t('media.drop')"
      :description="t('media.formats', { size: maxCoverMiB })"
      :button-label="choose"
      :aria-label="choose"
      @select="select"
    />
    <UiNotice v-if="issue" variant="danger" role="alert">{{
      t(issue, { size: maxCoverMiB })
    }}</UiNotice>
    <div
      v-show="pending || source || image"
      class="cover-picker__stage"
      :class="{ 'cover-picker__stage--wide': gallery && (thumbnail?.ready || (image && !source)) }"
      :aria-busy="pending"
    >
      <canvas
        ref="canvas"
        v-show="image && (!source || !thumbnail?.ready)"
        aria-hidden="true"
      ></canvas>
      <CoverSkeleton v-if="pending && !image" />
      <CoverImage
        v-else-if="source"
        ref="thumbnail"
        :src="source"
        :alt="cover"
        :unavailable="t(gallery ? 'vibe.coverUnavailable' : 'activity.cover.unavailable')"
        :retry-label="t(gallery ? 'vibe.retry' : 'activity.retry')"
        full
      />
    </div>
    <p v-if="gallery && (source || image)" class="cover-picker__hint">{{ t("media.wide") }}</p>
    <template v-for="control in controls" :key="control.key">
      <UiSlider
        v-if="control.active"
        :model-value="crop[control.key]"
        :min="control.min"
        :max="control.max"
        :disabled="disabled"
        :label="control.label"
        :ariaValueText="`${crop[control.key]}%`"
        show-value
        @update:model-value="move(control.key, $event)"
      />
    </template>
    <div v-if="source || pending || issue" class="cover-picker__actions">
      <span v-if="pending" class="cover-picker__hint" role="status">{{
        t("media.processing")
      }}</span>
      <UiButton
        v-if="source"
        type="button"
        variant="secondary"
        size="sm"
        :disabled="!thumbnail?.ready"
        @click="previewOpen = true"
      >
        {{ t("media.preview") }}
      </UiButton>
      <UiButton
        v-if="controls.some((control) => control.active)"
        type="button"
        variant="ghost"
        size="sm"
        :disabled="disabled || crop === center"
        @click="adjust(center)"
      >
        {{ t("media.reset") }}
      </UiButton>
      <UiButton
        v-if="source"
        type="button"
        variant="ghost"
        size="sm"
        :disabled="disabled"
        @click="
          clear();
          emit('remove');
        "
      >
        {{ t("media.remove") }}
      </UiButton>
      <UiButton
        v-else
        type="button"
        variant="ghost"
        size="sm"
        :disabled="disabled"
        @click="clear()"
      >
        {{ t("media.clear") }}
      </UiButton>
    </div>
    <UiImagePreview
      v-if="source && previewOpen !== undefined"
      v-model:open="previewOpen"
      :src="source"
      :origin="thumbnail?.image"
      :alt="cover"
      :close-label="t('media.close')"
      :zoom-in-label="t('media.zoomIn')"
      :zoom-out-label="t('media.zoomOut')"
      :reset-label="t('media.resetZoom')"
      data-neoverse-glass-occluder="topmost"
    />
  </section>
</template>

<style scoped>
.cover-picker {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--neoverse-space-3);
  min-inline-size: 0;
  overflow-wrap: anywhere;
}

.cover-picker__stage {
  position: relative;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  border-radius: var(--neoverse-radius-md);
}

.cover-picker__stage :is(.cover-image, canvas) {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.cover-picker__stage--wide::before,
.cover-picker__stage--wide::after {
  content: "";
  position: absolute;
  z-index: 1;
  inset-inline: 0;
  box-sizing: border-box;
  block-size: calc(100% / 6);
  background: color-mix(in srgb, var(--neoverse-color-black) 35%, transparent);
  pointer-events: none;
}

.cover-picker__stage--wide::before {
  inset-block-start: 0;
  border-block-end: var(--neoverse-border-width-thin) dashed var(--neoverse-color-white);
}

.cover-picker__stage--wide::after {
  inset-block-end: 0;
  border-block-start: var(--neoverse-border-width-thin) dashed var(--neoverse-color-white);
}

.cover-picker__hint {
  font-size: var(--neoverse-font-size-sm);
  color: var(--neoverse-color-text-secondary);
}

.cover-picker__actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--neoverse-space-2);
}
</style>
