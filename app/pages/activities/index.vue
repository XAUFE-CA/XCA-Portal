<script setup lang="ts">
import { presenceTransitionName } from "@neoverse-ui/motion";
import { presence } from "@neoverse-ui/vue";
import ActivityCenterView from "~/components/activity/ActivityCenterView.vue";

const clientEntry = usePageEntry();
const { t } = useSiteLocale();
useSeoMeta({
  title: () => `${t("activity.centerTitle")} · XCA Portal`,
  description: () => t("activity.centerSubtitle"),
});
</script>

<template>
  <Transition :name="presenceTransitionName" :appear="clientEntry">
    <ActivityCenterView v-bind="presence('rise')" />
  </Transition>
</template>
