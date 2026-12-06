<script setup lang="ts">
import { defaultMaterial, materialAttribute } from "@neoverse-ui/tokens";

const { locale, t } = useSiteLocale();
const { theme } = useSiteTheme();
// Only register the initial theme here; interactive changes apply inside the view transition.
// 此处仅注册首屏主题，交互切换由视图过渡内部应用。
if (import.meta.server) useHead({ htmlAttrs: { "data-theme": theme.value } });
// The document declares the default material scope; a subtree may override the shared attribute.
// 文档声明默认材质作用域；子树可用共享属性覆盖。
useHead(() => ({
  htmlAttrs: { lang: locale.value, [materialAttribute]: defaultMaterial },
  title: t("home.title"),
}));
</script>

<template>
  <NuxtRouteAnnouncer />
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
