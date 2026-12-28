<script setup lang="ts">
import { presence, UiBadge } from "@neoverse-ui/vue";
import { computed } from "vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { agendaTiming, liveActivity, minute } from "~/features/activity/schedule";
import type { ActivityDetail } from "~/features/activity/types";

const props = defineProps<{ detail: ActivityDetail; now: number }>();
const { locale, t } = useSiteLocale();
const timing = computed(() => agendaTiming(props.detail));
const live = computed(() => liveActivity(props.detail, props.now));
const clock = computed(
  () =>
    new Intl.DateTimeFormat(locale.value, {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }),
);
const rows = computed(() =>
  props.detail.agenda.map((entry, index) => {
    const slot = timing.value?.slots[index];
    const active = live.value && slot && slot.start <= props.now && props.now < slot.end;
    const done = props.detail.status !== "cancelled" && slot && slot.end <= props.now;
    return { entry, slot, active, done };
  }),
);
</script>

<template>
  <section class="program nv-appear" v-bind="presence('rise')">
    <header class="activity-toolbar">
      <h3>{{ t("activity.tabAgenda") }}</h3>
      <span v-if="live" class="program-live">
        <SiteIcon name="pulse" aria-hidden="true" />
        {{
          t("activity.elapsed", {
            minutes: Math.floor((now - Date.parse(detail.starts_at)) / minute),
          })
        }}
      </span>
      <span v-else-if="timing" class="activity-muted">{{
        t("activity.minutes", { minutes: Math.round((timing.end - timing.start) / minute) })
      }}</span>
    </header>
    <div
      v-if="timing"
      class="program-scale"
      aria-hidden="true"
      :style="{
        '--cursor': live
          ? `${(100 * (now - timing.start)) / (timing.end - timing.start)}%`
          : undefined,
      }"
    >
      <div class="program-meter">
        <template v-for="({ slot, active, done }, index) in rows" :key="index">
          <i
            v-if="slot"
            :class="{ active, done }"
            :style="{
              insetInlineStart: `${(100 * (slot.start - timing.start)) / (timing.end - timing.start)}%`,
              inlineSize: `${(100 * (slot.end - slot.start)) / (timing.end - timing.start)}%`,
              '--elapsed': active
                ? `${(100 * (now - slot.start)) / (slot.end - slot.start)}%`
                : undefined,
            }"
          />
        </template>
        <span v-if="live" class="program-cursor" />
      </div>
      <div class="program-ruler">
        <span>{{ clock.format(timing.start) }}</span>
        <strong v-if="live">{{ clock.format(now) }}</strong>
        <span>{{ clock.format(timing.end) }}</span>
      </div>
    </div>
    <ol>
      <li
        v-for="({ entry, slot, active, done }, index) in rows"
        :key="index"
        :aria-current="active ? 'step' : undefined"
      >
        <span class="program-time">{{ slot ? clock.format(slot.start) : entry.time }}</span>
        <span class="program-name"
          >{{ entry.title }}<small v-if="entry.speaker">{{ entry.speaker }}</small></span
        >
        <UiBadge v-if="active" size="sm" variant="success">{{
          t("activity.scope.ongoing")
        }}</UiBadge>
        <SiteIcon v-else-if="done" name="check" :aria-label="t('activity.status.completed')" />
        <small v-else-if="slot">{{
          t("activity.minutes", { minutes: Math.round((slot.end - slot.start) / minute) })
        }}</small>
      </li>
    </ol>
  </section>
</template>

<style scoped>
.program {
  display: grid;
  gap: var(--neoverse-space-3);
  font-size: var(--neoverse-font-size-sm);
  font-variant-numeric: tabular-nums;
}
.program h3,
.program ol {
  padding: 0;
  margin: 0;
}
.program h3 {
  font-size: var(--neoverse-font-size-md);
}
.program-live {
  display: inline-flex;
  align-items: center;
  gap: var(--neoverse-space-1);
  color: var(--neoverse-effect-status-success-text);
  font-size: var(--neoverse-font-size-xs);
}
.program [data-icon] {
  width: 1.1rem;
  height: 1.1rem;
  color: var(--neoverse-effect-status-success-text);
}
.program-scale {
  padding-block-start: var(--neoverse-space-1);
}
.program-meter {
  position: relative;
  block-size: calc(var(--neoverse-space-3) / 2);
}
.program-meter i {
  position: absolute;
  inset-block: 0;
  background-color: var(--neoverse-progress-track-background);
  clip-path: inset(0 var(--segment-gap, 0) 0 0 round var(--neoverse-progress-track-radius));
}
.program-meter i:not(:last-of-type) {
  --segment-gap: min(var(--neoverse-space-1), 20%);
}
.program-meter .done {
  background-color: var(--neoverse-progress-fill-background);
}
.program-meter .active::before {
  content: "";
  display: block;
  block-size: 100%;
  inline-size: var(--elapsed);
  background-color: var(--neoverse-progress-fill-success);
}
.program-cursor {
  position: absolute;
  inset-block-start: 50%;
  inset-inline-start: var(--cursor);
  translate: -50% -50%;
  inline-size: var(--neoverse-space-3);
  aspect-ratio: 1;
  border-radius: var(--neoverse-radius-pill);
  background-color: var(--neoverse-effect-status-success-text);
}
.program-ruler {
  display: flex;
  justify-content: space-between;
  position: relative;
  color: var(--neoverse-color-text-secondary);
  margin-top: var(--neoverse-space-2);
  font-size: var(--neoverse-font-size-xs);
}
.program-ruler strong {
  position: absolute;
  inset-inline-start: clamp(5em, var(--cursor), 100% - 5em);
  translate: -50% 0;
  color: var(--neoverse-effect-status-success-text);
}
.program li {
  display: grid;
  grid-template-columns: minmax(3em, max-content) minmax(0, 1fr) auto;
  gap: var(--neoverse-space-3);
  align-items: baseline;
  padding-block: var(--neoverse-space-3);
}
.program li:last-child {
  padding-bottom: 0;
}
.program li [data-icon] {
  align-self: center;
}
.program-time {
  color: var(--neoverse-color-text-secondary);
  max-inline-size: 7em;
}
.program-name {
  font-weight: var(--neoverse-font-weight-medium);
}
.program small {
  display: block;
  color: var(--neoverse-color-text-secondary);
  font-size: var(--neoverse-font-size-xs);
}
.program [aria-current] :is(.program-time, .program-name) {
  color: var(--neoverse-effect-status-success-text);
  font-weight: var(--neoverse-font-weight-semibold);
}
@media (max-width: 40rem) {
  .program li {
    gap: var(--neoverse-space-2);
    padding-block: var(--neoverse-space-2);
  }
  .program-time {
    max-inline-size: 4em;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .program-meter .active::before {
    transition: inline-size var(--activity-fast);
  }
  .program-cursor,
  .program-ruler strong {
    transition: inset-inline-start var(--activity-fast);
  }
}
</style>
