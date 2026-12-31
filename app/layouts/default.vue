<script setup lang="ts">
import { attachLayoutSizeMotion } from "@neoverse-ui/motion";
import { UiScrollbar } from "@neoverse-ui/vue";
import { computed, ref, watch } from "vue";
import { useRoute } from "vue-router";
import SiteFooter from "~/components/site/SiteFooter.vue";
import SiteHeader from "~/components/site/SiteHeader.vue";
import SitePreviewNotice from "~/components/site/SitePreviewNotice.vue";
import { ACCOUNT_ROUTE, PROFILE_SETUP_ROUTE, SITE } from "~/config/site";
import VibeBackdrop from "~/features/vibe-hall/VibeBackdrop.vue";

const route = useRoute();
const { locale } = useSiteLocale();
const main = ref<HTMLElement>();
// Only committed translations resize controls. About follows its own async content locale.
// 只在译文提交时调整控件尺寸。关于页由异步正文的语言单独驱动。
watch(main, (root, _, onCleanup) => {
  if (!root) return;
  onCleanup(
    attachLayoutSizeMotion(root, {
      attributes: ["data-xca-locale"],
      rootAttributesOnly: true,
      exclude: ".about-page",
    }),
  );
});
// Keep shell layout classes derived from route and workspace state instead of root :has() rules.
// 由路由和工作区状态推导外壳类，避免顶层 :has() 在点击控件时触发全页样式重算。
const isAccountShell = computed(
  () =>
    route.path !== PROFILE_SETUP_ROUTE &&
    (route.path === ACCOUNT_ROUTE ||
      route.path.startsWith(`${ACCOUNT_ROUTE}/`) ||
      route.path === "/admin" ||
      route.path.startsWith("/admin/")),
);
const accountSidebar = useState("xca-account-sidebar", () => true);
</script>

<template>
  <div
    class="site-shell"
    :class="{
      'site-shell--home': route.path === SITE.routes.home,
      'site-shell--about': route.path === SITE.routes.about,
      'site-shell--activities':
        route.path === SITE.routes.activities ||
        route.path === `${SITE.routes.activities}/${route.params.slug ?? ''}`,
      'site-shell--account': isAccountShell,
      'site-shell--workspace-sidebar': isAccountShell && accountSidebar,
    }"
  >
    <VibeBackdrop v-if="route.path === SITE.routes.vibe || route.path === SITE.routes.vibeSubmit" />
    <SiteHeader />
    <main ref="main" id="main-content" class="site-main" :data-xca-locale="locale">
      <slot />
    </main>
    <SiteFooter />
    <SitePreviewNotice />
    <!-- The rail is server rendered so the shared stylesheet removes the native bar on the
         first paint; teleporting it to body keeps it out of the site layout container's
         clipping and stacking isolation.
         文档滚动条参与服务端渲染，使共享样式表在首帧即移除原生条；通过 Teleport 移到 body
         可避免继承站点布局容器的裁剪和层叠隔离。 -->
    <Teleport to="body">
      <UiScrollbar class="xca-document-scrollbar" />
    </Teleport>
  </div>
</template>
