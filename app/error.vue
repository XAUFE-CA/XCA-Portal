<script setup lang="ts">
import { UiAction, UiScrollbar, UiTerminalEcho } from "@neoverse-ui/vue";
import { computed } from "vue";
import type { NuxtError } from "#app";
import ErrorCode from "~/components/error/ErrorCode.vue";
import SiteHeaderPreferences from "~/components/site/SiteHeaderPreferences.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import SiteLogo from "~/components/site/SiteLogo.vue";
import { resolveErrorPage } from "~/config/errors";
import { SITE } from "~/config/site";
import { TERMINAL } from "~/features/terminal/config";

defineOptions({ name: "PortalErrorPage" });
const { error } = defineProps<{ error: NuxtError }>();
const { locale, t } = useSiteDocument();
const { status, scene, signal, link } = resolveErrorPage(Number(error.status ?? error.statusCode));
const { user, host } = TERMINAL.identity;
const heading = computed(() => t(`pageError.${scene}.title`));
useSeoMeta({
  title: () => `${status} ${heading.value} · ${SITE.brand.portalName}`,
  robots: "noindex, nofollow",
});

function reload() {
  window.location.reload();
}
</script>

<template>
  <div class="error-page">
    <a class="skip-link" href="#main-content">{{ t("nav.skip") }}</a>
    <header class="page-container error-page__header">
      <SiteLogo />
      <SiteHeaderPreferences />
    </header>
    <main id="main-content" class="page-container error-page__main" tabindex="-1">
      <UiTerminalEcho :text="`${user}@${host} ~ ${signal}`" aria-hidden="true" />
      <ErrorCode :status="status" />
      <div role="alert">
        <h1 :aria-label="`${status} ${heading}`">{{ heading }}</h1>
        <p>{{ t(`pageError.${scene}.description`) }}</p>
      </div>
      <!-- Real links still recover when a failed plugin prevents hydration.
           即使插件出错导致水合失败，仍可通过原生链接离开错误页。 -->
      <div class="error-page__actions">
        <UiAction :href="SITE.routes.home" variant="primary" size="lg">
          <template #leading><SiteIcon name="home" aria-hidden="true" /></template>
          {{ t("pageError.home") }}
        </UiAction>
        <UiAction v-if="link" :href="link.href" variant="secondary" size="lg">
          <template #leading><SiteIcon :name="link.icon" aria-hidden="true" /></template>
          {{ t(link.label) }}
        </UiAction>
        <UiAction v-else as="button" variant="secondary" size="lg" @click="reload">
          <template #leading><SiteIcon name="reload" aria-hidden="true" /></template>
          {{ t("contextMenu.reload") }}
        </UiAction>
      </div>
    </main>
    <Teleport to="body">
      <UiScrollbar :refresh-key="locale" />
    </Teleport>
  </div>
</template>

<style scoped>
.error-page {
  position: relative;
  isolation: isolate;
  display: grid;
  grid-template-rows: auto 1fr;
  grid-template-columns: minmax(0, 1fr);
  min-height: 100svh;
  background-image: radial-gradient(
    ellipse 54% 64% at 50% 48%,
    color-mix(in srgb, var(--neoverse-color-accent-primary) 15%, transparent),
    transparent
  );
}
.error-page::before {
  content: "";
  position: absolute;
  inset: 0;
  z-index: -1;
  background: repeating-linear-gradient(
    transparent 0 calc(var(--neoverse-space-1) - var(--neoverse-border-width-thin)),
    var(--neoverse-color-accent-primary) 0 var(--neoverse-space-1)
  );
  mask-image: radial-gradient(ellipse 60% 70%, black, transparent);
  opacity: 0.07;
}
.error-page__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--neoverse-space-2);
  padding-block: clamp(var(--neoverse-space-3), 2vw, var(--neoverse-space-8));
}
.error-page__main {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: center;
  justify-items: center;
  gap: clamp(var(--neoverse-space-3), 1.5vw, var(--neoverse-space-5));
  padding-block: var(--neoverse-space-6)
    clamp(var(--neoverse-space-12), 12svh, var(--neoverse-space-30));
  text-align: center;
}
h1 {
  margin: 0;
  font-size: clamp(var(--neoverse-font-size-2xl), 3vw, 2.5rem);
  line-height: var(--neoverse-line-height-snug);
  font-weight: var(--neoverse-font-weight-semibold);
  text-wrap: balance;
}
p {
  max-width: 36rem;
  margin: clamp(var(--neoverse-space-3), 1.25vw, var(--neoverse-space-4)) auto 0;
  font-size: clamp(var(--neoverse-font-size-md), 1.35vw, var(--neoverse-font-size-lg));
  line-height: var(--neoverse-line-height-relaxed);
  color: var(--neoverse-color-text-secondary);
  text-wrap: balance;
}
.error-page__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--neoverse-space-3);
  margin-top: var(--neoverse-space-3);
}
@media (max-width: 38rem) {
  .error-page__actions {
    gap: var(--neoverse-space-2);
  }
  .error-page__actions > * {
    flex: 1 1 auto;
  }
}
</style>
