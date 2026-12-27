<script setup lang="ts">
import { UiBadge, UiSurface } from "@neoverse-ui/vue";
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
    <li v-for="(res, idx) in items" :key="idx">
      <UiSurface
        as="a"
        surface="auto"
        :href="res.url"
        target="_blank"
        rel="noopener noreferrer"
        class="resource-card"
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
        <span class="resource-arrow" aria-hidden="true">↗</span>
      </UiSurface>
    </li>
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
  border-radius: var(--neoverse-radius-lg);
  color: inherit;
  text-decoration: none;
}

.resource-card:focus-visible {
  background: var(--neoverse-color-accent-soft);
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
  display: grid;
  place-items: center;
  inline-size: var(--neoverse-space-7);
  block-size: var(--neoverse-space-7);
  border-radius: var(--neoverse-radius-md);
  color: var(--neoverse-color-text-secondary);
  font-size: var(--neoverse-font-size-md);
  line-height: 1;
}

@media (hover: hover) {
  .resource-card:hover {
    background: var(--neoverse-color-accent-soft);
  }
  .resource-card:hover :is(.resource-title, .resource-arrow) {
    color: var(--neoverse-prose-link-foreground);
  }
}

@media (prefers-reduced-motion: no-preference) {
  .resource-card,
  .resource-title,
  .resource-arrow {
    transition:
      background-color var(--neoverse-motion-duration-fast) var(--neoverse-motion-easing-standard),
      color var(--neoverse-motion-duration-fast) var(--neoverse-motion-easing-standard),
      transform var(--neoverse-motion-duration-fast) var(--neoverse-motion-easing-standard);
  }
}

@media (hover: hover) and (prefers-reduced-motion: no-preference) {
  .resource-card:hover .resource-arrow {
    transform: translate(2px, -2px);
  }
}
</style>
