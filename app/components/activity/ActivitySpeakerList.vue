<script setup lang="ts">
import { UiAvatar, UiBadge } from "@neoverse-ui/vue";
import { speakerFallback } from "~/features/activity/presentation";
import type { ActivitySpeaker } from "~/features/activity/types";

defineProps<{ speakers: ActivitySpeaker[] }>();
</script>

<template>
  <div class="activity-speaker-grid">
    <div v-for="(speaker, idx) in speakers" :key="idx" class="activity-speaker-card">
      <UiAvatar :name="speaker.name.trim()" :fallback="speakerFallback(speaker.name)" size="md" />
      <div class="activity-heading">
        <div class="activity-inline-actions">
          <strong>{{ speaker.name }}</strong>
          <UiBadge v-if="speaker.role" size="sm" variant="neutral">{{ speaker.role }}</UiBadge>
        </div>
        <p v-if="speaker.bio" class="activity-muted">{{ speaker.bio }}</p>
      </div>
    </div>
  </div>
</template>
