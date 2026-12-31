<script setup lang="ts">
import { UiBadge, UiSurface } from "@neoverse-ui/vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { type ActivityResourceLink, isActivityResourceKind } from "~/features/activity/types";

defineProps<{ items: readonly ActivityResourceLink[] }>();
const { t } = useSiteLocale();

function kindLabel(kind: string) {
  return isActivityResourceKind(kind) ? t(`activity.resourceKind.${kind}`) : kind;
}

function kindVariant(kind: string) {
  switch (kind) {
    case "slides":
    case "video":
      return "info" as const;
    case "repo":
      return "success" as const;
    default:
      return "neutral" as const;
  }
}

function displayHost(raw: string) {
  try {
    const url = new URL(raw);
    const path = url.pathname === "/" ? "" : url.pathname.replace(/\/$/, "");
    return `${url.hostname}${path}`;
  } catch {
    return raw;
  }
}
</script>

<template>
  <ul class="resource-list" data-testid="activity-resource-list">
    <UiSurface
      v-for="(res, idx) in items"
      :key="idx"
      as="li"
      surface="auto"
      glass-nesting="inherit"
    >
      <a
        :href="res.url"
        target="_blank"
        rel="noopener noreferrer"
        class="resource-card ui-hover-wash"
        data-testid="activity-resource-card"
      >
        <div class="resource-main">
          <div class="resource-header">
            <strong class="resource-title">{{ res.title }}</strong>
            <UiBadge v-if="res.kind" :variant="kindVariant(res.kind)" size="sm">
              {{ kindLabel(res.kind) }}
            </UiBadge>
          </div>
          <span class="resource-host">{{ displayHost(res.url) }}</span>
        </div>
        <SiteIcon class="resource-arrow" name="arrow" aria-hidden="true" />
      </a>
    </UiSurface>
  </ul>
</template>

<style scoped>
.resource-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--neoverse-space-2);
}

.resource-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--neoverse-space-3);
  padding: var(--neoverse-space-3) var(--neoverse-space-4);
  border-radius: inherit;
  corner-shape: inherit;
}

.resource-main {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--neoverse-space-1);
  min-inline-size: 0;
}

.resource-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--neoverse-space-2);
  min-inline-size: 0;
}

.resource-title {
  font-weight: var(--neoverse-font-weight-semibold);
  color: var(--neoverse-color-text-primary);
  overflow-wrap: anywhere;
}

.resource-host {
  font-size: var(--neoverse-font-size-xs);
  color: var(--neoverse-color-text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.resource-arrow {
  inline-size: var(--neoverse-icon-size-md);
  block-size: var(--neoverse-icon-size-md);
  color: var(--neoverse-color-text-secondary);
  rotate: -45deg;
}
</style>
