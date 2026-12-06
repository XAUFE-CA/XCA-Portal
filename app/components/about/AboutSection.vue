<script setup lang="ts">
import { attachLayoutSizeMotion } from "@neoverse-ui/motion";
import {
  type TableOfContentsItem,
  UiCard,
  UiImagePreview,
  UiNotice,
  UiSkeleton,
  UiTableOfContents,
} from "@neoverse-ui/vue";
import type { AboutCollectionItem } from "@nuxt/content";
import { computed, onBeforeUnmount, reactive, ref, shallowRef, watch } from "vue";
import "~/assets/css/about.css";
import { ContextMenuHost, type RegionRef, useAboutMenu } from "~/features/context-menu";
import AboutBackdrop from "./AboutBackdrop.vue";
import AboutSectionSkeleton from "./AboutSectionSkeleton.vue";
import { useAboutScrollStage } from "./useAboutScrollStage";

const chapterOrder = [
  { id: "about-hero", key: "about.rail.hero" },
  { id: "about-values", key: "about.rail.values" },
  { id: "about-topics", key: "about.rail.topics" },
  { id: "about-participate", key: "about.rail.participate" },
] as const;

const props = withDefaults(
  defineProps<{ page: AboutCollectionItem | null; pending?: boolean; errorText?: string }>(),
  { pending: false, errorText: "" },
);
const { t } = useSiteLocale();
const loading = computed(() => props.pending || !props.page);
const pageRoot = ref<HTMLElement>();
const menu = useAboutMenu(
  () => props.page?.title,
  () => pageRoot.value ?? null,
);
// One element feeds both the menu listeners and the selection lookup.
// 同一个元素同时提供菜单监听与选区查询。
const bindAboutRoot: RegionRef = (element) => {
  pageRoot.value = element instanceof HTMLElement ? element : undefined;
  menu.regionRef(element);
};
const banner = ref<HTMLElement>();
const contentLayer = ref<HTMLElement>();
const settledBanners = reactive(new Set<string>());
const previewOpen = ref(false);
const previewOrigin = shallowRef<HTMLImageElement | null>(null);
const previewSource = ref("");
const previewAlt = ref("");

const { activeIndex } = useAboutScrollStage(contentLayer);

const tocItems = computed<readonly TableOfContentsItem[]>(() =>
  chapterOrder.map((item) => ({
    id: item.id,
    label: t(item.key),
    level: 1,
  })),
);

const activeChapterId = computed(() => chapterOrder[activeIndex.value]?.id ?? chapterOrder[0].id);

let stopControlMotion: (() => void) | undefined;

watch(
  [pageRoot, loading],
  ([root, isLoading]) => {
    stopControlMotion?.();
    stopControlMotion = undefined;
    if (!root || isLoading) return;
    stopControlMotion = attachLayoutSizeMotion(root, {
      targets: ":is(.about-actions, .about-chip-row) [data-neoverse-size-motion]",
      attributes: ["data-about-locale"],
      rootAttributesOnly: true,
    });
  },
  { flush: "post", immediate: true },
);

watch(
  () => props.page,
  () => {
    previewOpen.value = false;
  },
);

onBeforeUnmount(() => stopControlMotion?.());

// The visible theme variant supplies the preview source so the dialog never opens the hidden theme.
// 当前主题的可见图提供预览源，对话框不会展示另一套主题的横幅。
function openBannerPreview(event: MouseEvent) {
  const images = (event.currentTarget as HTMLElement).querySelectorAll<HTMLImageElement>("img");
  const image = [...images].find((candidate) => candidate.getClientRects().length > 0);
  if (!image) return;
  previewOrigin.value = image;
  previewSource.value = image.currentSrc || image.src;
  previewAlt.value = image.alt;
  previewOpen.value = true;
}

function settleBanner(image: HTMLImageElement) {
  const source = image.getAttribute("src");
  if (source) settledBanners.add(source);
}

function handleBannerSettled(event: Event) {
  if (event.currentTarget instanceof HTMLImageElement) settleBanner(event.currentTarget);
}

// Cached images may finish before hydration or mount after lazy content resolves.
// 缓存图片可能在水合前完成，也可能随懒加载正文挂载。
watch(
  banner,
  (element) => {
    for (const image of element?.querySelectorAll("img") ?? []) {
      if (image.complete) settleBanner(image);
    }
  },
  { flush: "post" },
);
</script>

<template>
  <div v-if="errorText" class="about-page page-container">
    <UiNotice as="div" variant="danger" role="alert">
      <p>{{ errorText }}</p>
    </UiNotice>
  </div>
  <div
    v-else
    :ref="bindAboutRoot"
    class="about-page page-container"
    :data-about-locale="page?.locale"
    data-neoverse-glass-occlusion="surfaces"
  >
    <AboutBackdrop />
    <ContextMenuHost :menu="menu" />
    <article
      class="about-card"
      :aria-label="page?.title ?? t('about.loading')"
      :aria-busy="loading"
    >
      <div class="about-card__stage">
        <div v-if="page && !loading" ref="contentLayer" key="content" class="about-card__layer">
          <div class="about-hero-banner-stage">
            <UiCard
              as="div"
              surface="auto"
              class="about-card__banner"
              data-about-depth="foreground"
            >
              <div ref="banner" class="about-card__banner-media">
                <button
                  type="button"
                  class="about-card__banner-trigger"
                  :title="t('about.bannerPreview')"
                  :aria-label="page.banner.alt"
                  @click="openBannerPreview"
                >
                  <img
                    class="about-card__banner-light"
                    :data-ready="settledBanners.has(page.banner.light) || undefined"
                    :src="page.banner.light"
                    :alt="page.banner.alt"
                    :width="page.banner.width"
                    :height="page.banner.height"
                    loading="lazy"
                    decoding="async"
                    @load="handleBannerSettled"
                    @error="handleBannerSettled"
                  >
                  <img
                    class="about-card__banner-dark"
                    :data-ready="settledBanners.has(page.banner.dark) || undefined"
                    :src="page.banner.dark"
                    :alt="page.banner.alt"
                    :width="page.banner.width"
                    :height="page.banner.height"
                    loading="lazy"
                    decoding="async"
                    @load="handleBannerSettled"
                    @error="handleBannerSettled"
                  >
                </button>
                <UiSkeleton
                  v-if="!settledBanners.has(page.banner.light)"
                  variant="rect"
                  class="about-card__banner-skeleton about-card__banner-skeleton--light"
                  radius="calc(var(--neoverse-radius-panel) - var(--neoverse-space-2))"
                />
                <UiSkeleton
                  v-if="!settledBanners.has(page.banner.dark)"
                  variant="rect"
                  class="about-card__banner-skeleton about-card__banner-skeleton--dark"
                  radius="calc(var(--neoverse-radius-panel) - var(--neoverse-space-2))"
                />
              </div>
            </UiCard>
          </div>
          <ContentRenderer :value="page" :prose="false" class="about-card__content" />
        </div>
        <AboutSectionSkeleton v-else key="skeleton" />
      </div>
    </article>
    <aside class="about-rail">
      <UiCard v-if="page && !loading" as="div" surface="auto" class="about-rail__panel">
        <UiTableOfContents
          :items="tocItems"
          :active-id="activeChapterId"
          :ariaLabel="t('about.rail.label')"
          appearance="rail"
        />
      </UiCard>
      <UiCard
        v-else
        as="div"
        surface="auto"
        class="about-rail__panel about-rail__panel--skeleton"
        aria-hidden="true"
        inert
      >
        <UiSkeleton
          v-for="item in chapterOrder"
          :key="item.id"
          variant="text"
          class="about-rail__skeleton-item"
        />
      </UiCard>
    </aside>
    <UiImagePreview
      v-if="previewSource"
      v-model:open="previewOpen"
      :src="previewSource"
      :origin="previewOrigin"
      :alt="previewAlt"
      :close-label="t('about.previewClose')"
      :zoom-in-label="t('about.previewZoomIn')"
      :zoom-out-label="t('about.previewZoomOut')"
      :reset-label="t('about.previewReset')"
    />
  </div>
</template>
