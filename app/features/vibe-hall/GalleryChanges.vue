<script setup lang="ts">
import { computed } from "vue";
import type { GalleryProject } from "./gallery";
import ProjectThumbnail from "./ProjectThumbnail.vue";

type Content = NonNullable<GalleryProject["previous"]>;
const props = defineProps<{
  before: Content;
  after: Content;
  labels: ReadonlyMap<string, string>;
}>();
const { t } = useSiteLocale();

function fields(item: Content) {
  return {
    name: item.name,
    author: item.author,
    primaryCategory: props.labels.get(item.category) ?? item.category,
    tags: item.tags.join(", "),
    description: item.description,
    previewSource: t(`vibe.previewSource.${item.preview.source}`),
    previewUrl: item.preview.url,
    repository: item.repository,
    minimum: item.minimum,
    recommended: item.recommended,
    releaseDate: item.releaseDate,
    version: item.version,
    changelog: item.changelog,
  };
}

const changes = computed(() => {
  const before = fields(props.before);
  const after = fields(props.after);
  return (Object.keys(before) as (keyof typeof before)[])
    .filter((key) => before[key] !== after[key])
    .map((key) => ({ key, before: before[key], after: after[key] }));
});
const coverChanged = computed(
  () =>
    props.before.thumbnailImage?.image_id !== props.after.thumbnailImage?.image_id ||
    props.before.thumbnail !== props.after.thumbnail,
);
</script>

<template>
  <section class="gallery-changes">
    <h3>{{ t("vibe.changes") }}</h3>
    <p v-if="!changes.length && !coverChanged">{{ t("vibe.unchanged") }}</p>
    <div v-for="change in changes" :key="change.key">
      <strong>{{ t(`vibe.${change.key}`) }}</strong>
      <p>{{ t("vibe.before") }} · {{ change.before || t("vibe.emptyField") }}</p>
      <p>{{ t("vibe.after") }} · {{ change.after || t("vibe.emptyField") }}</p>
    </div>
    <div v-if="coverChanged">
      <strong>{{ t("vibe.previousCover") }}</strong>
      <ProjectThumbnail
        v-if="before.thumbnailImage || before.thumbnail"
        :project="before"
        full
        lazy
      />
      <p v-else>{{ t("vibe.emptyField") }}</p>
    </div>
    <h3>{{ t("vibe.after") }}</h3>
  </section>
</template>

<style scoped>
.gallery-changes {
  display: grid;
  gap: var(--neoverse-space-3);
  white-space: pre-wrap;
}
</style>
