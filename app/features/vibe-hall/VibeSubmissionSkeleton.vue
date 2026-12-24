<script setup lang="ts">
import { UiCard, UiSkeleton, UiSurface } from "@neoverse-ui/vue";
import CoverPickerSkeleton from "~/features/media/CoverPickerSkeleton.vue";
import CoverSkeleton from "~/features/media/CoverSkeleton.vue";
import ProjectFieldSkeleton from "./ProjectFieldSkeleton.vue";

defineProps<{ account: boolean }>();
</script>

<template>
  <div v-if="account" class="vibe-submission__section">
    <UiSkeleton
      variant="rect"
      height="var(--vibe-disclosure-height)"
      radius="var(--neoverse-disclosure-radius)"
      effect="none"
    />
  </div>
  <div class="vibe-submission__layout">
    <UiSurface as="div" surface="glass-elevated" class="vibe-submission__form">
      <section class="vibe-submission__section">
        <h2><UiSkeleton variant="title" width="7rem" effect="none" /></h2>
        <div class="vibe-submission__row vibe-submission__identity">
          <ProjectFieldSkeleton required limit />
          <ProjectFieldSkeleton required limit />
          <ProjectFieldSkeleton required />
        </div>
        <ProjectFieldSkeleton description />
        <ProjectFieldSkeleton required multiline limit />
        <CoverPickerSkeleton />
      </section>
      <section class="vibe-submission__section">
        <h2><UiSkeleton variant="title" width="8rem" effect="none" /></h2>
        <div class="vibe-submission__row vibe-submission__links">
          <ProjectFieldSkeleton required />
          <ProjectFieldSkeleton required limit />
        </div>
        <ProjectFieldSkeleton limit />
        <div class="vibe-submission__row vibe-submission__devices">
          <ProjectFieldSkeleton limit />
          <ProjectFieldSkeleton limit />
        </div>
      </section>
      <section class="vibe-submission__section">
        <h2><UiSkeleton variant="title" width="8rem" effect="none" /></h2>
        <div class="vibe-submission__row">
          <ProjectFieldSkeleton required />
          <ProjectFieldSkeleton required limit />
        </div>
        <ProjectFieldSkeleton multiline limit />
      </section>
      <div class="vibe-submission__actions">
        <div class="vibe-submission__hint">
          <UiSkeleton width="min(19rem, 100%)" effect="none" />
        </div>
        <UiSkeleton
          variant="rect"
          width="5rem"
          height="var(--neoverse-button-height-md)"
          effect="none"
        />
      </div>
    </UiSurface>
    <div class="vibe-submission__preview">
      <h2><UiSkeleton variant="title" width="6rem" effect="none" /></h2>
      <UiCard class="vibe-submission__preview">
        <CoverSkeleton />
        <h3><UiSkeleton variant="title" width="56%" effect="none" /></h3>
      </UiCard>
    </div>
  </div>
</template>

<style scoped src="./vibe-submission-layout.css"></style>

<style scoped>
h2,
h3,
.vibe-submission__hint {
  display: grid;
  align-items: center;
  min-block-size: 1lh;
}
h3 {
  font-size: var(--neoverse-typography-title-lg-size);
}
.vibe-submission__hint {
  inline-size: min(19rem, 100%);
}
@container (max-width: 19rem) {
  .vibe-submission__hint {
    min-block-size: 2lh;
  }
}
</style>
