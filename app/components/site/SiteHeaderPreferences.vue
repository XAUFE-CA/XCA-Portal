<script setup lang="ts">
import { type SegmentOption, UiControlSurface, UiSegmentedControl } from "@neoverse-ui/vue";
import { type Component, computed, h, ref } from "vue";
import type { SiteTheme } from "~/composables/useSiteTheme";
import { SITE } from "~/config/site";
import { locales } from "~/i18n";
import SiteIcon from "./SiteIcon.vue";

const themeIcons: Record<SiteTheme, Component> = {
  system: () => h(SiteIcon, { name: "system" }),
  light: () => h(SiteIcon, { name: "light" }),
  dark: () => h(SiteIcon, { name: "dark" }),
};

const props = defineProps<{ labelled?: boolean }>();
const { locale, t, setLocale } = useSiteLocale();
const { theme, setTheme } = useSiteTheme();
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
    label: t(`locale.${value}`),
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
          :model-value="locale"
          :aria-label="t('locale.label')"
          @update:model-value="setLocale"
        />
      </UiControlSurface>
    </div>
    <div ref="themeGroup" class="site-preference-group">
      <p v-if="props.labelled" class="site-preference-label">{{ t("theme.label") }}</p>
      <UiControlSurface edge-mode="local">
        <UiSegmentedControl
          surface="none"
          shape="pill"
          variant="icon"
          :options="themeOptions"
          class="site-theme-control"
          :model-value="theme"
          :aria-label="t('theme.label')"
          @update:model-value="selectTheme"
        />
      </UiControlSurface>
    </div>
  </div>
</template>
