<script setup lang="ts">
import {
  UiAction,
  UiBadge,
  UiButton,
  UiCard,
  UiDialog,
  UiEmptyState,
  UiField,
  UiIconButton,
  UiNotice,
  UiSearchBox,
  UiSelect,
  UiSkeleton,
  UiTabs,
} from "@neoverse-ui/vue";
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { NuxtLink } from "#components";
import SiteIcon from "~/components/site/SiteIcon.vue";
import SkeletonReveal from "~/components/site/SkeletonReveal.vue";
import { listPublicActivities } from "~/features/activity/api";
import { useActivityCategories } from "~/features/activity/categories";
import type { ActivitySummary } from "~/features/activity/types";
import { useActivityViewer } from "~/features/activity/viewer";
import { ContextMenuHost, useCoverMenu } from "~/features/context-menu";
import ActivityTimeline from "./ActivityTimeline.vue";
import PulseScanner from "./PulseScanner.vue";
import "./activity.css";
import "./activity-center.css";

const { t } = useSiteLocale();
const menu = useCoverMenu("activity");
const directory = useActivityCategories();
const scope = ref("all");
const calendar = ref<Date>();
const mine = ref(false);
const defaultFilters = { category: "", sort: "starts_asc" };
const filters = ref(defaultFilters);
const editing = ref<typeof filters.value>();
const draft = ref("");
const search = ref("");
const invalidSearch = computed(() => new TextEncoder().encode(draft.value.trim()).length > 64);
const loading = ref(true);
const unavailable = ref(false);
const activities = shallowRef<ActivitySummary[]>([]);
const scanning = ref(false);
let request: AbortController | undefined;

const actor = useActivityViewer(() => {
  scanning.value = false;
  mine.value = false;
  editing.value = undefined;
  activities.value = [];
  void load();
});
const registrations = computed(() =>
  activities.value.filter(
    (item) =>
      item.my_registration_status === "registered" || item.my_registration_status === "waitlisted",
  ),
);
const results = computed(() => (mine.value ? registrations.value : activities.value));
const scopeOptions = computed(() =>
  (["all", "upcoming", "ongoing", "past"] as const).map((value) => ({
    value,
    label: t(`activity.scope.${value}`),
  })),
);
const categoryOptions = computed(() => [
  { value: "", label: t("activity.category.all") },
  ...directory.options.value,
]);
const sortOptions = computed(() => [
  { value: "starts_asc", label: t("activity.sortAsc") },
  { value: "starts_desc", label: t("activity.sortDesc") },
]);
const filtered = computed(() => !!filters.value.category || filters.value.sort !== "starts_asc");

async function load() {
  request?.abort();
  request = new AbortController();
  const { signal } = request;
  loading.value = true;
  unavailable.value = false;
  const res = await listPublicActivities({
    ...filters.value,
    scope: scope.value,
    q: search.value,
    signal,
  });
  if (signal.aborted) return;
  loading.value = false;
  unavailable.value = !res.ok;
  activities.value = res.ok ? res.data : [];
}

function applySearch() {
  if (!invalidSearch.value) search.value = draft.value.trim();
}

function applyFilters() {
  if (editing.value) filters.value = editing.value;
  editing.value = undefined;
}

function resetFilters() {
  mine.value = false;
  scope.value = "all";
  search.value = "";
  draft.value = "";
  filters.value = defaultFilters;
  editing.value = undefined;
}

function openCheckIn(slug: string, token: string) {
  scanning.value = false;
  window.location.assign(`/activities/${slug}/checkin#pulse=${token}`);
}

watch(draft, (value, _, cleanup) => {
  if (!value.trim()) return applySearch();
  const timer = window.setTimeout(applySearch, 300);
  cleanup(() => window.clearTimeout(timer));
});
watch([scope, filters, search], load);
onBeforeUnmount(() => request?.abort());
</script>

<template>
  <div class="activity-page activity-public activity-center" data-testid="activity-center">
    <ContextMenuHost :menu="menu" />
    <header class="activity-toolbar activity-center-heading">
      <h1>{{ t("activity.centerTitle") }}</h1>
      <div class="activity-inline-actions">
        <UiAction
          :as="actor ? 'button' : NuxtLink"
          :to="actor ? undefined : '/account?section=activities'"
          :aria-label="t('activity.mine')"
          :title="t('activity.mine')"
          :aria-pressed="actor ? mine : undefined"
          variant="secondary"
          @click="actor && (mine = !mine)"
        >
          <template #leading><SiteIcon name="ticket" /></template>
          <span class="activity-mine-label">{{ t("activity.mine") }}</span>
          <UiBadge v-if="actor && registrations.length" size="sm" variant="info">{{
            registrations.length
          }}</UiBadge>
        </UiAction>
        <UiButton data-testid="activity-scan" @click="scanning = true">
          <template #leading><SiteIcon name="scan" /></template>
          {{ t("activity.scan.title") }}
        </UiButton>
      </div>
    </header>
    <UiDialog
      v-if="scanning"
      open
      class="activity-scan-dialog"
      :title="t('activity.scan.title')"
      @update:open="scanning = $event"
    >
      <PulseScanner @scanned="openCheckIn" />
      <template #footer>
        <UiIconButton variant="ghost" :label="t('activity.scan.close')" @click="scanning = false">
          <SiteIcon name="close" />
        </UiIconButton>
      </template>
    </UiDialog>
    <div class="activity-center-tools">
      <UiTabs
        v-model="scope"
        variant="pill"
        :options="scopeOptions"
        v-bind="{ ariaLabel: t('activity.scopeLabel') }"
      />
      <form
        class="activity-search"
        :aria-label="t('activity.searchLabel')"
        @submit.prevent="applySearch"
      >
        <UiSearchBox
          v-model="draft"
          :placeholder="t('activity.searchPlaceholder')"
          :aria-label="t('activity.searchLabel')"
          :title="t('activity.searchLabel')"
          :clear-label="t('adminMembers.clearSearch')"
          :validation="invalidSearch ? 'error' : 'none'"
        />
        <UiButton
          type="button"
          variant="secondary"
          :aria-label="t('activity.filters')"
          aria-haspopup="dialog"
          :class="{ 'activity-filtered': filtered }"
          @click="editing = { ...filters }"
        >
          <template #leading><SiteIcon name="filter" /></template>
          {{ t("activity.filters") }}
        </UiButton>
      </form>
    </div>
    <UiDialog
      v-if="editing"
      open
      size="sm"
      :title="t('activity.filters')"
      @update:open="editing = undefined"
    >
      <div class="activity-stack">
        <UiField :label="t('activity.admin.category')">
          <UiSelect
            v-model="editing.category"
            :options="categoryOptions"
            :disabled="directory.loading.value || directory.unavailable.value"
            :aria-label="t('activity.admin.category')"
          />
        </UiField>
        <UiField :label="t('activity.sortLabel')">
          <UiSelect
            v-model="editing.sort"
            :options="sortOptions"
            :aria-label="t('activity.sortLabel')"
          />
        </UiField>
      </div>
      <template #footer>
        <UiButton variant="ghost" @click="editing = undefined">{{
          t("activity.admin.cancelBtn")
        }}</UiButton>
        <UiButton variant="secondary" @click="editing = { ...defaultFilters }">{{
          t("activity.resetFilters")
        }}</UiButton>
        <UiButton @click="applyFilters">{{ t("activity.applyFilters") }}</UiButton>
      </template>
    </UiDialog>
    <div v-if="directory.unavailable.value" class="activity-inline-actions">
      <UiNotice variant="warning" role="status">{{ t("activity.category.unavailable") }}</UiNotice>
      <UiButton variant="secondary" @click="directory.reload">{{ t("activity.retry") }}</UiButton>
    </div>
    <UiNotice v-if="invalidSearch" role="alert" variant="warning">{{
      t("activity.searchTooLong")
    }}</UiNotice>
    <div v-if="filtered" class="activity-inline-actions activity-muted activity-arrive">
      <span v-if="filters.category">{{ directory.categoryNames([filters.category]) }}</span>
      <span v-if="filters.sort === 'starts_desc'">{{ t("activity.sortDesc") }}</span>
      <UiButton size="sm" variant="ghost" @click="filters = defaultFilters">{{
        t("activity.resetFilters")
      }}</UiButton>
    </div>
    <SkeletonReveal class="activity-stack" :loading="loading" :label="t('activity.loading')">
      <template #skeleton>
        <UiSkeleton variant="rect" height="5.5rem" effect="none" />
        <div v-for="row in 3" :key="row" class="activity-row">
          <UiSkeleton class="activity-date" width="3rem" effect="none" />
          <UiCard class="activity-panel" surface="auto">
            <UiSkeleton width="30%" effect="none" />
            <UiSkeleton variant="title" width="65%" effect="none" />
            <UiSkeleton width="50%" effect="none" />
          </UiCard>
        </div>
      </template>
      <UiCard v-if="unavailable" class="activity-panel" surface="auto">
        <UiNotice variant="warning" role="status">{{ t("activity.unavailable") }}</UiNotice>
        <div><UiButton variant="secondary" @click="load">{{ t("activity.retry") }}</UiButton></div>
      </UiCard>
      <section v-else :ref="menu.regionRef">
        <ActivityTimeline :key="String(mine)" v-model:calendar="calendar" :activities="results">
          <UiEmptyState :title="t('activity.empty')" data-testid="activity-empty">
            <template v-if="filtered || mine || search || scope !== 'all'" #action>
              <UiButton variant="secondary" @click="resetFilters">{{
                t("activity.resetFilters")
              }}</UiButton>
            </template>
          </UiEmptyState>
        </ActivityTimeline>
      </section>
    </SkeletonReveal>
  </div>
</template>
