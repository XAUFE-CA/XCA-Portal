<script setup lang="ts">
import {
  motionRoles,
  prefersReducedMotion,
  resolveMotionDuration,
  resolveMotionEasing,
} from "@neoverse-ui/motion";
import { UiAvatar, UiButton, UiCard, UiSidebar, UiSkeleton } from "@neoverse-ui/vue";
import { computed, onBeforeUnmount, onMounted, ref, watch, watchEffect } from "vue";
import type { RouteLocationNormalized } from "vue-router";
import AccountNavigation from "~/components/account/AccountNavigation.vue";
import AccountReveal from "~/components/account/AccountReveal.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { ACCOUNT_ROUTE, PROFILE_SETUP_ROUTE } from "~/config/site";
import { type AccountSection, accountSection, accountSections } from "~/features/account/sections";
import type { AdminModule } from "~/features/admin/modules";
import type { Permission } from "~/features/authorization/client";
import "./account-shell.css";

const props = defineProps<{
  checking: boolean;
  section?: AccountSection;
  module?: AdminModule;
  identity?: { label: string; user: string } | null;
  can?: (permission: Permission) => boolean;
}>();
const { t } = useSiteLocale();
const router = useRouter();
const { currentRoute } = router;
const mobile = ref(false);
function isSettings(route: RouteLocationNormalized) {
  return (
    route.path.replace(/\/$/, "") === ACCOUNT_ROUTE &&
    accountSection(route.query.section) === "overview" &&
    route.query.section !== "overview"
  );
}
const settings = computed(() => mobile.value && !!props.section && isSettings(currentRoute.value));
function returnToSettings() {
  if (window.history.state?.back === ACCOUNT_ROUTE) router.back();
  else void router.replace(ACCOUNT_ROUTE);
}
const title = computed(() => {
  if (settings.value) return t("accountCenter.heading");
  if (props.module) return t(`admin.${props.module}`);
  return props.section ? t(`accountCenter.${props.section}`) : t("accountCenter.heading");
});
const compact = useState("account-sidebar-compact", () => false);
const accountSidebar = useState("xca-account-sidebar", () => true);
const content = ref<HTMLElement>();
let movement: Animation | undefined;

// Hand off at the same opacity without a blank frame or a snapshot of private content.
// 两个页面以相同透明度交接，避免空白帧，也不为私人内容保留快照。
function glide(pane: HTMLElement, list: boolean, phase: "enter" | "exit") {
  const timing = motionRoles[phase];
  const edge = {
    opacity: "var(--neoverse-motion-page-backdrop-opacity)",
    translate: list
      ? "calc(-1 * var(--neoverse-motion-page-glide-distance))"
      : "var(--neoverse-motion-page-glide-distance)",
  };
  const start: Keyframe = {};
  if (phase === "exit" && movement?.playState === "running") {
    const style = getComputedStyle(pane);
    start.opacity = style.opacity;
    start.translate = style.translate;
  }
  movement?.cancel();
  movement = pane.animate(phase === "enter" ? [edge, {}] : [start, edge], {
    duration: resolveMotionDuration(timing.duration, pane),
    easing: resolveMotionEasing(timing.easing, pane),
    fill: phase === "exit" ? "forwards" : "none",
  });
  return movement;
}
if (import.meta.client) {
  let leaving: RouteLocationNormalized | undefined;
  onBeforeUnmount(
    router.beforeResolve(async (to, from) => {
      if (
        !mobile.value ||
        !props.identity ||
        to.matched[0] !== from.matched[0] ||
        to.matched.at(-1)?.path === PROFILE_SETUP_ROUTE ||
        isSettings(to) === isSettings(from) ||
        !content.value?.animate ||
        document.hidden ||
        prefersReducedMotion()
      )
        return;
      leaving = to;
      const exit = glide(content.value, isSettings(from), "exit");
      try {
        await exit.finished;
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "AbortError")) throw error;
      }
    }),
  );
  onBeforeUnmount(
    router.afterEach((to, _from, failure) => {
      if (leaving !== to) return;
      leaving = undefined;
      if (failure || !mobile.value || !props.identity || !content.value || prefersReducedMotion()) {
        movement?.cancel();
        return;
      }
      glide(content.value, isSettings(to), "enter");
    }),
  );
  onBeforeUnmount(() => movement?.cancel());
}
let media: MediaQueryList | undefined;
function updateLayout() {
  mobile.value = !!media?.matches;
  movement?.cancel();
}
watchEffect(() => {
  accountSidebar.value = !mobile.value && Boolean(props.checking || props.identity);
});
onMounted(() => {
  media = window.matchMedia("(max-width: 54rem)");
  updateLayout();
  media.addEventListener("change", updateLayout);
});
onBeforeUnmount(() => media?.removeEventListener("change", updateLayout));
watch(
  () => currentRoute.value.fullPath,
  () => content.value?.focus({ preventScroll: mobile.value }),
  { flush: "post" },
);
</script>

<template>
  <div class="account-shell" :class="{ 'account-shell--single': !identity && !checking }">
    <UiCard v-if="!mobile && (checking || identity)" class="workspace-sidebar" surface="auto">
      <AccountReveal :loading="checking" :label="t('accountCenter.navigation')">
        <template #skeleton>
          <div class="workspace-rail workspace-placeholder" :data-collapsed="compact || undefined">
            <div class="workspace-user">
              <UiSkeleton variant="avatar" width="var(--neoverse-avatar-size-sm)" />
              <UiSkeleton v-if="!compact" width="55%" :lines="2" />
            </div>
            <div v-for="item in accountSections" :key="item" class="workspace-placeholder__item">
              <UiSkeleton variant="rect" width="1.2em" height="1.2em" />
              <UiSkeleton v-if="!compact" width="54%" />
            </div>
          </div>
        </template>
        <UiSidebar
          v-if="identity"
          v-model:collapsed="compact"
          class="workspace-rail"
          :aria-label="t('accountCenter.navigation')"
          :expand-label="t('accountCenter.expand')"
          :collapse-label="t('accountCenter.collapse')"
        >
          <template #header>
            <div class="workspace-user" :title="`${identity.label} · @${identity.user}`">
              <UiAvatar :name="identity.label" size="sm" shape="circle" />
              <div v-if="!compact">
                <strong>{{ identity.label }}</strong>
                <small>@{{ identity.user }}</small>
              </div>
            </div>
          </template>
          <AccountNavigation :section="section" :module="module" :can="can" :compact="compact" />
        </UiSidebar>
      </AccountReveal>
    </UiCard>
    <section
      ref="content"
      class="workspace-main"
      :class="{ 'workspace-main--settings': settings }"
      tabindex="-1"
      aria-labelledby="workspace-title"
    >
      <header class="workspace-heading">
        <UiButton
          v-if="mobile && !settings && (identity || checking)"
          class="workspace-back"
          variant="ghost"
          :aria-label="t('accountCenter.back')"
          :title="t('accountCenter.back')"
          @click="returnToSettings"
        >
          <SiteIcon name="chevron" />
        </UiButton>
        <h1 id="workspace-title">{{ title }}</h1>
      </header>
      <slot :settings="settings" />
      <AccountNavigation v-if="settings && identity" :can="can" settings />
    </section>
  </div>
</template>
