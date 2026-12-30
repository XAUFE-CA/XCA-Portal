<script setup lang="ts">
import { UiBadge, UiButton, UiDialog } from "@neoverse-ui/vue";
import { ContextMenuHost, useCoverMenu } from "~/features/context-menu";
import ProjectPublication from "./ProjectPublication.vue";
import ProjectTags from "./ProjectTags.vue";
import ProjectThumbnail from "./ProjectThumbnail.vue";
import type { ExhibitionProject } from "./projects";

defineProps<{ project: ExhibitionProject; categoryLabel?: string }>();
const open = defineModel<boolean>("open", { required: true });
const { t } = useSiteLocale();
const menu = useCoverMenu("gallery");
</script>

<template>
  <UiDialog
    v-model:open="open"
    :title="project.name"
    :description="project.author ? `@${project.author}` : t('vibe.memberAuthor')"
    close-on-backdrop
  >
    <ContextMenuHost :menu="menu" />
    <div :ref="menu.regionRef" class="vibe-project-details">
      <ProjectThumbnail
        v-if="project.thumbnailImage || project.thumbnail"
        :project="project"
        full
      />
      <p v-if="project.releaseDate || project.version">
        <time v-if="project.releaseDate" :datetime="project.releaseDate">{{
          project.releaseDate
        }}</time>
        <span v-if="project.releaseDate && project.version"> · </span>
        <span v-if="project.version">{{ project.version }}</span>
      </p>
      <p>{{ project.description }}</p>
      <div v-if="categoryLabel || project.tags.length" class="vibe-project__meta">
        <UiBadge v-if="categoryLabel" variant="info">{{ categoryLabel }}</UiBadge>
        <ProjectTags :tags="project.tags" />
      </div>
      <ProjectPublication :project="project" link />
    </div>
    <template #footer>
      <UiButton variant="ghost" @click="open = false">{{ t("vibe.close") }}</UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.vibe-project-details {
  container-type: inline-size;
  display: grid;
  min-inline-size: 0;
  gap: var(--neoverse-space-3);
  overflow-wrap: anywhere;
}
</style>
