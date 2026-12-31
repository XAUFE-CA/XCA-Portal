<script setup lang="ts">
import { UiBadge, UiButton, UiCard, UiEmptyState, UiNotice, UiTable } from "@neoverse-ui/vue";
import { computed, onMounted, ref, watch } from "vue";
import AccountReveal from "~/components/account/AccountReveal.vue";
import AccountSkeletonBlocks from "~/components/account/AccountSkeletonBlocks.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { getAdminActivity, listAdminActivities } from "~/features/activity/api";
import { useActivityCategories } from "~/features/activity/categories";
import { activityCoverSource } from "~/features/activity/presentation";
import {
  type ActivityDetail,
  type ActivitySummary,
  activityErrorKey,
  formatDateRange,
  statusBadgeVariant,
} from "~/features/activity/types";
import { useAdmin } from "~/features/admin/context";
import type { MessageKey } from "~/i18n";
import ActivityCover from "./ActivityCover.vue";
import ActivityFormDialog from "./ActivityFormDialog.vue";
import ActivityManagePanel from "./ActivityManagePanel.vue";
import ActivityManageSkeleton from "./ActivityManageSkeleton.vue";
import "./activity.css";

const { locale, t } = useSiteLocale();
const month = computed(() => new Intl.DateTimeFormat(locale.value, { month: "short" }));
const { categoryNames } = useActivityCategories();
const admin = useAdmin();
const loading = ref(true);
const error = ref<MessageKey>();
const items = ref<ActivitySummary[]>([]);
const selected = ref<ActivityDetail>();
const opening = ref<ActivitySummary>();
const editing = ref(false);
const creation = useActivityCreation();
const creating = computed(
  () => creation.value?.owner === admin.actor.value && admin.can("activity.manage"),
);
let sequence = 0;

async function loadList() {
  const current = ++sequence;
  loading.value = true;
  selected.value = undefined;
  opening.value = undefined;
  error.value = undefined;
  const res = await listAdminActivities(admin.actor.value);
  if (current !== sequence) return;
  loading.value = false;
  if (!res.ok) error.value = activityErrorKey(res.code);
  items.value = res.ok ? res.data : [];
}

async function selectActivity(id: string) {
  const current = ++sequence;
  loading.value = true;
  error.value = undefined;
  opening.value = items.value.find((item) => item.id === id);
  const res = await getAdminActivity(id, admin.actor.value);
  if (current !== sequence) return;
  loading.value = false;
  opening.value = undefined;
  if (res.ok) selected.value = res.data;
  else if (res.status === 401 || res.status === 403 || res.status === 404) accessLost(res.status);
  else error.value = activityErrorKey(res.code);
}

function createActivity() {
  beginActivityCreation(creation, admin.actor.value);
}

function closeEditor() {
  if (creating.value) creation.value = undefined;
  editing.value = false;
}

function accessLost(status: number) {
  closeEditor();
  const key =
    status === 401
      ? "activity.error.authentication_required"
      : status === 404
        ? "activity.notFound"
        : "activity.error.permission_denied";
  admin.notify(admin.actor.value, key);
  items.value = [];
  void loadList();
  if (status !== 404) void admin.refresh();
}

function saved(detail: ActivityDetail) {
  ++sequence;
  loading.value = false;
  error.value = undefined;
  editing.value = false;
  selected.value = detail;
  admin.notify(admin.actor.value, "activity.editor.saved");
}

watch(admin.actor, () => {
  editing.value = false;
  items.value = [];
  void loadList();
});
onMounted(loadList);
</script>

<template>
  <section class="admin-stack" data-testid="admin-activities-screen">
    <header class="admin-heading">
      <UiButton v-if="selected" class="admin-back" variant="ghost" @click="loadList">
        <template #leading><SiteIcon name="chevron" aria-hidden="true" /></template>
        {{ t("activity.admin.back") }}
      </UiButton>
      <h2 v-else class="ui-section-title" :aria-label="t('activity.admin.heading')">
        <SiteIcon name="activities" aria-hidden="true" />
        {{
          loading || error
            ? t("activity.admin.heading")
            : t("activity.schedule.count", { count: items.length })
        }}
      </h2>
      <div class="admin-actions" data-neoverse-locale-group>
        <UiButton
          variant="secondary"
          :disabled="loading"
          :loading="loading && !!selected"
          @click="selected ? selectActivity(selected.id) : loadList()"
        >
          <template #leading><SiteIcon name="reload" aria-hidden="true" /></template>
          {{ t("adminRoles.refresh") }}
        </UiButton>
        <UiButton
          v-if="!selected && admin.can('activity.manage')"
          :disabled="loading"
          data-testid="admin-act-create"
          @click="createActivity"
          >{{
            t("activity.admin.create")
          }}</UiButton
        >
      </div>
    </header>
    <AccountReveal :loading="loading && !selected" :label="t('activity.loading')">
      <template #skeleton>
        <ActivityManageSkeleton v-if="opening" :cover="!!activityCoverSource(opening)" />
        <UiCard v-else class="admin-panel" surface="auto">
          <AccountSkeletonBlocks variant="table" action />
        </UiCard>
      </template>
      <UiNotice v-if="error" role="alert" variant="warning">{{ t(error) }}</UiNotice>
      <ActivityManagePanel
        v-if="selected"
        :key="selected.id"
        :detail="selected"
        :actor-id="admin.actor.value"
        :refreshing="loading"
        @refresh="selectActivity(selected.id)"
        @edit="editing = true"
        @updated="selected = $event"
      />
      <UiCard v-else-if="items.length" class="admin-panel" surface="auto">
        <UiTable class="admin-table" stacked glass-nesting="inherit">
          <thead>
            <tr>
              <th scope="col">{{ t("activity.admin.title") }}</th>
              <th scope="col">{{ t("adminRoles.state") }}</th>
              <th scope="col">{{ t("activity.editor.schedule") }}</th>
              <th scope="col">{{ t("adminRoles.action") }}</th>
            </tr>
          </thead>
          <tbody data-neoverse-material="solid">
            <tr v-for="item in items" :key="item.id">
              <td>
                <div class="activity-entry-title">
                  <ActivityCover v-if="activityCoverSource(item)" :activity="item" lazy />
                  <time v-else class="activity-stamp" :datetime="item.starts_at" aria-hidden="true">
                    <span>{{ month.format(Date.parse(item.starts_at)) }}</span>
                    <b>{{ new Date(item.starts_at).getDate() }}</b>
                  </time>
                  <div class="activity-entry-copy">
                    <strong>{{ item.title }}</strong>
                    <span class="activity-muted">{{ item.slug }}</span>
                    <span class="activity-categories">{{ categoryNames(item.categories) }}</span>
                  </div>
                </div>
              </td>
              <td :data-label="t('adminRoles.state')">
                <UiBadge :variant="statusBadgeVariant(item.status)">{{
                  t(`activity.status.${item.status}`)
                }}</UiBadge>
              </td>
              <td>
                <div class="activity-entry-copy">
                  <span>{{ formatDateRange(item.starts_at, item.ends_at, locale) }}</span>
                  <div class="activity-meta">
                    <span>{{ t(`activity.format.${item.format}`) }}</span>
                    <span v-if="item.format !== 'online' && item.location" class="activity-place">
                      <SiteIcon name="location" aria-hidden="true" />{{ item.location }}
                    </span>
                  </div>
                </div>
              </td>
              <td>
                <UiButton
                  size="sm"
                  variant="secondary"
                  data-testid="admin-act-select"
                  @click="selectActivity(item.id)"
                >
                  {{ t("activity.admin.manage") }}
                  <template #trailing><SiteIcon name="chevron" aria-hidden="true" /></template>
                </UiButton>
              </td>
            </tr>
          </tbody>
        </UiTable>
      </UiCard>
      <UiEmptyState v-else-if="!error" :title="t('activity.empty')" />
    </AccountReveal>
    <ActivityFormDialog
      v-if="creating || editing"
      :editing="selected"
      :actor-id="admin.actor.value"
      @close="closeEditor"
      @denied="accessLost"
      @refreshed="selected = $event"
      @saved="saved"
    />
  </section>
</template>

<style scoped>
.activity-entry-title {
  display: grid;
  grid-template-columns: var(--neoverse-space-16) minmax(0, 1fr);
  gap: var(--neoverse-space-3);
  align-items: center;
}
.activity-entry-title .activity-cover {
  --cover-ratio: 4 / 3;
  --cover-radius: var(--neoverse-radius-md);
}
.activity-stamp {
  display: grid;
  text-align: center;
  overflow-wrap: normal;
  border: var(--neoverse-border-width-thin) solid var(--neoverse-color-border-subtle);
  border-radius: var(--neoverse-radius-md);
  font-weight: var(--neoverse-font-weight-semibold);
}
.activity-stamp span {
  background: var(--neoverse-effect-label-info-background);
  color: var(--neoverse-effect-label-info-foreground);
  border-start-start-radius: inherit;
  border-start-end-radius: inherit;
  font-size: var(--neoverse-font-size-xs);
}
.activity-stamp b {
  font-size: var(--neoverse-font-size-lg);
}
.activity-entry-copy {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--neoverse-space-1);
  overflow-wrap: anywhere;
}
.activity-entry-copy strong {
  font-size: var(--neoverse-font-size-md);
  line-height: var(--neoverse-line-height-snug);
}
.activity-categories {
  font-size: var(--neoverse-font-size-sm);
  color: var(--neoverse-effect-status-info-text);
}
.activity-place {
  display: inline-flex;
  gap: var(--neoverse-space-1);
}
.activity-place [data-icon] {
  flex: none;
  inline-size: 1em;
  block-size: 1lh;
  color: var(--neoverse-color-accent-primary);
}
</style>
