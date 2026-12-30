<script setup lang="ts">
import { UiSurface } from "@neoverse-ui/vue";
import { computed } from "vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import CoverImage from "~/features/media/CoverImage.vue";
import { isUUID } from "~/utils/uuid";
import type { ExhibitionProject } from "./projects";

const props = defineProps<{
  project: Pick<ExhibitionProject, "name" | "thumbnail" | "thumbnailImage">;
  preview?: boolean;
  lazy?: boolean;
  full?: boolean;
}>();
const emit = defineEmits<{ available: [ready: boolean] }>();
const { t } = useSiteLocale();
const src = computed(() => {
  const { thumbnailImage, thumbnail } = props.project;
  if (thumbnailImage) {
    return isUUID(thumbnailImage.image_id) &&
      thumbnailImage.url === `/api/v1/media/images/${thumbnailImage.image_id}`
      ? thumbnailImage.url
      : undefined;
  }
  if (thumbnail?.startsWith("blob:")) return thumbnail;
  return thumbnail &&
    /^\/vibe-thumbnails\/[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp|avif|svg)$/.test(thumbnail)
    ? thumbnail
    : undefined;
});
</script>

<template>
  <CoverImage
    v-if="project.thumbnailImage || project.thumbnail"
    class="project-thumbnail"
    :src="src"
    :alt="preview ? t('vibe.thumbnail') : t('vibe.coverFor', { name: project.name })"
    :unavailable="t('vibe.coverUnavailable')"
    :retry-label="full ? t('vibe.retry') : undefined"
    :lazy="lazy"
    :full="full"
    @available="emit('available', $event)"
  />
  <UiSurface v-else as="span" class="project-thumbnail" surface="auto" aria-hidden="true">
    <SiteIcon class="project-thumbnail__icon" name="submissions" />
  </UiSurface>
</template>

<style scoped>
.project-thumbnail:not(.cover-image) {
  display: grid;
  place-items: center;
  inline-size: 100%;
  aspect-ratio: var(--cover-ratio, 16 / 9);
  border-radius: var(--neoverse-radius-md);
}

.project-thumbnail__icon {
  inline-size: var(--neoverse-space-9);
  block-size: var(--neoverse-space-9);
  color: var(--neoverse-color-text-secondary);
}
</style>
