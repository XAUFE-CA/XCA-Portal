<script setup lang="ts">
import {
  UiButton,
  UiCheckbox,
  UiDialog,
  UiField,
  UiInput,
  UiNotice,
  UiSelect,
  UiTextarea,
} from "@neoverse-ui/vue";
import { computed, onScopeDispose, reactive, ref, shallowRef, toRef } from "vue";
import AuditRange from "~/components/admin/AuditRange.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { getAdminActivity } from "~/features/activity/api";
import { activityEditor, activityPayload, mergeActivityDraft } from "~/features/activity/editor";
import { activityCoverSource } from "~/features/activity/presentation";
import { readActivitySave, unknownSave, writeActivity } from "~/features/activity/save";
import {
  ACTIVITY_ELIGIBILITIES,
  ACTIVITY_FORMATS,
  ACTIVITY_ONLINE_POLICIES,
  ACTIVITY_VISIBILITIES,
  type ActivityDetail,
  type ActivityInput,
  activityErrorKey,
} from "~/features/activity/types";
import { ContextMenuHost, useCoverMenu } from "~/features/context-menu";
import CoverPicker from "~/features/media/CoverPicker.vue";
import CoverPickerSkeleton from "~/features/media/CoverPickerSkeleton.vue";
import {
  CoverUploadError,
  coverUploadMessage,
  useCoverUpload,
} from "~/features/media/useCoverUpload";
import ActivityCategoryField from "./ActivityCategoryField.vue";

const props = defineProps<{ editing?: ActivityDetail; actorId: string }>();
const emit = defineEmits<{
  close: [];
  saved: [detail: ActivityDetail];
  denied: [status: number];
  refreshed: [detail: ActivityDetail];
}>();
const { t } = useSiteLocale();
const menu = useCoverMenu("activity");
const creation = useActivityCreation();
const owner = props.actorId;
const base = shallowRef(props.editing);
const editor =
  !base.value && creation.value?.owner === owner
    ? creation.value
    : reactive(activityEditor(base.value));
const form = toRef(editor, "form");
const error = toRef(editor, "error");
const file = toRef(editor, "file");
const media = useCoverUpload("activity-cover", file);
const { enabled, supported, checkingUpload, uploading } = media;
const removed = ref(false);
const current = computed(() => (removed.value ? undefined : activityCoverSource(base.value)));
const hasCover = computed(() => !!(base.value?.cover_image || base.value?.cover_url));
const unavailable = computed(() => !enabled.value && !!(file.value || editor.blocked));
const busy = ref(false);
const checking = ref(false);
const stale = ref(false);
const lifetime = new AbortController();
const { signal } = lifetime;
onScopeDispose(() => lifetime.abort());
const invalidClock = ref(false);
const formats = computed(() =>
  ACTIVITY_FORMATS.map((value) => ({ value, label: t(`activity.format.${value}`) })),
);
const visibility = computed(() =>
  ACTIVITY_VISIBILITIES.map((value) => ({ value, label: t(`activity.visibility.${value}`) })),
);
const eligibility = computed(() =>
  ACTIVITY_ELIGIBILITIES.map((value) => ({ value, label: t(`activity.eligibility.${value}`) })),
);
const policies = computed(() =>
  ACTIVITY_ONLINE_POLICIES.map((value) => ({ value, label: t(`activity.policy.${value}`) })),
);

function active() {
  return (
    !signal.aborted &&
    props.actorId === owner &&
    (base.value ? props.editing?.id === base.value.id : creation.value === editor)
  );
}

function cancel() {
  if (busy.value && !uploading.value) return;
  lifetime.abort();
  media.reset();
  emit("close");
}

function removeCover() {
  file.value = undefined;
  editor.blocked = false;
  removed.value = supported.value && hasCover.value;
  error.value = undefined;
}

function saved(detail: ActivityDetail) {
  media.committed();
  if (!base.value) creation.value = undefined;
  emit("saved", detail);
}

function accessLost(status: number) {
  if (status !== 401 && status !== 403 && status !== 404) return false;
  media.reset();
  file.value = undefined;
  emit("denied", status);
  return true;
}

async function checkSave() {
  const pending = editor.pending;
  if (!pending) return;
  checking.value = true;
  let bound: string | undefined;
  if (pending.cover_change?.action === "set") {
    try {
      bound = await media.boundResource(owner);
    } catch (cause) {
      if (!(cause instanceof CoverUploadError && cause.status === 404)) throw cause;
    }
  }
  if (!active()) return;
  const result = await readActivitySave(pending, base.value, owner, signal, bound);
  if (!active()) return;
  if (result?.ok) saved(result.data);
  else if (!result || !accessLost(result.status)) {
    if (!result) editor.pending = undefined;
    error.value = "activity.editor.uncertain";
  }
}

async function loadLatest() {
  const previous = base.value;
  if (!previous || busy.value) return;
  busy.value = true;
  const result = await getAdminActivity(previous.id, owner, signal);
  if (!active()) return;
  busy.value = false;
  if (!result.ok) {
    if (!accessLost(result.status)) error.value = activityErrorKey(result.code);
    return;
  }
  emit("refreshed", result.data);
  if (result.data.status === "archived") {
    emit("close");
    return;
  }
  form.value = mergeActivityDraft(form.value, previous, result.data);
  base.value = result.data;
  stale.value = false;
  error.value = "activity.editor.review";
}

async function submit(input: ActivityInput, edit?: ActivityDetail) {
  if (file.value) {
    const imageId = await media.upload(owner, edit?.id);
    if (!active() || !imageId) return;
    input.cover_url = null;
    input.cover_change = { action: "set", image_id: imageId };
  } else if (removed.value && supported.value) {
    input.cover_url = null;
    input.cover_change = { action: "remove" };
  }
  editor.pending = input;
  const res = await writeActivity(input, edit, owner, signal);
  if (!active()) return;
  if (!res.ok && unknownSave(res)) return checkSave();
  editor.pending = undefined;
  if (res.ok) saved(res.data);
  else if (!accessLost(res.status)) {
    stale.value = res.code === "version_conflict";
    error.value =
      file.value && res.code === "activity_conflict"
        ? "activity.cover.conflict"
        : activityErrorKey(res.code, !edit || input.slug !== edit.slug ? "create" : "edit");
  }
}

async function save() {
  if (busy.value || stale.value || !active()) return;
  busy.value = true;
  error.value = undefined;
  try {
    if (editor.pending) return await checkSave();
    if (editor.blocked || unavailable.value) return;
    if (invalidClock.value) {
      error.value = "adminAudit.invalidClock";
      return;
    }
    const edit = base.value;
    const payload = activityPayload(form.value, edit);
    if ("error" in payload) {
      error.value = payload.error;
      return;
    }
    await submit(payload.input, edit);
  } catch (cause) {
    if (!active()) return;
    if (cause instanceof CoverUploadError && (cause.status === 401 || cause.status === 403)) {
      accessLost(cause.status);
    } else {
      error.value = editor.pending ? "activity.editor.uncertain" : coverUploadMessage(cause);
    }
  } finally {
    busy.value = false;
    checking.value = false;
  }
}
</script>

<template>
  <UiDialog
    open
    size="lg"
    :title="editing ? t('activity.admin.edit') : t('activity.admin.create')"
    @update:open="!$event && cancel()"
  >
    <ContextMenuHost :menu="menu" />
    <form
      :ref="menu.regionRef"
      id="activity-editor-form"
      class="activity-stack"
      :inert="busy || !!editor.pending"
      novalidate
      @submit.prevent="save"
      @input="error = undefined"
    >
      <section class="activity-section">
        <h3 class="ui-section-title">
          <SiteIcon name="audit" aria-hidden="true" />{{ t("activity.editor.basics") }}
        </h3>
        <div class="activity-form-grid">
          <UiField
            v-slot="field"
            control-id="act-title"
            :label="t('activity.admin.title')"
            required
          >
            <UiInput
              v-bind="field.controlAttrs"
              v-model="form.title"
              maxlength="160"
              data-testid="admin-act-title"
            />
          </UiField>
          <UiField v-slot="field" control-id="act-slug" :label="t('activity.admin.slug')" required>
            <UiInput
              v-bind="field.controlAttrs"
              v-model="form.slug"
              maxlength="80"
              :disabled="Boolean(editing && editing.status !== 'draft')"
              data-testid="admin-act-slug"
            />
          </UiField>
        </div>
        <p v-if="editing && editing.status !== 'draft'" class="activity-muted">
          {{ t("activity.editor.fixedSlug") }}
        </p>
        <ActivityCategoryField
          v-model="form.categories"
          :actor-id="actorId"
          :disabled="busy"
          @update:model-value="error = undefined"
        />
        <div class="activity-form-grid">
          <UiField
            v-slot="field"
            control-id="act-organizer"
            :label="t('activity.admin.organizerLabel')"
          >
            <UiInput v-bind="field.controlAttrs" v-model="form.organizer_label" maxlength="120" />
          </UiField>
          <UiField v-slot="field" control-id="act-summary" :label="t('activity.admin.summary')">
            <UiInput v-bind="field.controlAttrs" v-model="form.summary" maxlength="400" />
          </UiField>
        </div>
        <UiCheckbox v-model="form.featured">{{ t("activity.admin.featured") }}</UiCheckbox>
        <CoverPickerSkeleton v-if="checkingUpload" :preview="!!(file || current)" />
        <CoverPicker
          v-else-if="enabled"
          v-model="file"
          v-model:blocked="editor.blocked"
          purpose="activity-cover"
          :current="current"
          :disabled="busy || !!editor.pending"
          @remove="removeCover"
          @update:model-value="error = undefined"
        />
        <div v-if="!checkingUpload && unavailable" class="activity-inline-actions">
          <UiNotice role="alert" variant="warning">{{ t("activity.cover.disabled") }}</UiNotice>
          <UiButton type="button" variant="secondary" @click="removeCover">{{
            t("media.remove")
          }}</UiButton>
        </div>
        <div
          v-else-if="
            !checkingUpload &&
            hasCover &&
            !file &&
            !editor.blocked &&
            (removed || !current || !enabled)
          "
          class="activity-inline-actions"
        >
          <template v-if="removed">
            <span class="activity-muted">{{ t("activity.cover.removing") }}</span>
            <UiButton type="button" variant="secondary" @click="removed = false">{{
              t("activity.cover.undo")
            }}</UiButton>
          </template>
          <template v-else>
            <span class="activity-muted">{{
              t(current ? "activity.cover.kept" : "activity.cover.external")
            }}</span>
            <UiButton v-if="supported" type="button" variant="secondary" @click="removeCover">{{
              t("media.remove")
            }}</UiButton>
          </template>
        </div>
      </section>

      <section class="activity-section">
        <h3 class="ui-section-title">
          <SiteIcon name="activities" aria-hidden="true" />{{ t("activity.editor.schedule") }}
        </h3>
        <AuditRange
          v-model:from="form.starts_at"
          v-model:to="form.ends_at"
          :labels="{ from: t('activity.admin.startsAt'), to: t('activity.admin.endsAt') }"
          required
          @update:invalid="invalidClock = $event"
          @update:from="error = undefined"
          @update:to="error = undefined"
        />
        <div class="activity-form-grid">
          <UiField v-slot="field" control-id="act-fmt" :label="t('activity.admin.format')">
            <UiSelect
              v-bind="field.controlAttrs"
              v-model="form.format"
              :options="formats"
              :aria-label="t('activity.admin.format')"
              @update:model-value="error = undefined"
            />
          </UiField>
          <UiField
            v-if="form.format !== 'online'"
            v-slot="field"
            control-id="act-loc"
            :label="t('activity.admin.location')"
          >
            <UiInput v-bind="field.controlAttrs" v-model="form.location" maxlength="240" />
          </UiField>
        </div>
        <div v-if="form.format !== 'offline'" class="activity-form-grid">
          <UiField v-slot="field" control-id="act-online" :label="t('activity.admin.onlineUrl')">
            <UiInput
              v-bind="field.controlAttrs"
              v-model="form.online_url"
              inputmode="url"
              maxlength="500"
            />
          </UiField>
          <UiField v-slot="field" control-id="act-policy" :label="t('activity.admin.onlinePolicy')">
            <UiSelect
              v-bind="field.controlAttrs"
              v-model="form.online_access_policy"
              :options="policies"
              :aria-label="t('activity.admin.onlinePolicy')"
            />
          </UiField>
        </div>
      </section>

      <section class="activity-section">
        <h3 class="ui-section-title">
          <SiteIcon name="ticket" aria-hidden="true" />{{ t("activity.editor.registration") }}
        </h3>
        <div class="activity-form-grid">
          <UiField v-slot="field" control-id="act-vis" :label="t('activity.admin.visibility')">
            <UiSelect
              v-bind="field.controlAttrs"
              v-model="form.visibility"
              :options="visibility"
              :aria-label="t('activity.admin.visibility')"
            />
          </UiField>
          <UiField v-slot="field" control-id="act-elig" :label="t('activity.admin.eligibility')">
            <UiSelect
              v-bind="field.controlAttrs"
              v-model="form.eligibility"
              :options="eligibility"
              :aria-label="t('activity.admin.eligibility')"
            />
          </UiField>
        </div>
        <div class="activity-form-grid">
          <UiField v-slot="field" control-id="act-cap" :label="t('activity.admin.capacity')">
            <UiInput v-bind="field.controlAttrs" v-model="form.capacity" inputmode="numeric" />
          </UiField>
          <UiCheckbox v-model="form.waitlist_enabled">{{
            t("activity.admin.waitlist")
          }}</UiCheckbox>
        </div>
      </section>
      <section class="activity-section">
        <UiField v-slot="field" control-id="act-desc" :label="t('activity.admin.descriptionMd')">
          <UiTextarea
            v-bind="field.controlAttrs"
            v-model="form.description_md"
            :rows="4"
            maxlength="32000"
          />
        </UiField>
      </section>
    </form>
    <template #footer>
      <UiNotice v-if="error" role="alert" variant="warning">{{
        t(error, { count: editing?.registered_count ?? 0 })
      }}</UiNotice>
      <span v-else-if="busy" class="activity-save-status" role="status">
        {{
          t(
            uploading
              ? "activity.cover.uploading"
              : checking || stale
                ? "activity.editor.checking"
                : "activity.editor.saving",
          )
        }}
      </span>
      <UiNotice v-else-if="editor.pending" role="alert" variant="warning">{{
        t("activity.editor.uncertain")
      }}</UiNotice>
      <div class="activity-inline-actions">
        <UiButton variant="secondary" :disabled="busy && !uploading" @click="cancel">{{
          t("activity.admin.cancelBtn")
        }}</UiButton>
        <UiButton v-if="stale" :loading="busy" @click="loadLatest">{{
          t("activity.editor.reload")
        }}</UiButton>
        <UiButton v-else-if="editor.pending && !busy" @click="save">{{
          t("activity.editor.check")
        }}</UiButton>
        <UiButton
          v-else
          type="submit"
          form="activity-editor-form"
          :loading="busy"
          :disabled="busy || editor.blocked || unavailable"
          data-testid="admin-act-save"
          >{{
            t("activity.admin.save")
          }}</UiButton
        >
      </div>
    </template>
  </UiDialog>
</template>

<style scoped>
.activity-section + .activity-section {
  padding-block-start: var(--neoverse-space-4);
  border-block-start: var(--neoverse-border-width-thin) solid var(--neoverse-color-border-subtle);
}
.activity-save-status {
  align-self: center;
  text-align: end;
}
</style>
