<script setup lang="ts">
import { UiBadge, UiButton, UiDisclosure, UiSkeleton } from "@neoverse-ui/vue";
import SkeletonReveal from "~/components/site/SkeletonReveal.vue";
import CoverSkeleton from "~/features/media/CoverSkeleton.vue";
import type { GalleryProject } from "./gallery";
import ProjectThumbnail from "./ProjectThumbnail.vue";

defineProps<{ projects: GalleryProject[]; saved: boolean; refreshing: boolean }>();
defineEmits<{ refresh: [] }>();
const { t } = useSiteLocale();
</script>

<template>
  <UiDisclosure :summary="t('vibe.mine')" :open="saved">
    <template #summary>
      <span class="gallery-mine__summary">
        {{ t("vibe.mine") }}
        <UiBadge size="sm" variant="info">{{ projects.length }}</UiBadge>
      </span>
    </template>
    <div>
      <UiButton size="sm" variant="ghost" :disabled="refreshing" @click="$emit('refresh')">{{
        t("vibe.refresh")
      }}</UiButton>
    </div>
    <SkeletonReveal class="gallery-mine" :loading="refreshing" :label="t('vibe.loading')">
      <template #skeleton>
        <UiSkeleton v-if="!projects.length" width="40%" effect="none" />
        <div v-for="item in projects" :key="item.id" class="gallery-mine__record">
          <CoverSkeleton v-if="item.thumbnailImage || item.thumbnail" class="gallery-mine__cover" />
          <UiSkeleton :lines="2" width="42%" effect="none" />
        </div>
      </template>
      <p v-if="!projects.length">{{ t("vibe.noSubmissions") }}</p>
      <article v-for="item in projects" :key="item.id" class="gallery-mine__record">
        <div v-if="item.thumbnailImage || item.thumbnail" class="gallery-mine__cover">
          <ProjectThumbnail :project="item" lazy />
        </div>
        <div>
          <h3>{{ item.name }} · {{ item.version }}</h3>
          <UiBadge>{{ t(`vibe.status.${item.status}`) }}</UiBadge>
          <p v-if="item.reason">{{ item.reason }}</p>
        </div>
      </article>
    </SkeletonReveal>
  </UiDisclosure>
</template>

<style scoped>
.gallery-mine {
  gap: var(--neoverse-space-3);
  overflow-wrap: anywhere;
  padding-block: var(--neoverse-space-3) var(--neoverse-space-4);
}
.gallery-mine__summary,
.gallery-mine__record {
  display: flex;
  align-items: center;
  gap: var(--neoverse-space-3);
}
.gallery-mine__record {
  flex-wrap: wrap;
}
.gallery-mine__cover {
  max-inline-size: 10rem;
  inline-size: 100%;
}
</style>
