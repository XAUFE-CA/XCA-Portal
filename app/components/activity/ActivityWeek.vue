<script setup lang="ts">
import { UiButton, UiCard, UiIconButton } from "@neoverse-ui/vue";
import { computed, nextTick, ref, useId, useTemplateRef, watch } from "vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { type ActivityGroups, activityDay, liveActivity } from "~/features/activity/schedule";
import ActivityCalendar from "./ActivityCalendar.vue";

const props = defineProps<{
  groups: ActivityGroups;
  focus: number;
  selected?: number;
  now: number;
}>();
const emit = defineEmits<{ select: [day?: number] }>();
const calendar = defineModel<Date>("calendar");
const trigger = useTemplateRef<HTMLButtonElement>("trigger");
const strip = useTemplateRef<HTMLDivElement>("strip");
const calendarId = useId();
const monthId = useId();
const { t, locale } = useSiteLocale();
const start = ref(activityDay(props.focus, -2));
watch(
  () => props.focus,
  (day) => {
    if (day < start.value || day >= activityDay(start.value, 7)) start.value = activityDay(day, -2);
  },
);
const anchor = computed(() => calendar.value ?? new Date(props.focus));
const month = computed(() =>
  new Intl.DateTimeFormat(locale.value, { month: "short" }).format(anchor.value),
);
const currentMonth = computed(() => {
  const now = new Date(props.now);
  return (
    now.getFullYear() === anchor.value.getFullYear() && now.getMonth() === anchor.value.getMonth()
  );
});
const days = computed(() => {
  const fmt = new Intl.DateTimeFormat(locale.value, { weekday: "short" });
  const date = new Intl.DateTimeFormat(locale.value, { dateStyle: "full" });
  const today = activityDay(props.now);
  return Array.from({ length: 7 }, (_, index) => {
    const day = activityDay(start.value, index);
    const items = props.groups.get(day);
    const count = t("activity.schedule.count", { count: items?.length ?? 0 });
    return {
      day,
      today: day === today,
      label: `${date.format(day)} · ${count}`,
      weekday: day === today ? t("activity.schedule.today") : fmt.format(day),
      number: new Date(day).getDate(),
      marks: items?.slice(0, 3).map((item) => ({
        id: item.id,
        live: liveActivity(item, props.now),
        past: Date.parse(item.ends_at) <= props.now || item.status !== "published",
      })),
    };
  });
});
const selectedIndex = computed(() => days.value.findIndex(({ day }) => day === props.selected));
const dates = computed(() => [...props.groups.keys()].sort((a, b) => a - b));
const previous = computed(() => dates.value.findLast((day) => day < props.focus));
const next = computed(() => dates.value.find((day) => day > props.focus));

function move(direction: -1 | 1) {
  if (calendar.value) {
    calendar.value = new Date(anchor.value.getFullYear(), anchor.value.getMonth() + direction, 1);
  } else {
    emit("select", direction < 0 ? previous.value : next.value);
  }
}

function showCurrentMonth() {
  calendar.value = new Date(props.now);
  trigger.value?.focus({ preventScroll: true });
}

function onEscape(event: KeyboardEvent) {
  if (!calendar.value) return;
  event.stopPropagation();
  calendar.value = undefined;
  trigger.value?.focus();
}

async function choose(day: number) {
  emit("select", day);
  await nextTick();
  strip.value?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
}
</script>

<template>
  <UiCard
    surface="auto"
    class="activity-week"
    :data-testid="calendar ? 'activity-calendar' : undefined"
    @keydown.esc="onEscape"
  >
    <button
      ref="trigger"
      type="button"
      class="week-month"
      :aria-label="t('activity.view.calendar')"
      :aria-describedby="monthId"
      :aria-expanded="!!calendar"
      :aria-controls="calendarId"
      :title="t(calendar ? 'activity.calendarCollapse' : 'activity.calendarExpand')"
      @click="calendar = calendar ? undefined : new Date(focus)"
    >
      <SiteIcon name="activities" aria-hidden="true" />
      <span :id="monthId" aria-live="polite"
        ><small>{{ anchor.getFullYear() }}</small>{{ month }}</span
      >
      <SiteIcon name="chevron" aria-hidden="true" />
    </button>
    <div ref="strip" class="week-strip" :inert="!!calendar">
      <Transition name="week-selection">
        <span
          v-if="selectedIndex >= 0"
          class="week-selection"
          aria-hidden="true"
          :style="{ '--day-index': selectedIndex }"
        />
      </Transition>
      <div :key="start" class="week-days activity-arrive">
        <button
          v-for="date in days"
          :key="date.day"
          type="button"
          :aria-label="date.label"
          :aria-current="date.today ? 'date' : undefined"
          :aria-pressed="date.day === selected"
          @click="emit('select', date.day === selected ? undefined : date.day)"
        >
          <span class="week-label">
            <span>{{ date.weekday }}</span>
            <strong>{{ date.number }}</strong>
          </span>
          <span class="week-marks" aria-hidden="true">
            <i
              v-for="mark in date.marks"
              :key="mark.id"
              :class="{ live: mark.live, past: mark.past }"
            />
          </span>
        </button>
      </div>
    </div>
    <UiButton
      v-if="calendar"
      class="week-reset"
      size="sm"
      variant="ghost"
      :disabled="currentMonth"
      @click="showCurrentMonth"
      >{{
        t("activity.calendarToday")
      }}</UiButton
    >
    <div class="week-arrows">
      <UiIconButton
        variant="ghost"
        :label="t(calendar ? 'activity.calendarPrev' : 'activity.schedule.previous')"
        :disabled="!calendar && previous === undefined"
        @click="move(-1)"
        ><SiteIcon name="chevron" /></UiIconButton
      >
      <UiIconButton
        variant="ghost"
        :label="t(calendar ? 'activity.calendarNext' : 'activity.schedule.next')"
        :disabled="!calendar && next === undefined"
        @click="move(1)"
        ><SiteIcon name="chevron" /></UiIconButton
      >
    </div>
    <div :id="calendarId" class="week-calendar" :inert="!calendar">
      <Transition name="activity-fold">
        <div v-if="calendar" class="activity-fold">
          <div>
            <ActivityCalendar
              :month="calendar"
              :groups="groups"
              :selected="selected"
              @select="choose"
            />
          </div>
        </div>
      </Transition>
    </div>
  </UiCard>
</template>

<style scoped>
.activity-week {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  column-gap: var(--neoverse-space-3);
  padding: var(--neoverse-space-2) var(--neoverse-space-4);
  font-variant-numeric: tabular-nums;
}
.week-strip,
.week-reset {
  grid-area: 1 / 2;
}
.week-strip {
  --day-gap: var(--neoverse-space-1);
  --day-radius: var(--neoverse-radius-lg);
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  grid-template-rows: 1fr;
  column-gap: var(--day-gap);
  min-inline-size: 0;
}
.week-strip[inert] {
  opacity: 0;
}
.week-reset {
  justify-self: end;
}
.week-calendar {
  grid-column: 1 / -1;
  min-inline-size: 0;
}
.week-selection {
  grid-area: 1 / 1;
  display: grid;
  justify-items: center;
  pointer-events: none;
  translate: calc(var(--day-index) * (100% + var(--day-gap)));
}
.week-selection::before {
  content: "";
  border-radius: var(--day-radius);
  background: var(--neoverse-color-accent-soft);
}
.week-days {
  grid-area: 1 / 1 / 2 / -1;
  display: grid;
  grid-template-columns: subgrid;
  min-block-size: 0;
}
.week-days button,
.week-month {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--neoverse-space-2);
  font: inherit;
  font-size: var(--neoverse-font-size-sm);
  border: none;
  color: var(--neoverse-color-text-secondary);
  cursor: pointer;
  background: transparent;
  min-block-size: var(--neoverse-space-11);
  padding: 0;
}
.week-days button {
  position: relative;
  min-block-size: var(--neoverse-space-17);
  border-radius: var(--day-radius);
  scroll-margin-block-start: var(--activity-top);
}
.week-selection::before,
.week-label {
  inline-size: min(100%, var(--neoverse-space-16));
}
.week-label {
  align-self: stretch;
  justify-content: center;
  border-radius: inherit;
}
.week-label,
.week-month span {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: calc(var(--neoverse-space-1) / 2);
  font-size: var(--neoverse-font-size-xs);
  line-height: var(--neoverse-line-height-snug);
}
.week-month {
  grid-area: 1 / 1;
  padding-inline: var(--neoverse-space-2);
  border-radius: var(--neoverse-radius-md);
  scroll-margin-block-start: var(--activity-top);
}
.week-month span,
.week-days strong {
  color: var(--neoverse-color-text-primary);
  font-size: var(--neoverse-font-size-xl);
  font-weight: var(--neoverse-font-weight-semibold);
}
.week-month small {
  font-size: var(--neoverse-font-size-xs);
  color: var(--neoverse-color-text-secondary);
  font-weight: normal;
}
.week-month [data-icon="activities"] {
  inline-size: var(--neoverse-space-5);
  block-size: var(--neoverse-space-5);
}
.week-month [data-icon="chevron"] {
  inline-size: 1em;
  block-size: 1em;
  rotate: 90deg;
}
.week-month[aria-expanded="true"] [data-icon="chevron"] {
  rotate: -90deg;
}
.week-days [aria-pressed="true"] .week-label {
  font-weight: var(--neoverse-font-weight-semibold);
}
.week-month[aria-expanded="true"],
.week-month[aria-expanded="true"] span,
.week-days :is([aria-current], [aria-pressed="true"]) strong,
.week-days [aria-pressed="true"] {
  color: var(--neoverse-effect-status-info-text);
}
.week-marks {
  position: absolute;
  inset-inline: 0;
  inset-block-end: var(--neoverse-space-1);
  display: flex;
  justify-content: center;
  gap: var(--neoverse-space-1);
}
.week-marks i {
  width: var(--neoverse-space-1);
  aspect-ratio: 1;
  background: var(--neoverse-color-accent-primary);
  border-radius: 50%;
}
.week-marks .past {
  background: var(--neoverse-color-text-muted);
}
.week-marks .live {
  background: var(--neoverse-color-status-success);
}
.week-arrows {
  grid-area: 1 / 3;
  display: flex;
}
.week-arrows > :first-child {
  rotate: 180deg;
}
@media (prefers-reduced-motion: no-preference) {
  .week-strip {
    transition:
      grid-template-rows var(--activity-move),
      opacity var(--activity-fast);
  }
  .week-selection {
    transition:
      translate var(--activity-move),
      opacity var(--activity-fast);
  }
  .week-selection-enter-from,
  .week-selection-leave-to {
    opacity: 0;
  }
  .week-month [data-icon="chevron"] {
    transition: rotate var(--activity-move);
  }
  .week-label,
  .week-days strong,
  .week-month,
  .week-month span {
    transition:
      background-color var(--activity-fast),
      color var(--activity-fast);
  }
}
@media (hover: hover) {
  .week-month:hover,
  .week-days button[aria-pressed="false"]:hover .week-label {
    background-color: var(--neoverse-control-ghost-hover-background);
  }
  .week-month:hover span {
    color: var(--neoverse-effect-status-info-text);
  }
}
@media (max-width: 64rem) {
  .activity-week {
    padding-inline: var(--neoverse-space-2);
    column-gap: var(--neoverse-space-2);
  }
}
@media (max-width: 46rem) {
  .activity-week {
    column-gap: 0;
    padding-block-start: 0;
  }
  .week-strip {
    --day-gap: var(--neoverse-space-0);
    --day-radius: var(--neoverse-radius-md);
    grid-area: 2 / 1 / 3 / -1;
  }
  .week-strip[inert] {
    grid-template-rows: 0fr;
  }
  .week-days {
    overflow: clip;
  }
  .week-days button {
    min-block-size: var(--neoverse-space-16);
  }
  .week-days strong {
    font-size: var(--neoverse-font-size-lg);
  }
  .week-month {
    padding-inline: var(--neoverse-space-1);
  }
  .week-month span {
    flex-direction: row;
    align-items: baseline;
    gap: var(--neoverse-space-2);
    font-size: var(--neoverse-font-size-md);
  }
}
@media (max-width: 23rem) {
  .week-month [data-icon="activities"] {
    display: none;
  }
}
</style>
