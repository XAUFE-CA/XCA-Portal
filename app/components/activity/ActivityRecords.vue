<script setup lang="ts">
import {
  UiAvatar,
  UiBadge,
  UiButton,
  UiCard,
  UiEmptyState,
  UiNotice,
  UiTable,
} from "@neoverse-ui/vue";
import { ref, watch } from "vue";
import AccountReveal from "~/components/account/AccountReveal.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import {
  adjustActivityRegistration,
  listActivityAudit,
  listActivityRegistrations,
} from "~/features/activity/api";
import { canManuallyRegister } from "~/features/activity/manual";
import {
  type ActivityAuditEvent,
  type ActivityDetail,
  type AdminActivityRegistration,
  activityErrorKey,
  formatDateTime,
  registrationBadgeVariant,
} from "~/features/activity/types";
import { adminIdentity } from "~/features/admin/identity";
import type { MessageKey } from "~/i18n";
import ActivityCapacity from "./ActivityCapacity.vue";
import ActivityManualRegisterDialog from "./ActivityManualRegisterDialog.vue";

const props = defineProps<{ detail: ActivityDetail; actorId: string; audit: boolean }>();
const emit = defineEmits<{ refresh: [] }>();
const { locale, t } = useSiteLocale();
const registrations = ref<AdminActivityRegistration[]>([]);
const events = ref<ActivityAuditEvent[]>([]);
const error = ref<MessageKey>();
const loading = ref(true);
const busy = ref(false);
const registerOpen = ref(false);
let sequence = 0;

async function adjust(userId: string, status: "registered" | "cancelled") {
  if (busy.value) return;
  const current = sequence;
  busy.value = true;
  error.value = undefined;
  const res = await adjustActivityRegistration(
    props.detail.id,
    userId,
    status,
    t("activity.admin.rosterReason"),
    props.actorId,
  );
  busy.value = false;
  if (current !== sequence) return;
  if (!res.ok) error.value = activityErrorKey(res.code, "roster");
  else emit("refresh");
}

async function load() {
  const current = ++sequence;
  loading.value = true;
  error.value = undefined;
  if (props.audit) {
    const res = await listActivityAudit(props.detail.id, props.actorId);
    if (current !== sequence) return;
    if (res.ok) events.value = res.data;
    else error.value = activityErrorKey(res.code);
  } else {
    const res = await listActivityRegistrations(props.detail.id, props.actorId);
    if (current !== sequence) return;
    if (res.ok) registrations.value = res.data;
    else error.value = activityErrorKey(res.code);
  }
  loading.value = false;
}
watch([() => props.detail, () => props.audit], load, { immediate: true });
</script>

<template>
  <UiCard class="admin-panel admin-stack" surface="auto">
    <AccountReveal
      :loading="loading"
      :label="t('activity.loading')"
      variant="table"
      :columns="audit ? 4 : 3"
      :action="!audit"
    >
      <div v-if="error" class="activity-toolbar">
        <UiNotice role="alert" variant="warning">{{ t(error) }}</UiNotice>
        <UiButton variant="secondary" @click="load">{{ t("activity.refreshStatus") }}</UiButton>
      </div>
      <template v-else-if="audit">
        <UiTable v-if="events.length" class="admin-table" stacked glass-nesting="inherit">
          <thead>
            <tr>
              <th scope="col">{{ t("adminAudit.time") }}</th>
              <th scope="col">{{ t("adminAudit.operation") }}</th>
              <th scope="col">{{ t("adminRoles.state") }}</th>
              <th scope="col">{{ t("activity.admin.reason") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="event in events" :key="event.id">
              <td :data-label="t('adminAudit.time')">
                <time :datetime="event.occurred_at">
                  {{ formatDateTime(event.occurred_at, locale) }}
                </time>
              </td>
              <td :data-label="t('adminAudit.operation')">
                <details v-if="event.operation === 'activity.checkpoint.deleted'">
                  <summary>{{ t("activity.admin.deleteCheckpoint") }}</summary>
                  <div>{{ t("adminAudit.targetId") }}: {{ event.target_id }}</div>
                  <div>{{ t("adminAudit.actor_id") }}: {{ event.actor_id }}</div>
                </details>
                <template v-else>{{ event.operation }}</template>
              </td>
              <td :data-label="t('adminRoles.state')">
                {{ event.before_state ? `${event.before_state} → ` : "" }}{{ event.after_state }}
              </td>
              <td :data-label="t('activity.admin.reason')">{{ event.reason ?? "—" }}</td>
            </tr>
          </tbody>
        </UiTable>
        <UiEmptyState v-else variant="compact" :title="t('activity.admin.noAudit')" />
      </template>
      <template v-else>
        <div class="admin-heading">
          <div class="activity-meta">
            <ActivityCapacity :item="detail" block />
            <span>{{ t("activity.waitlistCount", { count: detail.waitlisted_count }) }}</span>
          </div>
          <UiButton
            size="sm"
            variant="secondary"
            :disabled="busy || !canManuallyRegister(detail.status)"
            data-testid="admin-manual-register-btn"
            @click="registerOpen = true"
          >
            <template #leading><SiteIcon name="ticket" aria-hidden="true" /></template>
            {{ t("activity.manual.register") }}
          </UiButton>
        </div>
        <UiTable v-if="registrations.length" class="admin-table" stacked glass-nesting="inherit">
          <thead>
            <tr>
              <th scope="col">{{ t("activity.pass.participant") }}</th>
              <th scope="col">{{ t("adminRoles.state") }}</th>
              <th scope="col">{{ t("adminRoles.action") }}</th>
            </tr>
          </thead>
          <tbody data-neoverse-material="solid">
            <tr v-for="r in registrations" :key="r.id">
              <td>
                <span class="admin-identity">
                  <UiAvatar
                    :name="r.real_name || r.login_name"
                    shape="circle"
                    size="sm"
                    aria-hidden="true"
                  />
                  <bdi>{{ adminIdentity(r) }}</bdi>
                </span>
              </td>
              <td :data-label="t('adminRoles.state')">
                <UiBadge :variant="registrationBadgeVariant(r.status)">
                  {{ t(`activity.reg.${r.status}`) }}
                </UiBadge>
              </td>
              <td>
                <UiButton
                  v-if="
                    r.status === 'registered' &&
                    (detail.status === 'published' || detail.status === 'completed')
                  "
                  size="sm"
                  variant="secondary"
                  :disabled="busy"
                  @click="adjust(r.user_id, 'cancelled')"
                  >{{
                    t("activity.cancelRegistration")
                  }}</UiButton
                >
                <template v-else-if="detail.status === 'published'">
                  <span
                    v-if="detail.capacity && detail.registered_count >= detail.capacity"
                    class="activity-muted"
                    >{{
                      t("activity.error.activity_full")
                    }}</span
                  >
                  <UiButton
                    v-else
                    size="sm"
                    variant="secondary"
                    :disabled="busy"
                    @click="adjust(r.user_id, 'registered')"
                    >{{
                      t("activity.admin.confirmRegistration")
                    }}</UiButton
                  >
                </template>
                <span v-else>—</span>
              </td>
            </tr>
          </tbody>
        </UiTable>
        <UiEmptyState v-else variant="compact" :title="t('activity.admin.noRegistrations')" />
      </template>
    </AccountReveal>
    <ActivityManualRegisterDialog
      v-if="!audit"
      :open="registerOpen"
      :activity-id="detail.id"
      :activity-status="detail.status"
      :actor-id="actorId"
      @close="registerOpen = false"
      @done="emit('refresh')"
    />
  </UiCard>
</template>
