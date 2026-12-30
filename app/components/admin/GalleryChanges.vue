<script setup lang="ts">
import { UiDetailList, UiGrid } from "@neoverse-ui/vue";
import { computed, useId } from "vue";
import type { GalleryProject } from "~/features/vibe-hall/gallery";
import ProjectThumbnail from "~/features/vibe-hall/ProjectThumbnail.vue";
import { parsePreviewUrl } from "~/features/vibe-hall/projects";

type Content = NonNullable<GalleryProject["previous"]>;
const props = defineProps<{
  before: Content;
  after: Content;
  labels: ReadonlyMap<string, string>;
}>();
defineEmits<{ available: [ready: boolean] }>();
const { t } = useSiteLocale();
const id = useId();
const coverChanged = computed(
  () =>
    props.before.thumbnailImage?.image_id !== props.after.thumbnailImage?.image_id ||
    props.before.thumbnail !== props.after.thumbnail,
);

function fields(item: Content) {
  return {
    name: item.name,
    author: item.author,
    version: item.version,
    releaseDate: item.releaseDate,
    primaryCategory: props.labels.get(item.category) ?? item.category,
    tags: item.tags.join(", "),
    description: item.description,
    previewSource: t(`vibe.previewSource.${item.preview.source}`),
    previewUrl: item.preview.url,
    repository: item.repository,
    minimum: item.minimum,
    recommended: item.recommended,
    changelog: item.changelog,
  };
}

type Field = keyof ReturnType<typeof fields>;
function value(key: Field, text?: string) {
  const href =
    text && (key === "previewUrl" || key === "repository")
      ? parsePreviewUrl(text)?.href
      : undefined;
  return { text: text || t("galleryReview.emptyField"), href };
}

const comparison = computed(() => {
  const before = fields(props.before);
  const after = fields(props.after);
  const changes = [];
  const shared = [];
  for (const key of Object.keys(before) as Field[]) {
    if (before[key] !== after[key]) {
      changes.push({ key, values: [value(key, before[key]), value(key, after[key])] });
    } else if (after[key] && key !== "name" && key !== "author") {
      shared.push({ key, values: [value(key, after[key])] });
    }
  }
  return { changes, shared };
});
const sharedCover = computed(
  () => !coverChanged.value && !!(props.after.thumbnailImage || props.after.thumbnail),
);
</script>

<template>
  <section :aria-label="t('galleryReview.changes')" class="admin-stack">
    <UiGrid v-if="comparison.changes.length || coverChanged" :columns="2" :gap="4" align="start">
      <h3 :id="`${id}-0`">{{ t("galleryReview.before") }}</h3>
      <h3 :id="`${id}-1`">{{ t("galleryReview.after") }}</h3>
      <template v-if="coverChanged">
        <ProjectThumbnail v-if="before.thumbnailImage || before.thumbnail" :project="before" full />
        <p v-else>{{ t("galleryReview.noCover") }}</p>
        <ProjectThumbnail
          v-if="after.thumbnailImage || after.thumbnail"
          :project="after"
          full
          @available="$emit('available', $event)"
        />
        <p v-else>{{ t("galleryReview.noCover") }}</p>
      </template>
    </UiGrid>
    <p v-else>{{ t("galleryReview.unchanged") }}</p>
    <template v-for="(rows, group) in comparison" :key="group">
      <UiGrid
        v-if="rows.length || (group === 'shared' && sharedCover)"
        :columns="group === 'shared' && sharedCover ? { base: 1, md: 2 } : 1"
        responsive-to="container"
        :gap="4"
        align="start"
      >
        <ProjectThumbnail
          v-if="group === 'shared' && sharedCover"
          :project="after"
          full
          @available="$emit('available', $event)"
        />
        <UiDetailList variant="grid" :inset="group === 'shared'">
          <div v-for="row in rows" :key="row.key" :class="{ pair: group === 'changes' }">
            <dt>{{ t(`vibe.${row.key}`) }}</dt>
            <dd
              v-for="(entry, column) in row.values"
              :key="column"
              :aria-describedby="group === 'changes' ? `${id}-${column}` : undefined"
            >
              <a
                v-if="entry.href"
                class="ui-hover-underline"
                :href="entry.href"
                target="_blank"
                rel="noopener noreferrer"
                >{{
                  entry.text
                }}</a
              >
              <bdi v-else>{{ entry.text }}</bdi>
            </dd>
          </div>
        </UiDetailList>
      </UiGrid>
    </template>
  </section>
</template>

<style scoped>
.pair {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: var(--neoverse-space-4);
}
.pair dt {
  grid-column: 1 / -1;
}
dd {
  white-space: pre-wrap;
}
.project-thumbnail {
  max-block-size: 32dvh;
}
</style>
