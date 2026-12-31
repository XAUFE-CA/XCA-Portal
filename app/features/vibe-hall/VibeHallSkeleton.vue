<script setup lang="ts">
import { UiCard, UiSkeleton } from "@neoverse-ui/vue";
import CoverSkeleton from "~/features/media/CoverSkeleton.vue";

const { t } = useSiteLocale();
const fallbackCardCount = 6;
</script>

<template>
  <div
    class="vibe-hall__catalogue"
    data-neoverse-glass-occlusion="surfaces"
    inert
    aria-hidden="true"
  >
    <div class="vibe-hall__toolbar">
      <div class="vibe-hall__browse">
        <h2>{{ t("vibe.projects") }}</h2>
        <div class="vibe-hall__category">
          <UiSkeleton
            variant="rect"
            height="var(--neoverse-form-control-min-height)"
            radius="var(--neoverse-form-control-radius)"
            effect="none"
          />
        </div>
      </div>
      <div class="vibe-hall__search">
        <UiSkeleton
          variant="rect"
          height="var(--neoverse-form-control-min-height)"
          radius="var(--neoverse-form-control-radius)"
          effect="none"
        />
      </div>
    </div>
    <div class="vibe-hall__grid">
      <UiCard v-for="slot in fallbackCardCount" :key="slot" class="vibe-project">
        <CoverSkeleton data-neoverse-material="solid" />
        <div class="vibe-project__copy" data-neoverse-material="solid">
          <UiSkeleton class="vibe-project__title" :lines="1" width="48%" effect="none" />
          <UiSkeleton :lines="2" width="92%" effect="none" />
          <div class="vibe-project__meta">
            <UiSkeleton width="3.5rem" effect="none" />
            <UiSkeleton
              variant="rect"
              width="2.5rem"
              height="var(--neoverse-space-7)"
              radius="var(--neoverse-radius-pill)"
              effect="none"
            />
            <UiSkeleton
              variant="rect"
              width="6rem"
              height="var(--neoverse-space-6)"
              radius="var(--neoverse-radius-control-compact)"
              effect="none"
            />
          </div>
        </div>
        <UiSkeleton
          data-neoverse-material="solid"
          variant="rect"
          width="4.5rem"
          height="var(--neoverse-button-height-sm)"
          radius="var(--neoverse-radius-control-compact)"
          effect="none"
        />
      </UiCard>
    </div>
  </div>
</template>
