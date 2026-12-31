<script setup lang="ts">
import {
  presence,
  UiAction,
  UiBadge,
  UiButton,
  UiCard,
  UiDialog,
  UiEmptyState,
  UiField,
  UiNotice,
  UiSearchBox,
  UiSelect,
  UiSkeleton,
  UiTabs,
} from "@neoverse-ui/vue";
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from "vue";
import { NuxtLink } from "#components";
import SiteIcon from "~/components/site/SiteIcon.vue";
import SkeletonReveal from "~/components/site/SkeletonReveal.vue";
import { listPublicActivities } from "~/features/activity/api";
import { useActivityCategories } from "~/features/activity/categories";
import { useActivityQuery, useActivityViewer } from "~/features/activity/viewer";
import { ContextMenuHost, useCoverMenu } from "~/features/context-menu";
import ActivityTimeline from "./ActivityTimeline.vue";
import PulseScanner from "./PulseScanner.vue";
import "./activity.css";
import "./activity-center.css";

const { t } = useSiteLocale();
const menu = useCoverMenu("activity");
const directory = useActivityCategories();
const scope = ref("all");
const panelId = useId();
const narrow = ref(false);
const calendar = ref<Date>();
const mine = ref(false);
const defaultFilters = { category: "", sort: "starts_asc" };
const filters = ref(defaultFilters);
const editing = ref<typeof filters.value>();
const draft = ref("");
const search = ref("");
const invalidSearch = computed(() => new TextEncoder().encode(draft.value.trim()).length > 64);
const scanning = ref(false);
const revision = ref(0);
const query = useActivityQuery((signal) => {
  revision.value++;
  return listPublicActivities({ ...filters.value, scope: scope.value, q: search.value, signal });
});
const { loading, failure: unavailable, reload: load } = query;
const activities = computed(() => query.data.value ?? []);

const actor = useActivityViewer(() => {
  scanning.value = false;
  mine.value = false;
  editing.value = undefined;
}, query);
const registrations = computed(() =>
  activities.value.filter(
    (item) =>
      item.my_registration_status === "registered" || item.my_registration_status === "waitlisted",
  ),
);
const results = computed(() => (mine.value ? registrations.value : activities.value));
const scopeOptions = computed(() =>
  (["all", "upcoming", "ongoing", "past"] as const).map((value) => ({
    id: `${panelId}-${value}`,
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

let layout: MediaQueryList;
function resize() {
  narrow.value = layout.matches;
}
onMounted(() => {
  layout = window.matchMedia("(max-width: 38rem)");
  resize();
  layout.addEventListener("change", resize);
});
onBeforeUnmount(() => layout.removeEventListener("change", resize));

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
</script>

<template>
  <div
    class="page-container activity-page activity-public activity-center"
    data-testid="activity-center"
  >
    <ContextMenuHost :menu="menu" />
    <header class="activity-toolbar activity-center-heading">
      <h1>{{ t("activity.centerTitle") }}</h1>
      <div class="activity-inline-actions" data-neoverse-locale-group>
        <UiAction
          :as="actor ? 'button' : NuxtLink"
          :to="actor ? undefined : '/account?section=activities'"
          :aria-label="t('activity.mine')"
          :title="t('activity.mine')"
          :aria-pressed="actor ? mine : undefined"
          :variant="actor && mine ? 'primary' : 'secondary'"
          size="lg"
          @click="actor && (mine = !mine)"
        >
          <template #leading><SiteIcon name="ticket" /></template>
          <span class="activity-mine-label">{{ t("activity.mine") }}</span>
          <UiBadge v-if="actor && registrations.length" size="sm" variant="info">{{
            registrations.length
          }}</UiBadge>
        </UiAction>
        <UiButton size="lg" data-testid="activity-scan" @click="scanning = true">
          <template #leading><SiteIcon name="scan" /></template>
          {{ t("activity.scan.title") }}
        </UiButton>
      </div>
    </header>
    <PulseScanner v-if="scanning" dialog @close="scanning = false" @scanned="openCheckIn" />
    <div class="activity-center-tools">
      <UiTabs
        v-model="scope"
        variant="pill"
        :options="scopeOptions"
        :stretch="narrow"
        :panel-id="panelId"
        v-bind="{ ariaLabel: t('activity.scopeLabel') }"
      />
      <form
        class="activity-search"
        data-neoverse-locale-group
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
          :variant="filtered ? 'primary' : 'secondary'"
          :aria-label="t('activity.filters')"
          aria-haspopup="dialog"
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
    <div
      v-if="filtered"
      class="activity-inline-actions activity-muted nv-appear"
      data-neoverse-locale-group
      v-bind="presence('rise')"
    >
      <span v-if="filters.category">{{ directory.categoryNames([filters.category]) }}</span>
      <span v-if="filters.sort === 'starts_desc'">{{ t("activity.sortDesc") }}</span>
      <UiButton size="sm" variant="ghost" @click="filters = defaultFilters">{{
        t("activity.resetFilters")
      }}</UiButton>
    </div>
    <div :id="panelId" role="tabpanel" :aria-labelledby="`${panelId}-${scope}`">
      <SkeletonReveal class="activity-stack" :loading="loading" :label="t('activity.loading')">
        <template #skeleton>
          <UiSkeleton
            variant="rect"
            height="5.5rem"
            radius="var(--neoverse-radius-card)"
            effect="none"
          />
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
          <div>
            <UiButton variant="secondary" @click="load">{{ t("activity.retry") }}</UiButton>
          </div>
        </UiCard>
        <section v-else :ref="menu.regionRef">
          <ActivityTimeline
            :key="String(mine)"
            v-model:calendar="calendar"
            :activities="results"
            :revision="revision"
          >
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
  </div>
</template>
