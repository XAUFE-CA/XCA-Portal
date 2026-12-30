<script setup lang="ts">
import { UiAvatar, UiBadge, UiSurface } from "@neoverse-ui/vue";
import { speakerFallback } from "~/features/activity/presentation";
import type { ActivitySpeaker } from "~/features/activity/types";

defineProps<{ speakers: ActivitySpeaker[] }>();
const hiddenName = /^[\s*]*$/u;
</script>

<template>
  <div class="activity-speaker-grid">
    <UiSurface
      v-for="(speaker, idx) in speakers"
      :key="idx"
      surface="auto"
      glass-nesting="inherit"
      class="activity-speaker-card"
    >
      <UiAvatar
        :name="speaker.name.trim()"
        :placeholder="hiddenName.test(speaker.name) ? 'icon' : 'initials'"
        :fallback="speakerFallback(speaker.name)"
        size="md"
      />
      <div class="activity-heading">
        <div class="activity-inline-actions">
          <strong>{{ speaker.name }}</strong>
          <UiBadge v-if="speaker.role" size="sm" variant="neutral">{{ speaker.role }}</UiBadge>
        </div>
        <p v-if="speaker.bio" class="activity-muted">{{ speaker.bio }}</p>
      </div>
    </UiSurface>
  </div>
</template>
