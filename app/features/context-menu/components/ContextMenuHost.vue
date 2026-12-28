<script setup lang="ts">
import { UiContextMenu, UiToast } from "@neoverse-ui/vue";
import type { ContextMenuState } from "../presentation/useContextMenu";

// The region owns the state; this shell only renders it, so two mounts cannot
// diverge into separate open flags for the same panel.
// 状态由区域持有，此壳只负责渲染，因此两处挂载不会各自维护同一面板的打开标志。
const props = defineProps<{ menu: ContextMenuState }>();
const { t } = useSiteLocale();

// Read the resolved --xca-dock-clearance in CSS pixels whenever either menu level repositions.
// 每次定位主菜单或二级菜单时，按 CSS 像素读取已解析的 --xca-dock-clearance。
const viewportInsets = {
  get bottom() {
    if (!props.menu.isOpen.value) return 0;
    const dock = document.querySelector<HTMLElement>(".site-navigation--dock");
    if (!dock?.offsetHeight) return 0;
    return Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingBlockEnd) || 0;
  },
};
</script>

<template>
  <UiContextMenu
    v-bind="{ ariaLabel: props.menu.label.value }"
    :open="props.menu.isOpen.value"
    :point="props.menu.point.value"
    :viewport-insets="viewportInsets"
    :auto-focus="props.menu.autoFocus.value"
    :focus-return="props.menu.focusReturn.value ?? undefined"
    :entries="props.menu.entries.value"
    @update:open="props.menu.isOpen.value = $event"
    @select="props.menu.select($event.id)"
  />
  <UiToast
    :reset-key="props.menu.statusKey.value"
    :open="!!props.menu.status.value"
    :message="props.menu.status.value"
    :dismiss-label="t('contextMenu.dismiss')"
    :duration="props.menu.statusPersistent.value ? 0 : undefined"
    @update:open="!$event && props.menu.dismissStatus()"
  />
</template>
