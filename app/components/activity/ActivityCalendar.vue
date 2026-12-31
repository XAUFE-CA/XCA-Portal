<script setup lang="ts">
import { presence, UiButton, UiSurface } from "@neoverse-ui/vue";
import { computed } from "vue";
import { NuxtLink } from "#components";
import SiteIcon from "~/components/site/SiteIcon.vue";
import type { ActivityGroups } from "~/features/activity/schedule";

const props = defineProps<{ groups: ActivityGroups; month: Date; selected?: number }>();
const emit = defineEmits<{ select: [day: number] }>();
const { locale, t } = useSiteLocale();

const weekdays = computed(() => {
  const fmt = new Intl.DateTimeFormat(locale.value, { weekday: "short" });
  return cells.value.slice(0, 7).map((cell) => fmt.format(cell.key));
});

const cells = computed(() => {
  const year = props.month.getFullYear();
  const month = props.month.getMonth();
  const firstDow = new Date(year, month, 1).getDay();
  const weeks = Math.ceil((firstDow + new Date(year, month + 1, 0).getDate()) / 7);
  const label = new Intl.DateTimeFormat(locale.value, { dateStyle: "long" });
  return Array.from({ length: weeks * 7 }, (_, i) => {
    const d = new Date(year, month, 1 - firstDow + i);
    const key = d.getTime();
    return {
      key,
      day: d.getDate(),
      label: label.format(d),
      inMonth: d.getMonth() === month,
      items: props.groups.get(key),
    };
  });
});
</script>

<template>
  <div
    :key="month.getTime()"
    class="activity-calendar-grid nv-appear"
    data-neoverse-material="solid"
    v-bind="presence('rise')"
  >
    <p class="activity-calendar-empty">{{ t("activity.empty") }}</p>
    <div v-for="day in weekdays" :key="day" class="activity-calendar-weekday">{{ day }}</div>
    <UiSurface
      v-for="cell in cells"
      surface="auto"
      :key="cell.key"
      class="activity-calendar-cell"
      :class="{ 'activity-calendar-cell--muted': !cell.inMonth }"
    >
      <UiButton
        v-if="cell.items"
        :variant="cell.key === selected ? 'secondary' : 'ghost'"
        size="sm"
        class="activity-calendar-day"
        :aria-label="cell.label"
        :aria-pressed="cell.key === selected"
        @click="emit('select', cell.key)"
      >
        {{ cell.day }}
        <template #trailing><SiteIcon name="arrow" aria-hidden="true" /></template>
      </UiButton>
      <span v-else class="activity-calendar-day">{{ cell.day }}</span>
      <NuxtLink
        v-for="item in cell.items"
        :key="item.id"
        :to="`/activities/${item.slug}`"
        class="activity-calendar-link ui-hover-wash"
        :title="item.title"
      >
        {{ item.title }}
      </NuxtLink>
    </UiSurface>
  </div>
</template>
