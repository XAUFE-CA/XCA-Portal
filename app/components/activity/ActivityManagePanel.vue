<script setup lang="ts">
import {
  UiAction,
  UiAvatar,
  UiBadge,
  UiButton,
  UiCard,
  UiDialog,
  UiNotice,
  UiSegmentedControl,
} from "@neoverse-ui/vue";
import { computed, ref } from "vue";
import { NuxtLink } from "#components";
import SiteIcon from "~/components/site/SiteIcon.vue";
import {
  addActivityOrganizer,
  archiveAdminActivity,
  cancelAdminActivity,
  completeAdminActivity,
  createActivityCheckpoint,
  deleteActivityCheckpoint,
  publishAdminActivity,
  revokeActivityOrganizer,
  updateActivityCheckpoint,
} from "~/features/activity/api";
import { useActivityCategories } from "~/features/activity/categories";
import {
  type ActivityCheckpoint,
  type ActivityDetail,
  activityErrorKey,
  type CheckpointSettings,
  type ConflictAction,
  checkpointHasHistory,
  formatDateRange,
  statusBadgeVariant,
} from "~/features/activity/types";
import { useAdmin } from "~/features/admin/context";
import { adminIdentity } from "~/features/admin/identity";
import { ContextMenuHost, useCoverMenu } from "~/features/context-menu";
import type { MessageKey } from "~/i18n";
import ActivityAdminContent from "./ActivityAdminContent.vue";
import ActivityAttendance from "./ActivityAttendance.vue";
import ActivityCheckpointForm from "./ActivityCheckpointForm.vue";
import ActivityCover from "./ActivityCover.vue";
import ActivityParticipantPicker from "./ActivityParticipantPicker.vue";
import ActivityRecords from "./ActivityRecords.vue";
import ActivityStepUpDialog from "./ActivityStepUpDialog.vue";
import PulseRotationSetting from "./PulseRotationSetting.vue";

const props = defineProps<{ detail: ActivityDetail; actorId: string; refreshing: boolean }>();
const emit = defineEmits<{ refresh: []; edit: []; updated: [detail: ActivityDetail] }>();
const { locale, t } = useSiteLocale();
const menu = useCoverMenu("activity");
const { categoryNames } = useActivityCategories();
const admin = useAdmin();
useScrollport("tabs", "horizontal");
const panel = ref("registrations");
const error = ref<MessageKey>();
const busy = ref(false);
const pending = computed(() => busy.value || props.refreshing);
const published = computed(() => props.detail.status === "published");
const editableCheckpoints = computed(
  () => props.detail.status !== "cancelled" && props.detail.status !== "archived",
);
const organizerIds = computed(() => new Set((props.detail.organizers ?? []).map((o) => o.user_id)));
const checkpointDialog = ref<{ id: string; deleting: boolean }>();
const target = computed(() => {
  const id = checkpointDialog.value?.id;
  if (id) return props.detail.checkpoints.find((cp) => cp.id === id);
});
const stepUp = ref<
  | { kind: "cancel" }
  | { kind: "archive" }
  | { kind: "org_add"; userId: string }
  | { kind: "org_revoke"; userId: string }
>();
const sessionTone = { open: "success", paused: "warning", closed: "neutral" } as const;
const panels = computed(() => [
  { value: "registrations", label: t("activity.admin.manageRegistrations") },
  { value: "attendance", label: t("activity.admin.manageAttendance") },
  { value: "content", label: t("activity.admin.manageContent") },
  { value: "checkpoints", label: t("activity.admin.manageCheckpoints") },
  { value: "organizers", label: t("activity.admin.manageOrganizers") },
  { value: "audit", label: t("activity.admin.audit") },
]);

async function run(action: ConflictAction, fn: () => Promise<{ ok: boolean; code?: string }>) {
  if (pending.value) return false;
  busy.value = true;
  error.value = undefined;
  const res = await fn();
  busy.value = false;
  if (!res.ok) {
    error.value = activityErrorKey(res.code, action);
    if (
      res.code === "activity_conflict" ||
      res.code === "version_conflict" ||
      res.code === "checkpoint_has_history" ||
      res.code === "checkpoint_session_active" ||
      res.code === "last_checkpoint" ||
      (action === "checkpoint" && res.code === "activity_not_found")
    ) {
      emit("refresh");
    }
    return false;
  }
  emit("refresh");
  return true;
}

function addCheckpoint(settings: CheckpointSettings) {
  const last = props.detail.checkpoints.at(-1);
  return run("checkpoint", () =>
    createActivityCheckpoint(
      props.detail.id,
      {
        ...settings,
        sort_order: last ? Math.min(1000, last.sort_order + 1) : 0,
        allow_qr: true,
        allow_code: true,
        require_registration: true,
        grace_seconds: 15,
      },
      props.actorId,
    ),
  );
}

function openCheckpoint(id: string, deleting: boolean) {
  error.value = undefined;
  checkpointDialog.value = { id, deleting };
}

function closeCheckpoint() {
  if (busy.value) return;
  checkpointDialog.value = undefined;
  error.value = undefined;
}

async function editCheckpoint(settings: CheckpointSettings) {
  const cp = target.value;
  if (!cp || !editableCheckpoints.value) return false;
  const changes = checkpointHasHistory(cp)
    ? { rotation_seconds: settings.rotation_seconds }
    : settings;
  const saved = await run("checkpoint", () => updateActivityCheckpoint(cp, changes, props.actorId));
  if (saved) closeCheckpoint();
  return saved;
}

function deleteBlocker(cp: ActivityCheckpoint): MessageKey | undefined {
  if (!editableCheckpoints.value) return "activity.conflict.checkpoint";
  if (cp.session_status === "open" || cp.session_status === "paused")
    return "activity.error.checkpoint_session_active";
  if (props.detail.checkpoints.length === 1) return "activity.error.last_checkpoint";
}

async function removeCheckpoint() {
  const cp = target.value;
  if (!cp || deleteBlocker(cp)) return;
  const saved = await run("checkpoint", () =>
    deleteActivityCheckpoint(props.detail.id, cp.id, props.actorId),
  );
  if (saved) closeCheckpoint();
}

function pickOrganizer(candidate: { user_id: string }) {
  if (organizerIds.value.has(candidate.user_id)) return;
  error.value = undefined;
  stepUp.value = { kind: "org_add", userId: candidate.user_id };
}

const stepUpTarget = computed(() => {
  const op = stepUp.value;
  if (!op) return;
  const { id: activity_id, version } = props.detail;
  if (op.kind === "cancel" || op.kind === "archive") return { activity_id, version };
  return { activity_id, action: op.kind === "org_add" ? "add" : "revoke", user_id: op.userId };
});

async function onVerified({ reason, stepUpId }: { reason: string; stepUpId: string }) {
  const op = stepUp.value;
  stepUp.value = undefined;
  if (!op) return;
  const { id, version } = props.detail;
  if (op.kind === "cancel" || op.kind === "archive") {
    const transition = op.kind === "cancel" ? cancelAdminActivity : archiveAdminActivity;
    await run(op.kind, () => transition(id, version, reason, stepUpId, props.actorId));
  } else {
    const update = op.kind === "org_add" ? addActivityOrganizer : revokeActivityOrganizer;
    await run(op.kind, () => update(id, op.userId, reason, stepUpId, props.actorId));
  }
}
</script>

<template>
  <section class="admin-stack activity-scroll-frame" data-testid="admin-activity-detail">
    <UiCard class="activity-panel" surface="auto">
      <ContextMenuHost :menu="menu" />
      <div :ref="menu.regionRef" class="activity-toolbar activity-brief">
        <ActivityCover :activity="detail" />
        <div class="activity-heading">
          <div class="activity-inline-actions">
            <h2>{{ detail.title }}</h2>
            <UiBadge :variant="statusBadgeVariant(detail.status)">{{
              t(`activity.status.${detail.status}`)
            }}</UiBadge>
          </div>
          <div class="activity-meta">
            <strong>{{ categoryNames(detail.categories) }}</strong>
            <span>{{ t(`activity.format.${detail.format}`) }}</span>
          </div>
          <div class="activity-meta activity-when">
            <span>
              <SiteIcon name="clock" aria-hidden="true" />
              {{ formatDateRange(detail.starts_at, detail.ends_at, locale) }}
            </span>
            <span v-if="detail.format !== 'online' && detail.location">
              <SiteIcon name="location" aria-hidden="true" />{{ detail.location }}
            </span>
          </div>
        </div>
        <UiAction
          v-if="published"
          :as="NuxtLink"
          :to="`/activities/${detail.slug}/console`"
          variant="primary"
        >
          <template #leading><SiteIcon name="pulse" aria-hidden="true" /></template>
          {{ t("activity.openConsole") }}
        </UiAction>
      </div>
      <p v-if="detail.status !== 'published'" class="admin-inset activity-muted">
        {{ t(`activity.admin.lifecycle.${detail.status}`) }}
      </p>
      <div
        v-if="detail.status !== 'archived'"
        class="admin-actions admin-filter-actions"
        data-neoverse-locale-group
      >
        <UiButton variant="secondary" :disabled="pending" @click="emit('edit')">{{
          t("activity.admin.edit")
        }}</UiButton>
        <UiButton
          v-if="detail.status === 'draft'"
          :disabled="pending"
          data-testid="admin-act-publish"
          @click="run('publish', () => publishAdminActivity(detail.id, detail.version, actorId))"
          >{{
            t("activity.admin.publish")
          }}</UiButton
        >
        <template v-else-if="published">
          <UiButton
            variant="secondary"
            :disabled="pending"
            @click="
              run('complete', () => completeAdminActivity(detail.id, detail.version, actorId))
            "
            >{{
              t("activity.admin.complete")
            }}</UiButton
          >
          <UiButton
            class="activity-cancel"
            variant="danger"
            :disabled="pending"
            @click="stepUp = { kind: 'cancel' }"
          >
            {{ t("activity.admin.cancel") }}
          </UiButton>
        </template>
        <UiButton
          v-else-if="admin.can('activity.manage')"
          :disabled="pending"
          variant="secondary"
          @click="stepUp = { kind: 'archive' }"
        >
          {{ t("activity.admin.archive") }}
        </UiButton>
      </div>
      <UiNotice v-if="error && !target" variant="warning" role="alert">{{ t(error) }}</UiNotice>
    </UiCard>
    <div ref="tabs" class="activity-tabs">
      <UiSegmentedControl
        v-model="panel"
        :disabled="pending"
        :options="panels"
        :aria-label="t('activity.admin.heading')"
        @update:model-value="error = undefined"
      />
    </div>
    <ActivityRecords
      v-if="panel === 'registrations' || panel === 'audit'"
      :detail="detail"
      :actor-id="actorId"
      :audit="panel === 'audit'"
      @refresh="emit('refresh')"
    />
    <ActivityAttendance
      v-if="panel === 'attendance'"
      :detail="detail"
      :actor-id="actorId"
      @refresh="emit('refresh')"
    />
    <KeepAlive>
      <ActivityAdminContent
        v-if="panel === 'content'"
        :detail="detail"
        :actor-id="actorId"
        :editable="detail.status !== 'archived'"
        :disabled="pending"
        @refresh="emit('refresh')"
        @updated="emit('updated', $event)"
      />
    </KeepAlive>
    <KeepAlive>
      <UiCard v-if="panel === 'checkpoints'" class="activity-panel" surface="auto">
        <ActivityCheckpointForm
          v-if="editableCheckpoints"
          :disabled="pending"
          :save="addCheckpoint"
        />
        <p v-else class="activity-muted">{{ t("activity.conflict.checkpoint") }}</p>
        <div
          v-for="cp in detail.checkpoints"
          :key="cp.id"
          class="activity-section admin-inset"
          data-neoverse-material="solid"
        >
          <div class="activity-toolbar">
            <h3 class="ui-section-title">
              <SiteIcon name="scan" aria-hidden="true" />{{ cp.title }}
            </h3>
            <div v-if="editableCheckpoints" class="activity-inline-actions">
              <UiButton
                size="sm"
                variant="secondary"
                :disabled="pending"
                @click="openCheckpoint(cp.id, false)"
              >
                {{ t("activity.admin.editCheckpoint") }}
              </UiButton>
              <UiButton
                size="sm"
                variant="danger"
                :disabled="pending || !!deleteBlocker(cp)"
                @click="openCheckpoint(cp.id, true)"
              >
                {{ t("activity.admin.deleteCheckpoint") }}
              </UiButton>
            </div>
          </div>
          <div class="activity-meta">
            <span>{{ t(`activity.checkpoint.${cp.kind}`) }}</span>
            <span>{{
              t(
                cp.required_for_completion
                  ? "activity.checkpoint.required"
                  : "activity.checkpoint.optional",
              )
            }}</span>
            <UiBadge size="sm" :variant="sessionTone[cp.session_status ?? 'closed']">
              {{ t(`activity.console.session.${cp.session_status ?? "closed"}`) }}
            </UiBadge>
          </div>
          <template v-if="editableCheckpoints">
            <p v-if="deleteBlocker(cp) || checkpointHasHistory(cp)" class="activity-muted">
              {{ t(deleteBlocker(cp) ?? "activity.error.checkpoint_has_history") }}
            </p>
            <PulseRotationSetting
              :checkpoint="cp"
              :actor-id="actorId"
              :disabled="pending"
              @refresh="emit('refresh')"
            />
          </template>
        </div>
        <UiDialog
          v-if="checkpointDialog && target"
          open
          :title="
            t(
              checkpointDialog.deleting
                ? 'activity.admin.deleteCheckpoint'
                : 'activity.admin.editCheckpoint',
            )
          "
          :description="target.title"
          @update:open="!$event && closeCheckpoint()"
        >
          <p v-if="checkpointDialog.deleting">{{ t("activity.admin.deleteCheckpointHint") }}</p>
          <ActivityCheckpointForm
            v-else
            :checkpoint="target"
            :disabled="pending || !editableCheckpoints"
            :save="editCheckpoint"
            @cancel="closeCheckpoint"
          />
          <UiNotice v-if="error" variant="warning" role="alert">{{ t(error) }}</UiNotice>
          <template v-if="checkpointDialog.deleting" #footer>
            <UiButton variant="secondary" :disabled="busy" @click="closeCheckpoint">
              {{ t("activity.admin.cancelBtn") }}
            </UiButton>
            <UiButton
              variant="danger"
              :loading="busy"
              :disabled="pending || !!deleteBlocker(target)"
              @click="removeCheckpoint"
            >
              {{ t("activity.admin.confirmDeleteCheckpoint") }}
            </UiButton>
          </template>
        </UiDialog>
      </UiCard>
    </KeepAlive>
    <UiCard v-if="panel === 'organizers'" class="activity-panel" surface="auto">
      <template v-if="admin.can('activity.manage')">
        <p class="activity-muted">{{ t("activity.manual.organizerPickerHint") }}</p>
        <ActivityParticipantPicker
          mode="organizer"
          :activity-id="detail.id"
          :actor-id="actorId"
          control-id="org-candidate-search"
          :disabled="pending"
          :exclude-ids="organizerIds"
          @select="pickOrganizer"
        />
      </template>
      <p v-else class="activity-muted">{{ t("activity.admin.organizerPermission") }}</p>
      <div
        v-for="org in detail.organizers"
        :key="org.id"
        class="activity-toolbar admin-inset"
        data-neoverse-material="solid"
      >
        <span class="admin-identity">
          <UiAvatar
            :name="org.real_name || org.login_name"
            shape="circle"
            size="sm"
            aria-hidden="true"
          />
          <bdi>{{ adminIdentity(org) }}</bdi>
        </span>
        <UiButton
          v-if="admin.can('activity.manage')"
          :disabled="pending"
          size="sm"
          variant="ghost"
          @click="stepUp = { kind: 'org_revoke', userId: org.user_id }"
          >{{
            t("activity.admin.revokeOrganizer")
          }}</UiButton
        >
      </div>
    </UiCard>
    <ActivityStepUpDialog
      v-if="stepUp && stepUpTarget"
      open
      :purpose="
        stepUp.kind === 'cancel'
          ? 'activity_cancel'
          : stepUp.kind === 'archive'
            ? 'activity_archive'
            : 'activity_organizer'
      "
      :actor-id="actorId"
      :target="stepUpTarget"
      @close="stepUp = undefined"
      @verified="onVerified"
    />
  </section>
</template>

<style scoped>
.activity-brief .activity-heading {
  flex: 1 1 18rem;
}
.activity-brief h2 {
  font-size: var(--neoverse-font-size-xl);
}
.activity-brief strong {
  color: var(--neoverse-effect-status-info-text);
}
.activity-when span {
  display: inline-flex;
  gap: var(--neoverse-space-1);
  font-variant-numeric: tabular-nums;
}
.activity-when [data-icon] {
  flex: none;
  inline-size: var(--neoverse-icon-size-md);
  block-size: 1lh;
  color: var(--neoverse-color-accent-primary);
}
.activity-cancel {
  margin-inline-start: auto;
}
</style>
