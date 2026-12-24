<script setup lang="ts">
import { computed } from "vue";
import { activityCoverSource } from "~/features/activity/presentation";
import type { ActivitySummary } from "~/features/activity/types";
import CoverImage from "~/features/media/CoverImage.vue";

const props = defineProps<{ activity: ActivitySummary; lazy?: boolean }>();
const { t } = useSiteLocale();
const source = computed(() => activityCoverSource(props.activity));
</script>

<template>
  <CoverImage
    v-if="source"
    class="activity-cover"
    :src="source"
    :alt="t('activity.cover.alt', { title: activity.title })"
    :unavailable="t('activity.cover.unavailable')"
    :retry-label="t('activity.retry')"
    :lazy="lazy"
  />
</template>
