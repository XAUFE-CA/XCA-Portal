<script setup lang="ts">
import { ref } from "vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { SITE } from "~/config/site";
import { useActivityCategories } from "~/features/activity/categories";
import { type ActivityPass, formatDateRange } from "~/features/activity/types";
import ActivityPassPrint from "./ActivityPassPrint.vue";

defineProps<{ pass: ActivityPass; cover?: string; motif: string }>();
const { locale, t } = useSiteLocale();
const { categoryNames } = useActivityCategories();
const mark = `url("${SITE.brand.mark}")`;
const failedCover = ref<string>();
</script>

<template>
  <div class="pass-face">
    <span class="pass-brand">
      <span class="pass-logo" :style="{ maskImage: mark }" aria-hidden="true" />
      {{ t("activity.pass.title") }}
    </span>
    <span class="pass-genre">{{ categoryNames(pass.categories) }}</span>
    <h3 class="pass-title" :class="{ 'pass-long-title': pass.activity_title.length > 24 }">
      {{ pass.activity_title }}
    </h3>
    <div class="pass-event">
      <strong v-if="pass.activity_status === 'cancelled'">{{
        t("activity.status.cancelled")
      }}</strong>
      <span>
        <SiteIcon name="activities" aria-hidden="true" />
        {{ formatDateRange(pass.starts_at, pass.ends_at, locale) }}
      </span>
      <span v-if="pass.location">
        <SiteIcon name="location" aria-hidden="true" />
        {{ pass.location }}
      </span>
    </div>
    <div class="pass-art" aria-hidden="true">
      <img
        v-if="cover && cover !== failedCover"
        :key="cover"
        class="pass-photo"
        :src="cover"
        alt=""
        decoding="async"
        @error="failedCover = cover"
      >
      <ActivityPassPrint v-else :motif="motif" :edition="Number.parseInt(pass.activity_id, 16)" />
    </div>
  </div>
</template>
