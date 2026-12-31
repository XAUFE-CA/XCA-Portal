<script setup lang="ts">
import { presence, UiButton, UiCard, UiEmptyState, UiSurface } from "@neoverse-ui/vue";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, useTemplateRef } from "vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { activityDay, groupActivities, liveActivity, minute } from "~/features/activity/schedule";
import type { ActivitySummary } from "~/features/activity/types";
import ActivityCapacity from "./ActivityCapacity.vue";
import ActivityCover from "./ActivityCover.vue";
import ActivityInfo from "./ActivityInfo.vue";
import ActivityQuickView from "./ActivityQuickView.vue";
import ActivityWeek from "./ActivityWeek.vue";
import "./activity-timeline.css";

const props = defineProps<{ activities: readonly ActivitySummary[]; revision: number }>();
const calendar = defineModel<Date>("calendar");
const { locale, t } = useSiteLocale();
const now = ref(Date.now());
const today = computed(() => activityDay(now.value));
const groups = computed(() => groupActivities(props.activities));
const live = props.activities.find((item) => liveActivity(item, now.value));
const selected = ref(live ? activityDay(live.starts_at) : undefined);
const active = ref(live?.id);
const wide = ref(false);
const sideId = useId();
const feed = useTemplateRef<HTMLElement>("feed");
const split = computed(
  () => wide.value && !!active.value && props.activities.some((item) => item.id === active.value),
);
const focus = computed(() => {
  if (selected.value !== undefined) return selected.value;
  if (groups.value.has(today.value)) return today.value;
  const dates = [...groups.value.keys()].sort((a, b) => a - b);
  return dates.find((day) => day > today.value) ?? dates.at(-1) ?? today.value;
});
const visible = computed(() => {
  const day = selected.value;
  if (day === undefined) return [...groups.value];
  const items = groups.value.get(day);
  return items ? [[day, items] as const] : [];
});
const following = computed(() => {
  const day = selected.value;
  if (day === undefined) return;
  const dates = [...groups.value.keys()];
  const index = dates.indexOf(day);
  if (index < 0) return;
  const next = dates[index + 1];
  return next === undefined ? undefined : groups.value.get(next)?.[0];
});
const time = computed(
  () =>
    new Intl.DateTimeFormat(locale.value, {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }),
);
const dates = computed(() => ({
  short: new Intl.DateTimeFormat(locale.value, { month: "short", day: "numeric" }),
  long: new Intl.DateTimeFormat(locale.value, { year: "numeric", month: "short", day: "numeric" }),
  weekday: new Intl.DateTimeFormat(locale.value, { weekday: "short" }),
}));
function dayLabel(day: number) {
  const date = new Date(day);
  const fmt =
    date.getFullYear() === new Date(today.value).getFullYear()
      ? dates.value.short
      : dates.value.long;
  const weekday =
    day === today.value
      ? t("activity.schedule.today")
      : day === activityDay(today.value, 1)
        ? t("activity.schedule.tomorrow")
        : dates.value.weekday.format(day);
  return `${weekday}　${fmt.format(day)}`;
}

let timer: number;
let layout: MediaQueryList;
function tick() {
  now.value = Date.now();
  timer = window.setTimeout(tick, minute - (now.value % minute));
}
function resize() {
  wide.value = layout.matches;
}
onMounted(() => {
  layout = window.matchMedia("(min-width: 54rem)");
  resize();
  layout.addEventListener("change", resize);
  tick();
});
onBeforeUnmount(() => {
  layout.removeEventListener("change", resize);
  window.clearTimeout(timer);
});

function pick(day?: number) {
  selected.value = day;
  calendar.value = undefined;
  if (active.value && day !== undefined) {
    const items = groups.value.get(day);
    if (!items?.some((item) => item.id === active.value)) active.value = items?.[0]?.id;
  }
}

function toggle(id: string) {
  const closing = active.value === id;
  const resizing = closing || !active.value;
  const change = async () => {
    active.value = closing ? undefined : id;
    await nextTick();
    if (closing)
      feed.value
        ?.querySelector<HTMLButtonElement>(`[data-peek="${id}"]`)
        ?.focus({ preventScroll: true });
  };
  if (
    wide.value &&
    resizing &&
    document.startViewTransition &&
    !document.documentElement.hasAttribute("data-neoverse-view-transitioning") &&
    !matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    document.startViewTransition(change);
  } else {
    void change();
  }
}
</script>

<template>
  <div class="activity-schedule activity-stack" data-testid="activity-timeline">
    <ActivityWeek
      v-model:calendar="calendar"
      :groups="groups"
      :focus="focus"
      :selected="selected"
      :now="now"
      @select="pick"
    />
    <slot v-if="!groups.size" />
    <UiEmptyState v-else-if="!visible.length" :title="t('activity.schedule.empty')">
      <template #action
        ><UiButton variant="secondary" @click="pick()">{{
          t("activity.schedule.allDates")
        }}</UiButton></template
      >
    </UiEmptyState>
    <div
      v-else
      :key="selected ?? 'all'"
      class="activity-workspace nv-appear"
      v-bind="presence('rise')"
      :class="{ 'is-split': split }"
    >
      <div ref="feed" class="activity-feed">
        <section v-for="([ day, items ], index) in visible" :key="day" class="activity-day">
          <header class="activity-day-title">
            <h2>{{ dayLabel(day) }}</h2>
            <span class="activity-muted">{{
              t("activity.schedule.count", { count: items.length })
            }}</span>
            <UiButton
              v-if="index === 0 && selected !== undefined"
              variant="ghost"
              size="sm"
              @click="pick()"
            >
              {{ t("activity.schedule.allDates") }}
              <template #trailing><SiteIcon name="arrow" /></template>
            </UiButton>
          </header>
          <article
            v-for="item in items"
            :key="item.id"
            class="activity-row"
            :class="{ 'is-live': liveActivity(item, now), 'is-selected': item.id === active }"
            data-testid="activity-list-row"
          >
            <div class="activity-date">
              <time :datetime="item.starts_at">{{ time.format(Date.parse(item.starts_at)) }}</time>
              <time :datetime="item.ends_at">
                <span v-if="day !== activityDay(item.ends_at)">{{
                  dates.short.format(Date.parse(item.ends_at))
                }}</span>
                {{ time.format(Date.parse(item.ends_at)) }}
              </time>
            </div>
            <UiCard class="activity-entry" surface="auto">
              <div class="activity-entry-head" data-neoverse-material="solid">
                <ActivityCover :activity="item" lazy />
                <ActivityInfo :item="item" :now="now" :compact="split" />
                <div class="activity-entry-actions">
                  <ActivityCapacity v-if="!split && item.id !== active" :item="item" />
                  <button
                    type="button"
                    class="activity-toggle ui-hover-wash"
                    :data-peek="item.id"
                    :aria-expanded="item.id === active"
                    :aria-label="`${t(item.id === active ? 'activity.collapse' : 'activity.preview')} · ${item.title}`"
                    @click="toggle(item.id)"
                  >
                    <span>{{
                      t(item.id === active ? "activity.collapse" : "activity.preview")
                    }}</span>
                    <SiteIcon name="chevron" aria-hidden="true" />
                  </button>
                </div>
              </div>
              <Transition name="activity-fold" :css="!wide">
                <div v-if="item.id === active" class="activity-fold">
                  <div>
                    <Teleport defer :to="`#${sideId}`" :disabled="!wide">
                      <ActivityQuickView
                        :item="item"
                        :now="now"
                        :revision="revision"
                        :inline="!wide"
                        @close="toggle(item.id)"
                      />
                    </Teleport>
                  </div>
                </div>
              </Transition>
            </UiCard>
          </article>
        </section>
        <UiSurface v-if="following" surface="auto">
          <button
            type="button"
            class="activity-following ui-hover-wash"
            @click="pick(activityDay(following.starts_at))"
          >
            <SiteIcon name="activities" aria-hidden="true" />
            <strong>
              {{ dayLabel(activityDay(following.starts_at)) }}
              {{ time.format(Date.parse(following.starts_at)) }}
            </strong>
            <span>{{ following.title }}</span>
            <SiteIcon name="arrow" aria-hidden="true" />
          </button>
        </UiSurface>
      </div>
      <aside
        v-show="split"
        :id="sideId"
        class="activity-side"
        :aria-label="t('activity.quickView')"
      />
    </div>
  </div>
</template>
