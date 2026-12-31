<script setup lang="ts">
import {
  UiBadge,
  UiButton,
  UiCard,
  UiEmptyState,
  UiField,
  UiNotice,
  UiTextarea,
} from "@neoverse-ui/vue";
import { computed, onScopeDispose, ref, watch } from "vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { getAdminActivity } from "~/features/activity/api";
import {
  activityContentDraft,
  activityContentEqual,
  activityContentPayload,
} from "~/features/activity/editor";
import { unknownSave, writeActivity } from "~/features/activity/save";
import { type ActivityDetail, activityErrorKey } from "~/features/activity/types";
import type { MessageKey } from "~/i18n";
import ActivityAgendaFields from "./ActivityAgendaFields.vue";
import ActivityMarkdown from "./ActivityMarkdown.vue";
import ActivityResourceList from "./ActivityResourceList.vue";
import ActivityResourcesFields from "./ActivityResourcesFields.vue";
import ActivitySpeakerList from "./ActivitySpeakerList.vue";
import ActivitySpeakersFields from "./ActivitySpeakersFields.vue";

const props = defineProps<{
  detail: ActivityDetail;
  actorId: string;
  editable: boolean;
  disabled: boolean;
}>();
const emit = defineEmits<{ refresh: []; updated: [detail: ActivityDetail] }>();
const { t } = useSiteLocale();

const draft = ref(activityContentDraft(props.detail));
const saving = ref(false);
const error = ref<MessageKey>();
const savedNotice = ref(false);
const dirty = computed(() => !activityContentEqual(draft.value, props.detail));
const locked = computed(() => saving.value || props.disabled);
const lifetime = new AbortController();
onScopeDispose(() => lifetime.abort());

watch(
  () => props.detail,
  (next, prev) => {
    if (!prev || next.id !== prev.id || activityContentEqual(draft.value, prev)) {
      draft.value = activityContentDraft(next);
      error.value = undefined;
    }
  },
);

function clearFeedback() {
  error.value = undefined;
  savedNotice.value = false;
}

function discard() {
  draft.value = activityContentDraft(props.detail);
  clearFeedback();
}

async function save() {
  if (!props.editable || locked.value || !dirty.value) return;
  const payload = activityContentPayload(draft.value, props.detail);
  if ("error" in payload) {
    error.value = payload.error;
    savedNotice.value = false;
    return;
  }
  saving.value = true;
  clearFeedback();
  const { detail, actorId } = props;
  const { signal } = lifetime;
  let res = await writeActivity(payload.input, detail, actorId, signal);
  if (signal.aborted) return;
  if (!res.ok && unknownSave(res)) {
    const check = await getAdminActivity(detail.id, actorId, signal);
    if (signal.aborted) return;
    if (
      check.ok &&
      check.data.version > detail.version &&
      activityContentEqual(payload.input, check.data)
    ) {
      res = check;
    } else {
      error.value = "activity.editor.uncertain";
      saving.value = false;
      emit("refresh");
      return;
    }
  }
  saving.value = false;
  if (res.ok) {
    draft.value = activityContentDraft(res.data);
    savedNotice.value = true;
    emit("updated", res.data);
    return;
  }
  error.value = activityErrorKey(res.code, "edit");
  if (res.status === 401 || res.status === 403 || res.status === 409) emit("refresh");
}
</script>

<template>
  <form
    v-if="editable"
    class="admin-stack"
    data-testid="admin-activity-content"
    novalidate
    @submit.prevent="save"
    @input="clearFeedback"
  >
    <UiCard class="admin-panel admin-stack activity-program" surface="auto">
      <ActivitySpeakersFields
        v-model="draft.speakers"
        :disabled="locked"
        @update:model-value="clearFeedback"
      />
      <ActivityAgendaFields
        v-model="draft.agenda"
        :disabled="locked"
        :activity-start="detail.starts_at"
        :speakers="draft.speakers"
        @update:model-value="clearFeedback"
        @change="clearFeedback"
      />
      <section class="activity-section">
        <h3 class="ui-section-title">
          <SiteIcon name="audit" aria-hidden="true" />{{ t("activity.tabRecap") }}
        </h3>
        <ActivityResourcesFields
          v-model="draft.resources"
          :disabled="locked"
          @update:model-value="clearFeedback"
          @change="clearFeedback"
        />
        <UiField
          v-slot="{ controlAttrs }"
          control-id="act-recap"
          :label="t('activity.admin.recapMd')"
        >
          <UiTextarea
            v-bind="controlAttrs"
            v-model="draft.recap_md"
            :disabled="locked"
            :rows="5"
            maxlength="32000"
          />
        </UiField>
      </section>
      <UiNotice v-if="error" role="alert" variant="warning">{{ t(error) }}</UiNotice>
      <UiNotice v-else-if="savedNotice" role="status" variant="success">{{
        t("activity.admin.contentSaved")
      }}</UiNotice>
      <div class="admin-actions admin-filter-actions" data-neoverse-locale-group>
        <UiButton
          type="button"
          variant="secondary"
          :disabled="locked || !dirty"
          data-testid="admin-content-discard"
          @click="discard"
        >
          {{ t("activity.admin.discardContent") }}
        </UiButton>
        <UiButton
          type="submit"
          :loading="saving"
          :disabled="locked || !dirty"
          data-testid="admin-content-save"
        >
          {{ t("activity.admin.saveContent") }}
        </UiButton>
      </div>
    </UiCard>
  </form>

  <UiCard
    v-else
    class="admin-panel admin-stack activity-program"
    surface="auto"
    data-testid="admin-activity-content"
  >
    <section class="activity-section" data-neoverse-material="solid">
      <h3 class="ui-section-title">
        <SiteIcon name="clock" aria-hidden="true" />{{ t("activity.tabAgenda") }}
      </h3>
      <div v-if="detail.agenda.length" class="activity-agenda-list">
        <div v-for="(item, idx) in detail.agenda" :key="idx" class="activity-agenda-row">
          <span class="activity-agenda-time">{{ item.time }}</span>
          <div class="activity-heading">
            <div class="activity-inline-actions">
              <strong>{{ item.title }}</strong>
              <UiBadge v-if="item.speaker" size="sm" variant="neutral">{{ item.speaker }}</UiBadge>
            </div>
            <p v-if="item.description" class="activity-muted">{{ item.description }}</p>
          </div>
        </div>
      </div>
      <UiEmptyState v-else variant="compact" :title="t('activity.noAgenda')" />
    </section>

    <section class="activity-section" data-neoverse-material="solid">
      <h3 class="ui-section-title">
        <SiteIcon name="audit" aria-hidden="true" />{{ t("activity.tabRecap") }}
      </h3>
      <template v-if="detail.resources.length">
        <h4>{{ t("activity.resources") }}</h4>
        <ActivityResourceList :items="detail.resources" />
      </template>
      <template v-if="detail.recap_md">
        <h4>{{ t("activity.recap") }}</h4>
        <ActivityMarkdown :content="detail.recap_md" />
      </template>
      <UiEmptyState
        v-if="!detail.resources.length && !detail.recap_md"
        variant="compact"
        :title="t('activity.noResources')"
      />
    </section>

    <section class="activity-section" data-neoverse-material="solid">
      <h3 class="ui-section-title">
        <SiteIcon name="members" aria-hidden="true" />{{ t("activity.speakers") }}
      </h3>
      <ActivitySpeakerList v-if="detail.speakers.length" :speakers="detail.speakers" />
      <UiEmptyState v-else variant="compact" :title="t('activity.admin.noSpeakers')" />
    </section>
  </UiCard>
</template>

<style scoped>
.activity-program > .activity-section + .activity-section {
  border-block-start: var(--neoverse-border-width-thin) solid var(--neoverse-color-border-subtle);
}
.activity-agenda-time {
  white-space: normal;
  overflow-wrap: anywhere;
  max-inline-size: 16ch;
}
</style>
