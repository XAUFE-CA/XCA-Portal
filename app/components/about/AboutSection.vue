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
import {
  type Component,
  computed,
  defineComponent,
  h,
  nextTick,
  reactive,
  ref,
  shallowRef,
  watch,
} from "vue";
import type { AboutDocument } from "#shared/types/portal-documents";
import "~/assets/css/about.css";
import "~/assets/css/about-responsive.css";
import SkeletonReveal from "~/components/site/SkeletonReveal.vue";
import { finishSkeletonFade } from "~/components/site/skeleton-swap";
import SiteActionLink from "~/features/about/components/SiteActionLink.vue";
import { ContextMenuHost, type RegionRef, useAboutMenu } from "~/features/context-menu";
import AboutBackdrop from "./AboutBackdrop.vue";
import AboutChapter from "./AboutChapter.global.vue";
import AboutSectionSkeleton from "./AboutSectionSkeleton.vue";
import { useAboutScrollStage } from "./useAboutScrollStage";

// Wrap MDC components with an explicit render hook so they mount synchronously.
// 为 MDC 组件提供显式 render 包装，使章节与按钮同步挂载。
function asSyncContentComponent(component: Component, loading?: () => boolean) {
  return defineComponent({
    inheritAttrs: false,
    render() {
      const attrs = loading ? { ...this.$attrs, loading: loading() } : this.$attrs;
      return h(component, attrs, this.$slots);
    },
  });
}

const chapterOrder = [
  { id: "about-hero", key: "about.rail.hero" },
  { id: "about-values", key: "about.rail.values" },
  { id: "about-topics", key: "about.rail.topics" },
  { id: "about-participate", key: "about.rail.participate" },
] as const;

const props = withDefaults(
  defineProps<{ page: AboutDocument | null; pending?: boolean; errorText?: string }>(),
  { pending: false, errorText: "" },
);
const { t } = useSiteLocale();
const clientEntry = usePageEntry();
const loading = computed(() => props.pending || !props.page);
// Keep the mounted skeleton alive across MDCRenderer's async setup on cold client navigation.
// 冷加载客户端跳转在 MDCRenderer 异步 setup 期间继续保留骨架，避免章节塌陷导致页脚上跳。
const enteredWithSkeleton = loading.value;
const contentReady = ref(!enteredWithSkeleton);
const busy = computed(() => loading.value || !contentReady.value);
const contentComponents = {
  "about-chapter": asSyncContentComponent(AboutChapter, () => busy.value),
  "site-action-link": asSyncContentComponent(SiteActionLink),
};

async function handleContentResolve() {
  if (loading.value) return;
  // Let the chapter transitions mount before revealing the copy and the outline together.
  // 等章节过渡组件挂载后，再同步显示文案与目录。
  await nextTick();
  contentReady.value = true;
}
const pageRoot = ref<HTMLElement>();
const rail = ref<HTMLElement>();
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
const bannerThemes = ["light", "dark"] as const;
const contentLayer = ref<HTMLElement>();
const loadedBanners = reactive(new Set<string>());
const settledBanners = reactive(new Set<string>());
const previewOpen = ref(false);
const previewOrigin = shallowRef<HTMLImageElement | null>(null);

const { activeIndex } = useAboutScrollStage(contentLayer, rail);

const tocItems = computed<readonly TableOfContentsItem[]>(() =>
  chapterOrder.map((item) => ({
    id: item.id,
    label: t(item.key),
    level: 1,
  })),
);

const activeChapterId = computed(() => chapterOrder[activeIndex.value]?.id ?? chapterOrder[0].id);

watch(
  [pageRoot, busy],
  ([root, isBusy], _, onCleanup) => {
    if (!root || isBusy) return;
    onCleanup(
      attachLayoutSizeMotion(root, {
        attributes: ["data-about-locale"],
        rootAttributesOnly: true,
      }),
    );
  },
  { flush: "post" },
);

watch(
  () => props.page,
  () => {
    previewOpen.value = false;
  },
);

// The active theme keeps its layout box even while the banner skeleton is visible.
// 横幅骨架显示期间，当前主题的图片仍保留布局框。
function openBannerPreview(event: MouseEvent) {
  for (const image of (event.currentTarget as HTMLElement).querySelectorAll("img")) {
    if (!image.getClientRects().length) continue;
    previewOrigin.value = image;
    previewOpen.value = true;
    return;
  }
}

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function markBannerLoaded(image: HTMLImageElement, instant: boolean) {
  const source = image.getAttribute("src");
  if (!source) return;
  loadedBanners.add(source);
  if (settledBanners.has(source)) return;
  if (instant || prefersReducedMotion()) {
    settledBanners.add(source);
    return;
  }
  void finishSkeletonFade(image, () => {
    if (banner.value?.contains(image) && image.getAttribute("src") === source) {
      settledBanners.add(source);
    }
  });
}

function handleBannerLoad(event: Event) {
  if (event.currentTarget instanceof HTMLImageElement) markBannerLoaded(event.currentTarget, false);
}

function handleBannerError(event: Event) {
  const source =
    event.currentTarget instanceof HTMLImageElement
      ? event.currentTarget.getAttribute("src")
      : null;
  if (source) settledBanners.add(source);
}

// Cached images may finish before hydration or mount after lazy content resolves.
// 缓存图片可能在水合前完成，也可能随懒加载正文挂载。
watch(
  banner,
  (element) => {
    for (const image of element?.querySelectorAll("img") ?? []) {
      if (image.complete) markBannerLoaded(image, true);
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
    data-neoverse-glass-edge-pass="css"
    :data-about-locale="page?.locale"
    :data-about-enter="clientEntry || undefined"
  >
    <AboutBackdrop />
    <ContextMenuHost :menu="menu" />
    <aside ref="rail" class="about-rail">
      <UiCard
        as="div"
        surface="auto"
        class="about-rail__panel"
        :aria-hidden="busy || undefined"
        :inert="busy || undefined"
      >
        <SkeletonReveal :loading="busy">
          <template #skeleton>
            <div class="about-rail__skeleton">
              <UiSkeleton
                v-for="item in chapterOrder"
                :key="item.id"
                variant="text"
                class="about-rail__skeleton-item"
              />
            </div>
          </template>
          <UiTableOfContents
            class="about-rail__contents ui-navigation-selection-track--accent"
            :items="tocItems"
            :active-id="activeChapterId"
            :ariaLabel="t('about.rail.label')"
            appearance="rail"
          />
        </SkeletonReveal>
      </UiCard>
    </aside>
    <article class="about-card" :aria-label="page?.title ?? t('about.loading')" :aria-busy="busy">
      <div class="about-card__stage">
        <div ref="contentLayer" class="about-card__layer">
          <div class="about-hero-banner-stage">
            <UiCard
              as="div"
              surface="auto"
              class="about-card__banner"
              data-about-depth="foreground"
            >
              <div v-if="page && !busy" ref="banner" class="about-card__banner-media">
                <button
                  type="button"
                  class="about-card__banner-trigger"
                  :title="t('about.bannerPreview')"
                  :aria-label="page.banner.alt"
                  @click="openBannerPreview"
                >
                  <img
                    v-for="theme in bannerThemes"
                    :key="theme"
                    :class="[
                      'about-card__banner-' + theme,
                      {
                        'skeleton-swap-enter-active':
                          loadedBanners.has(page.banner[theme]) &&
                          !settledBanners.has(page.banner[theme]),
                      },
                    ]"
                    :data-ready="loadedBanners.has(page.banner[theme]) || undefined"
                    :src="page.banner[theme]"
                    :alt="page.banner.alt"
                    :width="page.banner.width"
                    :height="page.banner.height"
                    loading="lazy"
                    decoding="async"
                    @load="handleBannerLoad"
                    @error="handleBannerError"
                  >
                </button>
                <template v-for="theme in bannerThemes" :key="theme">
                  <UiSkeleton
                    v-if="!settledBanners.has(page.banner[theme])"
                    variant="rect"
                    class="about-card__banner-skeleton"
                    :class="[
                      'about-card__banner-skeleton--' + theme,
                      { 'skeleton-swap-leave-active': loadedBanners.has(page.banner[theme]) },
                    ]"
                    radius="calc(var(--neoverse-radius-panel) - var(--neoverse-space-2))"
                  />
                </template>
              </div>
              <UiSkeleton
                v-else
                variant="rect"
                class="about-card__banner-skeleton"
                radius="calc(var(--neoverse-radius-panel) - var(--neoverse-space-2))"
              />
            </UiCard>
          </div>
          <Suspense v-if="enteredWithSkeleton" @resolve="handleContentResolve">
            <MDCRenderer
              v-if="page && !loading"
              :body="page.body"
              :data="page"
              :prose="false"
              :components="contentComponents"
              class="about-card__content"
            />
            <AboutSectionSkeleton v-else />
            <template #fallback>
              <AboutSectionSkeleton />
            </template>
          </Suspense>
          <MDCRenderer
            v-else-if="page && !loading"
            :body="page.body"
            :data="page"
            :prose="false"
            :components="contentComponents"
            class="about-card__content"
          />
          <AboutSectionSkeleton v-else />
        </div>
      </div>
    </article>
    <UiImagePreview
      v-if="previewOrigin"
      v-model:open="previewOpen"
      :src="previewOrigin.currentSrc || previewOrigin.src"
      :origin="previewOrigin"
      :alt="previewOrigin.alt"
      :close-label="t('about.previewClose')"
      :zoom-in-label="t('about.previewZoomIn')"
      :zoom-out-label="t('about.previewZoomOut')"
      :reset-label="t('about.previewReset')"
    />
  </div>
</template>
