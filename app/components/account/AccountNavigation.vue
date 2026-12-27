<script setup lang="ts">
import { UiAction, UiCard, UiNavigationItem } from "@neoverse-ui/vue";
import { computed, onBeforeUnmount, onMounted, onUpdated, ref } from "vue";
import { NuxtLink } from "#components";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { ACCOUNT_ROUTE, SITE } from "~/config/site";
import { type AccountSection, accountLink, accountSections } from "~/features/account/sections";
import { type AdminModule, adminModules, allowsModule } from "~/features/admin/modules";
import type { Permission } from "~/features/authorization/client";

type Entry = {
  to: string;
  label: string;
  icon: InstanceType<typeof SiteIcon>["$props"]["name"];
  active?: boolean;
  testId?: string;
};
const props = defineProps<{
  compact?: boolean;
  settings?: boolean;
  section?: AccountSection;
  module?: AdminModule;
  can?: (permission: Permission) => boolean;
}>();
const { t } = useSiteLocale();
const groups = computed(() => {
  const personal: Entry[] = accountSections.map((item) => ({
    to:
      props.settings && item === "overview"
        ? `${ACCOUNT_ROUTE}?section=overview`
        : accountLink(item),
    label: t(`accountCenter.${item}`),
    icon: item,
    active: props.section === item,
  }));
  const groups = [
    {
      title: t(props.settings ? "accountCenter.settings" : "accountCenter.heading"),
      label: t("accountCenter.heading"),
      entries: personal,
    },
  ];
  const can = props.can;
  if (!can) return groups;
  const management: Entry[] = adminModules
    .filter(({ name }) => allowsModule(name, can))
    .map(({ name, path }) => ({
      to: path,
      label: t(`admin.${name}`),
      icon: name === "overview" ? "metrics" : name,
      active: props.module === name,
      testId: name === "overview" ? "account-admin-entry" : undefined,
    }));
  if (can("gallery.review")) {
    management.push({
      to: `${SITE.routes.vibeSubmit}#reviews`,
      label: t("vibe.reviewQueue"),
      icon: "applications",
    });
  }
  if (management.length) {
    groups.push({ title: t("admin.title"), label: t("admin.nav"), entries: management });
  }
  return groups;
});

const rail = ref<HTMLElement>();
function revealCurrent() {
  rail.value
    ?.querySelector<HTMLElement>('a[aria-current="page"]')
    ?.scrollIntoView({ block: "nearest" });
}
if (!props.settings) {
  onMounted(() => {
    revealCurrent();
    window.addEventListener("resize", revealCurrent);
  });
  onUpdated(revealCurrent);
  onBeforeUnmount(() => window.removeEventListener("resize", revealCurrent));
}
</script>

<template>
  <template v-if="settings">
    <div v-for="group in groups" :key="group.label" class="workspace-settings">
      <h2>{{ group.title }}</h2>
      <UiCard as="nav" surface="auto" :aria-label="group.label" class="workspace-options">
        <ul>
          <li v-for="entry in group.entries" :key="entry.to">
            <UiAction
              :as="NuxtLink"
              :to="entry.to"
              :prefetch="false"
              :data-testid="entry.testId"
              class="workspace-option"
              variant="ghost"
              aria-current="false"
            >
              <template #leading><SiteIcon :name="entry.icon" /></template>
              {{ entry.label }}
              <template #trailing><SiteIcon name="chevron" /></template>
            </UiAction>
          </li>
        </ul>
      </UiCard>
    </div>
  </template>
  <div v-else ref="rail">
    <nav
      v-for="group in groups"
      :key="group.label"
      class="workspace-group"
      :class="{ 'workspace-group--compact': compact }"
      :aria-label="group.label"
      data-neoverse-selection-group
    >
      <p v-if="!compact">{{ group.title }}</p>
      <UiNavigationItem
        v-for="entry in group.entries"
        :key="entry.to"
        :as="NuxtLink"
        :to="entry.to"
        :label="entry.label"
        :title="compact ? entry.label : undefined"
        :active="entry.active"
        :aria-current="entry.active ? 'page' : 'false'"
        :data-testid="entry.testId"
        :compact="compact"
        :stretch="!compact"
        :prefetch="false"
        indicator-placement="start"
      >
        <template #icon><SiteIcon :name="entry.icon" /></template>
      </UiNavigationItem>
    </nav>
  </div>
</template>

<style scoped>
.workspace-settings h2 {
  margin: var(--neoverse-space-1) var(--neoverse-space-3) var(--neoverse-space-2);
  color: var(--neoverse-color-text-secondary);
  font-size: var(--neoverse-font-size-sm);
  font-weight: var(--neoverse-font-weight-semibold);
}
.workspace-options {
  padding: var(--neoverse-space-1);
}
.workspace-options ul {
  list-style: none;
  padding: 0;
  margin: 0;
}
.workspace-options li {
  position: relative;
}
.workspace-option {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  justify-items: start;
  gap: var(--neoverse-space-3);
  min-block-size: var(--neoverse-space-12);
  padding-inline: var(--neoverse-space-3);
  font-size: var(--neoverse-font-size-md);
  font-weight: var(--neoverse-font-weight-medium);
}
.workspace-options li + li::before {
  content: "";
  position: absolute;
  inset-block-start: 0;
  inset-inline: var(--neoverse-space-11) var(--neoverse-space-3);
  border-block-start: var(--neoverse-border-width-thin) solid var(--neoverse-color-border-subtle);
}
.workspace-option svg {
  color: var(--neoverse-color-accent-primary);
}
.workspace-option [data-icon="chevron"] {
  color: var(--neoverse-color-text-muted);
}
.workspace-group {
  display: grid;
  gap: var(--neoverse-sidebar-gap);
  padding-block-start: var(--neoverse-space-4);
}
.workspace-group p {
  margin: 0 var(--neoverse-space-2) var(--neoverse-space-2);
  color: var(--neoverse-color-text-muted);
  font-size: var(--neoverse-font-size-xs);
  line-height: var(--neoverse-line-height-snug);
}
.workspace-group > a {
  scroll-margin-block: var(--neoverse-sidebar-gap);
}
.workspace-group--compact {
  justify-items: center;
  padding-block-start: var(--neoverse-space-2);
}
.workspace-group + .workspace-group {
  margin-block-start: var(--neoverse-space-2);
  border-block-start: var(--neoverse-border-width-thin) solid var(--neoverse-color-border-subtle);
}
</style>
