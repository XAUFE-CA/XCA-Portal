<script setup lang="ts">
import { type SegmentOption, UiControlSurface, UiSegmentedControl } from "@neoverse-ui/vue";
import { type Component, computed, h, ref, watch } from "vue";
import type { SiteTheme } from "~/composables/useSiteTheme";
import { SITE } from "~/config/site";
import { locales } from "~/i18n";
import SiteIcon from "./SiteIcon.vue";

const props = defineProps<{ labelled?: boolean }>();
const { selectedLocale, t, setLocale } = useSiteLocale();
const { theme, setTheme } = useSiteTheme();

// Keep the standard mode shapes: selection motion is a spring pop on the current segment, so
// the sun, moon and monitor never swap silhouettes or leave an unfamiliar state selected.
// 保持标准模式外形：选中动效是当前分段的弹簧回弹，太阳、月亮与显示器不换轮廓，
// 也不会停在陌生形状上。
const themeIcons: Record<SiteTheme, Component> = {
  system: () => h(SiteIcon, { name: "system" }),
  light: () => h(SiteIcon, { name: "light" }),
  dark: () => h(SiteIcon, { name: "dark" }),
};
const themeAnimated = ref(false);
watch(theme, () => {
  themeAnimated.value = true;
});
const themeGroup = ref<HTMLElement | null>(null);
const themeOptions = computed<SegmentOption[]>(() =>
  SITE.themes.map((value) => ({
    value,
    label: t(`theme.${value}`),
    ariaLabel: t(`theme.${value}`),
    icon: themeIcons[value],
  })),
);
const localeOptions = computed<SegmentOption[]>(() =>
  locales.map((value) => ({
    value,
    label: t(`locale.short.${value}`),
    ariaLabel: t(`locale.${value}`),
  })),
);
function selectTheme(value: string) {
  if (value !== "light" && value !== "dark" && value !== "system") return;
  const index = SITE.themes.indexOf(value);
  const origin =
    themeGroup.value?.querySelectorAll<HTMLElement>("[role=radio]")[index] ??
    themeGroup.value ??
    undefined;
  setTheme(value, { origin });
}
</script>

<template>
  <div class="site-controls">
    <div class="site-preference-group">
      <p v-if="props.labelled" class="site-preference-label">{{ t("locale.label") }}</p>
      <UiControlSurface edge-mode="local">
        <UiSegmentedControl
          surface="none"
          shape="pill"
          variant="language"
          :options="localeOptions"
          :model-value="selectedLocale"
          :aria-label="t('locale.label')"
          @update:model-value="setLocale"
        />
      </UiControlSurface>
    </div>
    <div ref="themeGroup" class="site-preference-group" data-xca-theme-origin>
      <p v-if="props.labelled" class="site-preference-label">{{ t("theme.label") }}</p>
      <UiControlSurface edge-mode="local">
        <UiSegmentedControl
          surface="none"
          shape="pill"
          variant="icon"
          :options="themeOptions"
          :class="['site-theme-control', { 'site-theme-control--animated': themeAnimated }]"
          :model-value="theme"
          :aria-label="t('theme.label')"
          @update:model-value="selectTheme"
        />
      </UiControlSurface>
    </div>
  </div>
</template>
