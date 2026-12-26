<script setup lang="ts">
import {
  UiAction,
  UiBadge,
  UiButton,
  UiCard,
  UiIconButton,
  UiNotice,
  UiSkeleton,
} from "@neoverse-ui/vue";
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import { NuxtLink } from "#components";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { getPublicActivity } from "~/features/activity/api";
import {
  type ActivityDetail,
  type ActivitySummary,
  activityErrorKey,
  registrationBadgeVariant,
} from "~/features/activity/types";
import type { MessageKey } from "~/i18n";
import ActivityCapacity from "./ActivityCapacity.vue";
import ActivityInfo from "./ActivityInfo.vue";
import ActivityProgram from "./ActivityProgram.vue";

const props = defineProps<{ item: ActivitySummary; now: number; inline: boolean }>();
const emit = defineEmits<{ close: [] }>();
const { t } = useSiteLocale();
const detail = shallowRef<ActivityDetail>();
const current = computed(() => detail.value ?? props.item);
const checkIn = computed(() => current.value.pulse_open && current.value.status === "published");
const remaining = computed(() =>
  current.value.capacity === null ? null : current.value.capacity - current.value.registered_count,
);
const failure = ref<MessageKey>();
const lifetime = new AbortController();
async function load() {
  failure.value = undefined;
  const result = await getPublicActivity(props.item.slug, lifetime.signal);
  if (lifetime.signal.aborted) return;
  if (result.ok) detail.value = result.data;
  else failure.value = result.status === 404 ? "activity.notFound" : activityErrorKey(result.code);
}
onMounted(load);
onBeforeUnmount(() => lifetime.abort());
</script>

<template>
  <UiCard
    as="section"
    :surface="inline ? 'none' : 'auto'"
    class="activity-quick activity-stack"
    :class="{ 'quick-inline': inline }"
    data-testid="activity-preview"
    :aria-label="current.title"
  >
    <template v-if="!inline">
      <UiIconButton
        class="quick-close"
        variant="ghost"
        :label="t('activity.collapse')"
        @click="emit('close')"
        ><SiteIcon name="close" /></UiIconButton
      >
      <ActivityInfo :item="current" :now="now" variant="preview" />
    </template>
    <p v-if="current.summary && (!inline || !checkIn)" class="quick-summary">
      {{ current.summary }}
    </p>
    <div class="activity-toolbar quick-actions">
      <div class="activity-inline-actions">
        <ActivityCapacity :item="current" />
        <UiBadge
          v-if="!inline && current.my_registration_status"
          size="sm"
          :variant="registrationBadgeVariant(current.my_registration_status)"
        >
          {{ t(`activity.reg.${current.my_registration_status}`) }}
        </UiBadge>
        <span v-if="current.waitlisted_count" class="activity-muted">{{
          t("activity.waitlistCount", { count: current.waitlisted_count })
        }}</span>
      </div>
      <div class="activity-inline-actions">
        <UiAction
          v-if="!checkIn"
          :as="NuxtLink"
          :to="`/activities/${current.slug}`"
          variant="secondary"
        >
          {{ t("activity.tabOverview") }}
        </UiAction>
        <UiAction
          v-else
          :as="NuxtLink"
          :to="`/activities/${current.slug}/checkin`"
          :title="t('activity.enterPulse')"
          variant="primary"
        >
          <template #leading><SiteIcon name="scan" /></template>{{ t("activity.checkIn") }}
        </UiAction>
      </div>
    </div>
    <p v-if="current.registration_open && !current.my_registration_status" class="activity-meta">
      <strong v-if="remaining === 0" class="quick-full">
        {{ t(current.waitlist_enabled ? "activity.fullWaitlist" : "activity.error.activity_full") }}
      </strong>
      <template v-else>
        <strong v-if="remaining !== null">{{
          t("activity.remainingSeats", { count: remaining })
        }}</strong>
        {{
          t(
            `activity.eligibility.${current.visibility === "member" ? "active_member" : current.eligibility}`,
          )
        }}
      </template>
    </p>
    <div class="quick-program" aria-live="polite">
      <div v-if="failure" class="activity-inline-actions">
        <UiNotice variant="warning">{{ t(failure) }}</UiNotice>
        <UiButton size="sm" variant="secondary" @click="load">{{ t("activity.retry") }}</UiButton>
      </div>
      <div
        v-else-if="!detail"
        class="activity-stack"
        role="status"
        :aria-label="t('activity.loading')"
      >
        <UiSkeleton variant="title" width="30%" effect="none" />
        <UiSkeleton variant="rect" height="1.25rem" effect="none" />
        <UiSkeleton width="72%" effect="none" />
      </div>
      <ActivityProgram v-else-if="detail.agenda.length" :detail="detail" :now="now" />
      <span v-else class="activity-muted">{{ t("activity.noAgenda") }}</span>
    </div>
    <button
      v-if="inline"
      class="activity-text-button quick-collapse"
      type="button"
      @click="emit('close')"
    >
      {{ t("activity.collapse") }} <SiteIcon name="chevron" aria-hidden="true" />
    </button>
  </UiCard>
</template>

<style scoped>
.activity-quick {
  position: relative;
  padding: clamp(var(--neoverse-space-4), 2vw, var(--neoverse-space-6));
  max-block-size: calc(100dvh - var(--activity-top) - var(--neoverse-space-4));
  overflow: auto;
  scrollbar-width: thin;
}
.quick-close {
  position: absolute;
  inset-block-start: var(--neoverse-space-3);
  inset-inline-end: var(--neoverse-space-3);
}
.activity-quick :deep(.activity-labels) {
  padding-inline-end: var(--neoverse-space-10);
}
.activity-quick :deep(h2) {
  font-size: clamp(1.25rem, 1.95vw, 1.625rem);
}
.quick-summary {
  font-size: var(--neoverse-font-size-sm);
  line-height: var(--neoverse-line-height-relaxed);
  color: var(--neoverse-color-text-secondary);
}
.quick-actions {
  --neoverse-button-height-md: var(--neoverse-space-10);
}
.quick-inline .quick-actions {
  --neoverse-button-padding-inline-md: var(--neoverse-space-2);
  gap: var(--neoverse-space-2);
}
.quick-actions [data-icon] {
  height: 1.125rem;
  width: 1.125rem;
}
.quick-actions > :last-child {
  margin-inline-start: auto;
}
.quick-full {
  color: var(--neoverse-effect-status-warning-text);
}
.quick-program {
  min-inline-size: 0;
  padding-block-start: var(--neoverse-space-2);
}
.activity-quick.quick-inline {
  padding: var(--neoverse-space-3);
  padding-block-start: 0;
  border-radius: 0;
  max-block-size: none;
  overflow: visible;
  gap: var(--neoverse-space-3);
}
.quick-collapse {
  justify-self: center;
  min-block-size: var(--neoverse-space-10);
}
.quick-collapse [data-icon] {
  rotate: -90deg;
}
@media (prefers-reduced-motion: no-preference) {
  .activity-quick:not(.quick-inline) {
    animation: activity-preview-in var(--activity-move);
  }
}
@keyframes activity-preview-in {
  from {
    opacity: 0;
    transform: translateX(var(--neoverse-motion-distance-mid));
  }
}
</style>
