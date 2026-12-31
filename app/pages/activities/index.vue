<script setup lang="ts">
import { presence } from "@neoverse-ui/vue";
import ActivityCenterView from "~/components/activity/ActivityCenterView.vue";

const transition = usePageTransition();
const { t } = useSiteLocale();
useSeoMeta({
  title: () => `${t("activity.centerTitle")} · XCA Portal`,
  description: () => t("activity.centerSubtitle"),
});
</script>

<template>
  <Transition v-bind="transition">
    <ActivityCenterView v-bind="presence('rise')" />
  </Transition>
</template>
