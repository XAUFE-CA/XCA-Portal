<script setup lang="ts">
const { t } = useSiteDocument();
useHead(() => ({ title: t("home.title") }));
</script>

<template>
  <NuxtRouteAnnouncer />
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
