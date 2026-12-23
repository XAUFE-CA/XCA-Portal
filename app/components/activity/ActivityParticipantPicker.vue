<script setup lang="ts">
import {
  UiBadge,
  UiButton,
  UiCheckbox,
  UiField,
  UiNotice,
  UiSearchBox,
  UiSpinner,
} from "@neoverse-ui/vue";
import { computed, onBeforeUnmount, ref, useId, watch } from "vue";
import { listActivityParticipantCandidates } from "~/features/activity/candidates";
import {
  blockReasonMessageKey,
  type CandidateBlockReason,
  candidateBlockReason,
  type ManualPickMode,
  selectableCandidates,
} from "~/features/activity/manual";
import type {
  ActivityParticipantCandidate,
  ActivityParticipantCandidatePage,
  RegistrationStatus,
} from "~/features/activity/types";
import { adminIdentity } from "~/features/admin/identity";
import type { MessageKey } from "~/i18n";

const props = withDefaults(
  defineProps<{
    activityId: string;
    actorId?: string;
    controlId?: string;
    disabled?: boolean;
    mode: ManualPickMode;
    checkpointId?: string;
    selectedUserId?: string;
    selectedUserIds?: readonly string[];
    multiple?: boolean;
    excludeIds?: ReadonlySet<string>;
  }>(),
  {
    actorId: undefined,
    controlId: undefined,
    disabled: false,
    checkpointId: undefined,
    selectedUserId: undefined,
    selectedUserIds: undefined,
    multiple: false,
    excludeIds: undefined,
  },
);
const emit = defineEmits<{
  select: [candidate: ActivityParticipantCandidate];
  toggle: [candidate: ActivityParticipantCandidate];
  toggleMany: [candidates: ActivityParticipantCandidate[], selected: boolean];
}>();
const { t } = useSiteLocale();

const fallbackId = useId();
const searchId = computed(() => props.controlId || fallbackId);
const q = ref("");
const appliedQ = ref("");
const cursors = ref<string[]>([]);
const page = ref<ActivityParticipantCandidatePage>();
const loading = ref(false);
const loadError = ref<"denied" | "error">();
let sequence = 0;
let controller: AbortController | undefined;

const queryValid = computed(() => /^[^\p{Cc}]{0,64}$/u.test(q.value.trim()));
const emptyExclude = new Set<string>();
const selectedSet = computed(
  () =>
    new Set(
      props.multiple
        ? (props.selectedUserIds ?? [])
        : props.selectedUserId
          ? [props.selectedUserId]
          : [],
    ),
);
const pageSelectable = computed(() =>
  selectableCandidates(page.value?.candidates ?? [], props.mode, props.excludeIds ?? emptyExclude),
);
const allPageSelected = computed(
  () =>
    pageSelectable.value.length > 0 &&
    pageSelectable.value.every((item) => selectedSet.value.has(item.user_id)),
);
const somePageSelected = computed(() =>
  pageSelectable.value.some((item) => selectedSet.value.has(item.user_id)),
);

function blockFor(item: ActivityParticipantCandidate): CandidateBlockReason | undefined {
  return candidateBlockReason(item, props.mode, props.excludeIds ?? emptyExclude);
}

function isChosen(item: ActivityParticipantCandidate): boolean {
  return selectedSet.value.has(item.user_id);
}

function togglePageAll() {
  if (props.disabled || !pageSelectable.value.length) return;
  emit("toggleMany", pageSelectable.value, !allPageSelected.value);
}

function buttonKey(item: ActivityParticipantCandidate): MessageKey {
  if (isChosen(item)) return "activity.manual.selected";
  const block = blockFor(item);
  return block ? blockReasonMessageKey(block) : "activity.manual.select";
}

function regStatusKey(status: RegistrationStatus): MessageKey {
  return `activity.reg.${status}`;
}

async function load() {
  const current = ++sequence;
  controller?.abort();
  const ctrl = new AbortController();
  controller = ctrl;
  loading.value = true;
  loadError.value = undefined;
  const res = await listActivityParticipantCandidates(
    props.activityId,
    {
      scope: props.mode === "organizer" ? "organizer" : "participant",
      q: appliedQ.value,
      checkpointId: props.mode === "checkin" ? props.checkpointId : undefined,
      cursor: cursors.value.at(-1),
      limit: 8,
    },
    props.actorId,
    ctrl.signal,
  );
  if (current !== sequence) return;
  loading.value = false;
  if (res.ok) page.value = res.data;
  else {
    page.value = undefined;
    loadError.value = res.status === 403 ? "denied" : "error";
  }
}

function apply() {
  if (!queryValid.value) return;
  appliedQ.value = q.value.trim();
  cursors.value = [];
  void load();
}

function go(next: boolean) {
  const cursor = page.value?.next_cursor;
  if (next && cursor) cursors.value = [...cursors.value, cursor];
  else if (!next && cursors.value.length) cursors.value = cursors.value.slice(0, -1);
  void load();
}

function choose(item: ActivityParticipantCandidate) {
  if (props.disabled || (blockFor(item) && !isChosen(item))) return;
  if (props.multiple) emit("toggle", item);
  else emit("select", item);
}

watch(
  () => [props.activityId, props.mode, props.checkpointId, props.actorId],
  () => {
    cursors.value = [];
    page.value = undefined;
    void load();
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  sequence++;
  controller?.abort();
});
</script>

<template>
  <div class="participant-picker" data-testid="participant-picker">
    <div class="activity-control-row">
      <UiField
        v-slot="{ controlAttrs }"
        :control-id="searchId"
        :label="t('activity.manual.searchLabel')"
        :message="queryValid ? undefined : t('adminMembers.searchInvalid')"
        :validation="queryValid ? 'none' : 'error'"
      >
        <UiSearchBox
          v-bind="controlAttrs"
          v-model="q"
          autocomplete="off"
          :disabled="disabled"
          :placeholder="t('activity.manual.searchPlaceholder')"
          :clear-label="t('adminMembers.clearSearch')"
          :validation="queryValid ? 'none' : 'error'"
          @keydown.enter.prevent="apply"
          @clear="apply"
        />
      </UiField>
      <UiButton
        type="button"
        variant="secondary"
        :disabled="disabled || !queryValid"
        data-testid="participant-search-btn"
        @click="apply"
      >
        {{ t("adminRoles.search") }}
      </UiButton>
    </div>
    <p class="activity-muted">
      {{ t(multiple ? "activity.manual.selectUsersHint" : "activity.manual.selectUserHint") }}
    </p>

    <UiSpinner v-if="loading" :label="t('activity.manual.loadingUsers')" />
    <div v-else-if="loadError" class="activity-inline-actions">
      <UiNotice variant="warning" role="status">
        {{ t(loadError === "denied" ? "activity.manual.noPermission" : "adminRoles.readError") }}
      </UiNotice>
      <UiButton type="button" size="sm" variant="secondary" @click="load">
        {{ t("activity.retry") }}
      </UiButton>
    </div>
    <template v-else-if="page">
      <div v-if="multiple && page.candidates.length" class="participant-picker-toolbar">
        <UiCheckbox
          :model-value="allPageSelected"
          :indeterminate="somePageSelected && !allPageSelected"
          :disabled="disabled || !pageSelectable.length"
          data-testid="participant-select-all"
          @update:model-value="togglePageAll"
        >
          {{ t("activity.manual.selectPageAll", { count: pageSelectable.length }) }}
        </UiCheckbox>
      </div>
      <ul v-if="page.candidates.length" class="participant-picker-list">
        <li
          v-for="item in page.candidates"
          :key="item.user_id"
          class="participant-picker-row"
          :class="{ 'participant-picker-row--selected': isChosen(item) }"
          data-testid="participant-row"
        >
          <div class="activity-heading">
            <strong><bdi>{{ adminIdentity(item) }}</bdi></strong>
            <div class="activity-inline-actions">
              <UiBadge size="sm" variant="neutral">
                {{
                  t(
                    item.is_active_member
                      ? "activity.manual.activeMember"
                      : "activity.manual.accountOnly",
                  )
                }}
              </UiBadge>
              <UiBadge
                v-if="mode !== 'organizer'"
                size="sm"
                :variant="item.registration_status === 'registered' ? 'success' : 'neutral'"
              >
                {{
                  item.registration_status
                    ? t(regStatusKey(item.registration_status))
                    : t("activity.manual.notRegistered")
                }}
              </UiBadge>
              <UiBadge v-if="!item.eligible" size="sm" variant="warning">
                {{ t("activity.manual.ineligible") }}
              </UiBadge>
              <UiBadge
                v-else-if="mode === 'checkin' && item.checked_in"
                size="sm"
                variant="success"
              >
                {{ t("activity.manual.alreadyCheckedIn") }}
              </UiBadge>
            </div>
          </div>
          <UiButton
            type="button"
            size="sm"
            :variant="isChosen(item) ? 'primary' : 'secondary'"
            :aria-pressed="multiple ? isChosen(item) : undefined"
            :disabled="disabled || (!!blockFor(item) && !isChosen(item))"
            :data-testid="`participant-select-${item.login_name}`"
            @click="choose(item)"
          >
            {{ t(buttonKey(item)) }}
          </UiButton>
        </li>
      </ul>
      <p v-else class="activity-muted" role="status">{{ t("activity.manual.noUsers") }}</p>
      <nav
        v-if="cursors.length || page.next_cursor"
        class="activity-inline-actions"
        :aria-label="t('adminMembers.pagination')"
      >
        <UiButton
          type="button"
          size="sm"
          variant="secondary"
          :disabled="disabled || !cursors.length"
          @click="go(false)"
        >
          {{ t("adminMembers.previous") }}
        </UiButton>
        <span class="activity-muted" aria-live="polite">
          {{ t("adminMembers.page", { page: cursors.length + 1 }) }}
        </span>
        <UiButton
          type="button"
          size="sm"
          variant="secondary"
          :disabled="disabled || !page.next_cursor"
          @click="go(true)"
        >
          {{ t("adminMembers.next") }}
        </UiButton>
      </nav>
    </template>
  </div>
</template>

<style scoped>
.participant-picker {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--neoverse-space-3);
}
.participant-picker-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--neoverse-space-2);
}
.participant-picker-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--neoverse-space-2);
  max-height: 22rem;
  overflow-y: auto;
}
.participant-picker-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--neoverse-space-2);
  padding: var(--neoverse-space-2);
  border: 1px solid var(--neoverse-color-border-subtle);
  border-radius: var(--neoverse-radius-sm, 0.375rem);
}
.participant-picker-row--selected {
  border-color: var(--neoverse-color-border-strong);
}
</style>
