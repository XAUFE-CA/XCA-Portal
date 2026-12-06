<script setup lang="ts">
import { UiPopover, UiSurface, useLayoutWidthMotion } from "@neoverse-ui/vue";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { tokenLength } from "~/utils/cssTokens";
import SiteHeaderNavigation from "./SiteHeaderNavigation.vue";
import SiteHeaderPreferences from "./SiteHeaderPreferences.vue";
import SiteIcon from "./SiteIcon.vue";
import SiteLogo from "./SiteLogo.vue";

const route = useRoute();
const { locale, t } = useSiteLocale();
const { theme } = useSiteTheme();
const compactHeader = ref(false);
const compactNavigation = ref(false);
let headerQuery: MediaQueryList | undefined;
let navigationQuery: MediaQueryList | undefined;
function updateResponsiveLayout() {
  compactHeader.value = headerQuery?.matches ?? false;
  compactNavigation.value = navigationQuery?.matches ?? false;
  mobileMenuOpen.value = false;
}
const floating = ref(false);
const mobileMenuOpen = ref(false);
const headerWrap = ref<HTMLElement | null>(null);
// The brand shares the bar with the menu trigger. Animating its width in the compact header
// moves the popover anchor frame by frame, which reads as jitter over the open menu.
// 标识与菜单触发按钮同处一行。紧凑页头下动画其宽度会逐帧移动浮层锚点，在展开的菜单上表现为抖动。
useLayoutWidthMotion({
  root: computed(() => (compactHeader.value ? null : headerWrap.value)),
  targets: ".site-header__brand",
  trigger: () => [locale.value, theme.value],
});
// Navigation and preference surfaces reconcile their widths at every breakpoint. In the compact
// header they live inside the popover, away from its anchor, so animating them is jitter-free.
// 导航与偏好表面在所有断点都协调宽度。紧凑页头下它们位于浮层内部、远离锚点，动画不会产生抖动。
useLayoutWidthMotion({
  root: headerWrap,
  targets: ".site-navigation > [data-surface], .site-preference-group > [data-surface]",
  trigger: () => [locale.value, theme.value],
});
watch(
  () => route.path,
  () => {
    mobileMenuOpen.value = false;
  },
);
let headerObserver: ResizeObserver | undefined;
let threshold = 0;
let scrollFrame = 0;
function updatePosition() {
  floating.value = window.scrollY > threshold;
}
function onScroll() {
  cancelAnimationFrame(scrollFrame);
  scrollFrame = requestAnimationFrame(updatePosition);
}
onMounted(() => {
  headerQuery = window.matchMedia("(max-width: 70rem)");
  navigationQuery = window.matchMedia("(max-width: 38rem)");
  updateResponsiveLayout();
  headerQuery.addEventListener("change", updateResponsiveLayout);
  navigationQuery.addEventListener("change", updateResponsiveLayout);
  if (headerWrap.value) {
    headerObserver = new ResizeObserver(() => {
      if (headerWrap.value)
        document.documentElement.style.setProperty(
          "--xca-site-header-height",
          `${headerWrap.value.offsetHeight}px`,
        );
    });
    headerObserver.observe(headerWrap.value);
  }
  threshold = tokenLength(document.documentElement, "--neoverse-space-4");
  updatePosition();
  window.addEventListener("scroll", onScroll, { passive: true });
});
onBeforeUnmount(() => {
  headerQuery?.removeEventListener("change", updateResponsiveLayout);
  navigationQuery?.removeEventListener("change", updateResponsiveLayout);
  headerObserver?.disconnect();
  document.documentElement.style.removeProperty("--xca-site-header-height");
  window.removeEventListener("scroll", onScroll);
  cancelAnimationFrame(scrollFrame);
});
</script>

<template>
  <div
    ref="headerWrap"
    class="site-header-wrap"
    :class="{ 'site-header-wrap--floating': floating }"
  >
    <a class="skip-link" href="#main-content">{{ t("nav.skip") }}</a>
    <!-- Fallback popovers stay inside this layout surface instead of the native top layer.
         回退弹层保留在此布局层内，而非原生顶层。 -->
    <!-- The bar follows the document material and, under Aurora Glass, asks the shared UI
         for the painted stroke that refraction cannot supply without backdrop light.
         顶栏跟随文档材质；在极光玻璃下，折射在背后没有内容时无法成边，因此启用共享 UI 的绘制描边。 -->
    <UiSurface
      as="header"
      surface="auto"
      content-overflow="visible"
      class="site-header"
      data-neoverse-glass-edge-stroke
    >
      <div class="site-header__brand">
        <SiteLogo />
      </div>

      <SiteHeaderNavigation v-if="!compactNavigation" />
      <UiPopover
        v-if="compactHeader"
        v-model:open="mobileMenuOpen"
        class="site-menu"
        placement="bottom-end"
        :aria-label="t('nav.menu')"
        trigger-variant="ghost"
      >
        <template #trigger>
          <span class="site-menu-trigger" data-xca-theme-anchor>
            <SiteIcon :name="mobileMenuOpen ? 'close' : 'menu'" class="site-menu-icon" />
            {{ t("nav.menu") }}
          </span>
        </template>
        <div class="site-menu-content">
          <SiteHeaderNavigation
            v-if="compactNavigation"
            class="site-menu-navigation"
            @navigate="mobileMenuOpen = false"
          />
          <SiteHeaderPreferences class="site-menu-preferences" labelled />
        </div>
      </UiPopover>
      <SiteHeaderPreferences v-else />
    </UiSurface>
  </div>
</template>
