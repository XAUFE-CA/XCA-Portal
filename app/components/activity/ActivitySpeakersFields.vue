<script setup lang="ts">
import { UiButton, UiField, UiInput, UiTextarea } from "@neoverse-ui/vue";
import { computed, ref, toRaw } from "vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { type ActivitySpeaker, MAX_ACTIVITY_SPEAKERS } from "~/features/activity/types";
import { useAdmin } from "~/features/admin/context";
import type { MemberSummary } from "~/features/admin/member-records";
import ActivitySpeakerPicker from "./ActivitySpeakerPicker.vue";

const items = defineModel<ActivitySpeaker[]>({ required: true });
defineProps<{ disabled: boolean }>();
const { t } = useSiteLocale();
const admin = useAdmin();
const pickerOpen = ref(false);
const canReadMembers = computed(() => admin.can("membership.read"));

// Assign stable keys per object so reordering preserves input identity without mutating payloads.
// 按对象分配稳定键，调整顺序时保留输入状态且不污染提交载荷。
const keys = new WeakMap<ActivitySpeaker, number>();
const memberIds = new WeakMap<ActivitySpeaker, string>();
let nextKey = 1;

function itemKey(item: ActivitySpeaker) {
  let id = keys.get(item);
  if (!id) {
    id = nextKey++;
    keys.set(item, id);
  }
  return id;
}

const pickedNames = computed(
  () => new Set(items.value.map((item) => item.name.trim()).filter(Boolean)),
);
const pickedIds = computed(() => {
  const ids = new Set<string>();
  for (const item of items.value) {
    const id = memberIds.get(toRaw(item));
    if (id) ids.add(id);
  }
  return ids;
});

function addMember(member: MemberSummary) {
  if (items.value.length >= MAX_ACTIVITY_SPEAKERS) return;
  const entry: ActivitySpeaker = {
    name: member.real_name.trim() || member.login_name.trim(),
    role: "",
    bio: "",
  };
  memberIds.set(entry, member.user_id);
  items.value = [...items.value, entry];
}

function addExternal() {
  if (items.value.length >= MAX_ACTIVITY_SPEAKERS) return;
  items.value = [...items.value, { name: "", role: "", bio: "" }];
}

function remove(index: number) {
  items.value = items.value.filter((_, idx) => idx !== index);
}

function move(index: number, delta: number) {
  const target = index + delta;
  if (target < 0 || target >= items.value.length) return;
  const next = items.value.slice();
  const [entry] = next.splice(index, 1);
  if (!entry) return;
  next.splice(target, 0, entry);
  items.value = next;
}
</script>

<template>
  <div class="activity-section" data-testid="editor-speakers">
    <div class="activity-toolbar">
      <h3 class="ui-section-title">
        <SiteIcon name="members" aria-hidden="true" />{{ t("activity.speakers") }}
      </h3>
      <div class="activity-inline-actions">
        <UiButton
          v-if="canReadMembers"
          type="button"
          size="sm"
          variant="secondary"
          :disabled="disabled"
          data-testid="editor-speaker-pick-toggle"
          @click="pickerOpen = !pickerOpen"
        >
          {{
            t(pickerOpen ? "activity.editor.closeMemberPicker" : "activity.editor.pickFromMembers")
          }}
        </UiButton>
        <UiButton
          type="button"
          size="sm"
          :variant="canReadMembers ? 'ghost' : 'secondary'"
          :disabled="disabled || items.length >= MAX_ACTIVITY_SPEAKERS"
          data-testid="editor-speaker-add"
          @click="addExternal"
        >
          {{
            t(canReadMembers ? "activity.editor.addExternalSpeaker" : "activity.editor.addSpeaker")
          }}
        </UiButton>
      </div>
    </div>
    <p v-if="!canReadMembers" class="activity-muted">
      {{ t("activity.editor.memberPickerUnavailable") }}
    </p>
    <p
      v-if="canReadMembers && pickerOpen"
      class="activity-muted"
      data-testid="speaker-member-privacy-hint"
    >
      {{ t("activity.editor.memberPickerPrivacyHint") }}
    </p>
    <ActivitySpeakerPicker
      v-if="canReadMembers && pickerOpen"
      :disabled="disabled"
      :full="items.length >= MAX_ACTIVITY_SPEAKERS"
      :picked-names="pickedNames"
      :picked-ids="pickedIds"
      @pick="addMember"
    />
    <p v-if="!items.length" class="activity-muted">{{ t("activity.editor.emptySpeakers") }}</p>
    <div
      v-for="(item, idx) in items"
      :key="itemKey(item)"
      class="activity-editor-item"
      data-neoverse-material="solid"
      data-testid="editor-speaker-item"
    >
      <div class="activity-toolbar">
        <strong>{{ t("activity.editor.speakerItem", { index: idx + 1 }) }}</strong>
        <div class="activity-inline-actions">
          <UiButton
            type="button"
            size="sm"
            variant="ghost"
            :disabled="disabled || idx === 0"
            @click="move(idx, -1)"
          >
            {{ t("activity.editor.moveUp") }}
          </UiButton>
          <UiButton
            type="button"
            size="sm"
            variant="ghost"
            :disabled="disabled || idx === items.length - 1"
            @click="move(idx, 1)"
          >
            {{ t("activity.editor.moveDown") }}
          </UiButton>
          <UiButton
            type="button"
            size="sm"
            variant="danger"
            :disabled="disabled"
            @click="remove(idx)"
          >
            {{ t("activity.editor.remove") }}
          </UiButton>
        </div>
      </div>
      <div class="activity-form-grid">
        <UiField
          v-slot="{ controlAttrs }"
          :control-id="`act-speaker-name-${idx}`"
          :label="t('activity.editor.speakerName')"
          required
        >
          <UiInput v-bind="controlAttrs" v-model="item.name" :disabled="disabled" maxlength="80" />
        </UiField>
        <UiField
          v-slot="{ controlAttrs }"
          :control-id="`act-speaker-role-${idx}`"
          :label="t('activity.editor.speakerRole')"
        >
          <UiInput v-bind="controlAttrs" v-model="item.role" :disabled="disabled" maxlength="100" />
        </UiField>
      </div>
      <UiField
        v-slot="{ controlAttrs }"
        :control-id="`act-speaker-bio-${idx}`"
        :label="t('activity.editor.speakerBio')"
      >
        <UiTextarea
          v-bind="controlAttrs"
          v-model="item.bio"
          :disabled="disabled"
          :rows="2"
          maxlength="300"
        />
      </UiField>
    </div>
  </div>
</template>
