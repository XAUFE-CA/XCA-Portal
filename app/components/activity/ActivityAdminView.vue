<script setup lang="ts">
import { UiBadge, UiButton, UiCard, UiEmptyState, UiNotice, UiTable } from "@neoverse-ui/vue";
import { computed, onMounted, ref, watch } from "vue";
import AccountReveal from "~/components/account/AccountReveal.vue";
import AccountSkeletonBlocks from "~/components/account/AccountSkeletonBlocks.vue";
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
import ActivityFormDialog from "./ActivityFormDialog.vue";
import ActivityManagePanel from "./ActivityManagePanel.vue";
import ActivityManageSkeleton from "./ActivityManageSkeleton.vue";
import "./activity.css";

const { locale, t } = useSiteLocale();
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
    <header class="activity-toolbar">
      <UiButton v-if="selected" variant="ghost" @click="loadList">{{
        t("activity.admin.back")
      }}</UiButton>
      <h2 v-else>{{ t("activity.admin.heading") }}</h2>
      <div class="activity-inline-actions">
        <UiButton
          variant="secondary"
          :disabled="loading"
          :loading="loading && !!selected"
          @click="selected ? selectActivity(selected.id) : loadList()"
          >{{
            t("adminRoles.refresh")
          }}</UiButton
        >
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
          <AccountSkeletonBlocks variant="table" />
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
        <UiTable class="admin-table">
          <thead>
            <tr>
              <th scope="col">{{ t("activity.admin.title") }}</th>
              <th scope="col">{{ t("adminRoles.state") }}</th>
              <th scope="col">{{ t("activity.editor.schedule") }}</th>
              <th scope="col">{{ t("adminRoles.action") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in items" :key="item.id">
              <td>
                <strong>{{ item.title }}</strong>
                <div class="activity-muted">{{ item.slug }}</div>
                <div class="activity-muted">{{ categoryNames(item.categories) }}</div>
              </td>
              <td>
                <UiBadge :variant="statusBadgeVariant(item.status)">{{
                  t(`activity.status.${item.status}`)
                }}</UiBadge>
              </td>
              <td>
                {{ formatDateRange(item.starts_at, item.ends_at, locale) }}
                <div class="activity-muted">{{ t(`activity.format.${item.format}`) }}</div>
              </td>
              <td class="admin-table-action">
                <UiButton
                  size="sm"
                  variant="secondary"
                  data-testid="admin-act-select"
                  @click="selectActivity(item.id)"
                  >{{
                    t("activity.admin.manage")
                  }}</UiButton
                >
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
