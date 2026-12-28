<script setup lang="ts">
import { UiDivider } from "@neoverse-ui/vue";
import { SITE } from "~/config/site";

const { t } = useSiteLocale();
</script>

<template>
  <NuxtLink :to="SITE.routes.home" class="site-logo ui-hover-wash" :aria-label="t('brand.home')">
    <img class="site-logo__icon" :src="SITE.brand.mark" alt="">
    <UiDivider orientation="vertical" decorative class="site-logo__divider" />
    <span class="site-logo__name" data-neoverse-size-motion-label>{{ t("brand.name") }}</span>
  </NuxtLink>
</template>
