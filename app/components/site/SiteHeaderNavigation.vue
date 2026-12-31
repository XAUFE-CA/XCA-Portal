<script setup lang="ts">
import { presenceAppearClassName, presenceDataAttribute } from "@neoverse-ui/motion";
import { UiDock, UiNavigationItem, UiTabs, useDockSelection } from "@neoverse-ui/vue";
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import "./site-navigation.css";
import { ACCOUNT_ROUTE, SITE } from "~/config/site";
import { ContextMenuHost, useNavigationMenu } from "~/features/context-menu";
import SiteIcon from "./SiteIcon.vue";

const props = defineProps<{
  account: boolean;
  docked: boolean | undefined;
  keyboardOpen: boolean;
}>();
const emit = defineEmits<{ navigate: [] }>();
const { t } = useSiteLocale();
const router = useRouter();
const {
  selected: selectedPath,
  pending,
  navigate: selectDestination,
} = useDockSelection(() => {
  const path = router.currentRoute.value.path;
  if (path === SITE.routes.vibeSubmit) return SITE.routes.vibe;
  if (path.startsWith(`${SITE.routes.activities}/`)) return SITE.routes.activities;
  if (path.startsWith(`${ACCOUNT_ROUTE}/`)) return ACCOUNT_ROUTE;
  return path === "/admin" || path.startsWith("/admin/") ? ACCOUNT_ROUTE : path;
});
const menu = useNavigationMenu();
const navigation = ref<HTMLElement | null>(null);
const options = computed(() => [
  ...SITE.navigation.map((item) => ({
    value: SITE.routes[item.route],
    label: t(item.label),
    icon: item.icon,
  })),
  // A signed-out visitor never sees the account tab, so the route stays reachable through
  // the terminal alone until a session exists.
  // 未登录访客看不到个人中心标签，因此在会话建立前只能通过终端进入该路由。
  ...(props.account
    ? [{ value: ACCOUNT_ROUTE, label: t("account.personal"), icon: "profile" as const }]
    : []),
]);

function bindRegion(element: Element | object | null) {
  navigation.value = element instanceof HTMLElement ? element : null;
}

watch(
  [navigation, () => props.docked],
  ([root, docked]) => {
    // The mobile Dock only handles activation and horizontal dragging.
    // 移动端 Dock 只负责点按与横向拖动，不绑定站点上下文菜单。
    menu.regionRef(docked ? null : root);
    if (docked) menu.isOpen.value = false;
  },
  { flush: "post" },
);

function tabs() {
  return [
    ...(navigation.value?.querySelectorAll<HTMLElement>('[role="tab"], .site-navigation__dock a') ??
      []),
  ];
}

// A tab that joins the list arrives through the shared presence engine while the header's
// size motion slides the surviving tabs to their new places.
// 新加入的标签经由共享出现动效入场，页头尺寸动效同时把既有标签滑动到新位置。
watch(
  () => props.account,
  async (signedIn, previous) => {
    if (signedIn === previous) return;
    const before = new Set(tabs());
    await nextTick();
    for (const tab of tabs()) {
      if (before.has(tab)) continue;
      tab.classList.add(presenceAppearClassName);
      tab.setAttribute(presenceDataAttribute, "fade");
      // The shell can keep growing after the tab finishes fading in.
      // 标签淡入结束后，外框可能仍在展开。裁切跟随外框动画的结束或取消。
      const resize = tab.closest(".site-navigation__tabs")?.getAnimations()[0];
      if (!resize) continue;
      tab.setAttribute("data-xca-joining", "");
      const release = () => tab.removeAttribute("data-xca-joining");
      void resize.finished.then(release, release);
    }
  },
);

if (import.meta.client) {
  const { $prepareTabTransition } = useNuxtApp();
  onBeforeUnmount(
    router.beforeEach((to, from) => {
      if (!props.docked && pending.value === to.fullPath && to.path !== from.path)
        $prepareTabTransition(to);
    }),
  );
}

function navigate(path: string) {
  if (pending.value === path) return;
  return selectDestination(path, () => {
    emit("navigate");
    // Returning to the committed tab must cancel a pending capture without adding history.
    // 返回尚未离开的标签也要打断待处理的快照，但不新增历史记录。
    return router.currentRoute.value.fullPath === path
      ? router.replace({ path, force: true })
      : router.push(path);
  });
}
</script>

<template>
  <nav
    v-show="!docked || !keyboardOpen"
    :ref="bindRegion"
    class="site-navigation"
    :class="{ 'site-navigation--dock': docked }"
    :aria-label="t('nav.label')"
    @contextmenu="docked && $event.preventDefault()"
  >
    <ContextMenuHost v-if="!docked" :menu="menu" />
    <!-- CSS picks the first frame before the viewport is known; hydration keeps only that control.
         首帧由 CSS 按视口选择，水合后只保留当前导航。 -->
    <UiDock
      v-if="docked !== false"
      as="div"
      layout="stacked"
      shape="pill"
      class="site-navigation__dock"
      :style="{ '--xca-dock-max-items': SITE.navigation.length + 1 }"
    >
      <UiNavigationItem
        v-for="item in options"
        :key="item.value"
        :href="item.value"
        :label="item.label"
        :active="selectedPath === item.value"
        @click.left.exact.prevent="navigate(item.value)"
      >
        <template #icon><SiteIcon :name="item.icon" aria-hidden="true" /></template>
      </UiNavigationItem>
    </UiDock>
    <UiTabs
      v-if="!docked"
      class="site-navigation__tabs"
      data-neoverse-size-motion
      variant="pill"
      panel-id="main-content"
      :options="options"
      :model-value="selectedPath"
      v-bind="{ ariaLabel: t('nav.label') }"
      @update:model-value="navigate"
      @reselect="navigate"
    />
  </nav>
</template>
