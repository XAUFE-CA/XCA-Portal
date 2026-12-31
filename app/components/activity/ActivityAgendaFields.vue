<script setup lang="ts">
import { UiButton, UiField, UiInput, UiTextarea, UiTimePicker } from "@neoverse-ui/vue";
import { computed } from "vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import {
  formatAgendaClock,
  isClockTime,
  nextAgendaSlot,
  parseAgendaClock,
} from "~/features/activity/editor";
import {
  type ActivityAgendaItem,
  type ActivitySpeaker,
  MAX_ACTIVITY_AGENDA,
} from "~/features/activity/types";

const items = defineModel<ActivityAgendaItem[]>({ required: true });
const props = defineProps<{
  disabled: boolean;
  activityStart?: string;
  speakers?: readonly ActivitySpeaker[];
}>();
const emit = defineEmits<{ change: [] }>();
const { t } = useSiteLocale();
const clockFields = computed(
  () =>
    [
      { bound: "start", label: t("activity.editor.agendaStart") },
      { bound: "end", label: t("activity.editor.agendaEnd") },
    ] as const,
);

// Assign stable keys per object so reordering preserves input identity without mutating payloads.
// 按对象分配稳定键，调整顺序时保留输入状态且不污染提交载荷。
const keys = new WeakMap<ActivityAgendaItem, number>();
let nextKey = 1;

function itemKey(item: ActivityAgendaItem) {
  let id = keys.get(item);
  if (!id) {
    id = nextKey++;
    keys.set(item, id);
  }
  return id;
}

const speakerChoices = computed(() => {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const sp of props.speakers ?? []) {
    const name = sp.name.trim();
    if (name && !seen.has(name)) {
      seen.add(name);
      names.push(name);
    }
  }
  return names;
});

function clockState(raw: string) {
  const parsed = parseAgendaClock(raw);
  if (parsed.mode === "custom") return parsed;
  const validStart = isClockTime(parsed.start);
  const validEnd = isClockTime(parsed.end);
  const orderInvalid = validStart && validEnd && parsed.end <= parsed.start;
  return {
    ...parsed,
    invalid: {
      start: parsed.start !== "" && !validStart,
      end: (parsed.end !== "" && !validEnd) || orderInvalid,
    },
    orderInvalid,
  };
}

function updateClock(item: ActivityAgendaItem, bound: "start" | "end", value: string) {
  const parsed = parseAgendaClock(item.time);
  const start = bound === "start" ? value : parsed.mode === "clock" ? parsed.start : "";
  const end = bound === "end" ? value : parsed.mode === "clock" ? parsed.end : "";
  item.time = formatAgendaClock(start, end);
  emit("change");
}

function useClockRange(item: ActivityAgendaItem) {
  item.time = nextAgendaSlot([], props.activityStart);
  emit("change");
}

function assignSpeaker(item: ActivityAgendaItem, name: string) {
  item.speaker = name;
  emit("change");
}

function add() {
  if (items.value.length >= MAX_ACTIVITY_AGENDA) return;
  items.value = [
    ...items.value,
    {
      time: nextAgendaSlot(items.value, props.activityStart),
      title: "",
      speaker: "",
      description: "",
    },
  ];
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
  <div class="activity-section" data-testid="editor-agenda">
    <div class="activity-toolbar">
      <h3 class="ui-section-title">
        <SiteIcon name="clock" aria-hidden="true" />{{ t("activity.tabAgenda") }}
      </h3>
      <UiButton
        type="button"
        size="sm"
        variant="secondary"
        :disabled="disabled || items.length >= MAX_ACTIVITY_AGENDA"
        data-testid="editor-agenda-add"
        @click="add"
      >
        {{ t("activity.editor.addAgenda") }}
      </UiButton>
    </div>
    <p v-if="!items.length" class="activity-muted">{{ t("activity.editor.emptyAgenda") }}</p>
    <div
      v-for="(item, idx) in items"
      :key="itemKey(item)"
      class="activity-editor-item"
      data-neoverse-material="solid"
      data-testid="editor-agenda-item"
    >
      <div class="activity-toolbar">
        <strong>{{ t("activity.editor.agendaItem", { index: idx + 1 }) }}</strong>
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
      <template v-for="slot in [clockState(item.time)]" :key="slot.mode">
        <UiField
          v-if="slot.mode === 'clock'"
          :label="t('activity.editor.agendaTime')"
          :message="slot.orderInvalid ? t('activity.editor.agendaEndAfterStart') : undefined"
          :validation="slot.invalid.start || slot.invalid.end ? 'error' : 'none'"
          required
        >
          <div class="agenda-clock-range">
            <template v-for="{ bound, label } in clockFields" :key="bound">
              <span v-if="bound === 'end'" class="activity-muted" aria-hidden="true">–</span>
              <UiTimePicker
                :aria-label="label"
                :adjust-label="t('adminAudit.adjustTime', { label })"
                :hour-label="t('adminAudit.hour')"
                :minute-label="t('adminAudit.minute')"
                :cancel-label="t('interaction.cancel')"
                :confirm-label="t('adminAudit.done')"
                :disabled="disabled"
                :validation="slot.invalid[bound] ? 'error' : 'none'"
                :model-value="slot[bound]"
                @update:model-value="updateClock(item, bound, $event)"
              />
            </template>
          </div>
        </UiField>
        <div v-else class="activity-control-row">
          <UiField
            v-slot="{ controlAttrs }"
            :control-id="`act-agenda-time-${idx}`"
            :label="t('activity.editor.agendaTime')"
            required
          >
            <UiInput
              v-bind="controlAttrs"
              v-model="item.time"
              :disabled="disabled"
              maxlength="40"
            />
          </UiField>
          <UiButton
            type="button"
            size="sm"
            variant="secondary"
            :disabled="disabled"
            @click="useClockRange(item)"
          >
            {{ t("activity.editor.useClockPicker") }}
          </UiButton>
        </div>
      </template>
      <div class="activity-form-grid">
        <UiField
          v-slot="{ controlAttrs }"
          :control-id="`act-agenda-title-${idx}`"
          :label="t('activity.editor.agendaTitle')"
          required
        >
          <UiInput
            v-bind="controlAttrs"
            v-model="item.title"
            :disabled="disabled"
            maxlength="140"
          />
        </UiField>
        <UiField
          v-slot="{ controlAttrs }"
          :control-id="`act-agenda-speaker-${idx}`"
          :label="t('activity.editor.agendaSpeaker')"
        >
          <UiInput
            v-bind="controlAttrs"
            v-model="item.speaker"
            :disabled="disabled"
            maxlength="80"
          />
        </UiField>
      </div>
      <div v-if="speakerChoices.length" class="admin-actions speaker-choices">
        <span class="activity-muted">{{ t("activity.editor.quickPickSpeaker") }}</span>
        <UiButton
          v-for="name in speakerChoices"
          :key="name"
          type="button"
          size="sm"
          :variant="item.speaker.trim() === name ? 'primary' : 'ghost'"
          :disabled="disabled"
          @click="assignSpeaker(item, name)"
        >
          {{ name }}
        </UiButton>
      </div>
      <UiField
        v-slot="{ controlAttrs }"
        :control-id="`act-agenda-desc-${idx}`"
        :label="t('activity.editor.agendaDescription')"
      >
        <UiTextarea
          v-bind="controlAttrs"
          v-model="item.description"
          :disabled="disabled"
          :rows="2"
          maxlength="400"
        />
      </UiField>
    </div>
  </div>
</template>

<style scoped>
.agenda-clock-range {
  display: grid;
  grid-template-columns:
    minmax(0, var(--neoverse-space-32))
    auto
    minmax(0, var(--neoverse-space-32));
  align-items: center;
  gap: var(--neoverse-space-2);
}
.speaker-choices > button {
  white-space: normal;
  overflow-wrap: anywhere;
  min-block-size: var(--neoverse-button-height-sm);
  block-size: auto;
}
@container admin (width < 21rem) {
  .agenda-clock-range {
    grid-template-columns: minmax(0, 1fr);
  }
  .agenda-clock-range > .activity-muted {
    display: none;
  }
}
</style>
