<script setup lang="ts">
import { UiContextMenu, UiToast } from "@neoverse-ui/vue";
import { onBeforeUnmount, onMounted } from "vue";
import { guardMenuSurface } from "../presentation/interaction/menu-surface";
import type { ContextMenuState } from "../presentation/useContextMenu";

// The region owns the state; this shell only renders it, so two mounts cannot
// diverge into separate open flags for the same panel.
// 状态由区域持有，此壳只负责渲染，因此两处挂载不会各自维护同一面板的打开标志。
const props = defineProps<{ menu: ContextMenuState }>();
const { t } = useSiteLocale();

// The panel leaves its region for the top layer, so only a document-level guard watches
// right-clicks that land on its rows.
// 面板离开所属区域进入顶层，因此只有文档级守卫能监视落在其行上的右键。
let releaseSurface: (() => void) | undefined;
onMounted(() => {
  releaseSurface = guardMenuSurface(document);
});
onBeforeUnmount(() => {
  releaseSurface?.();
  releaseSurface = undefined;
});
</script>

<template>
  <UiContextMenu
    v-bind="{ ariaLabel: props.menu.label.value }"
    :open="props.menu.isOpen.value"
    :point="props.menu.point.value"
    :auto-focus="props.menu.autoFocus.value"
    :focus-return="props.menu.focusReturn.value ?? undefined"
    :entries="props.menu.entries.value"
    class="xca-context-menu"
    @update:open="props.menu.isOpen.value = $event"
    @select="props.menu.select($event.id)"
  />
  <UiToast
    :key="props.menu.statusKey.value"
    :open="Boolean(props.menu.status.value)"
    :message="props.menu.status.value"
    :dismiss-label="t('contextMenu.dismiss')"
    :duration="props.menu.statusPersistent.value ? 0 : undefined"
    @update:open="!$event && props.menu.dismissStatus()"
  />
</template>
