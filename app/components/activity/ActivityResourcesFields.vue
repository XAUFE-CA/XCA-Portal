<script setup lang="ts">
import { UiButton, UiField, UiInput, UiSelect } from "@neoverse-ui/vue";
import { computed } from "vue";
import {
  ACTIVITY_RESOURCE_KINDS,
  type ActivityResourceLink,
  isActivityResourceKind,
  MAX_ACTIVITY_RESOURCES,
} from "~/features/activity/types";

const items = defineModel<ActivityResourceLink[]>({ required: true });
defineProps<{ disabled: boolean }>();
const emit = defineEmits<{ change: [] }>();
const { t } = useSiteLocale();

// Assign stable keys per object so reordering preserves input identity without mutating payloads.
// 按对象分配稳定键，调整顺序时保留输入状态且不污染提交载荷。
const keys = new WeakMap<ActivityResourceLink, number>();
let nextKey = 1;

const presetKinds = computed(() =>
  ACTIVITY_RESOURCE_KINDS.map((value) => ({
    value,
    label: t(`activity.resourceKind.${value}`),
  })),
);

function kindOptions(current: string) {
  const trimmed = current.trim();
  if (trimmed && !isActivityResourceKind(trimmed)) {
    return [...presetKinds.value, { value: trimmed, label: trimmed }];
  }
  return presetKinds.value;
}

function itemKey(item: ActivityResourceLink) {
  let id = keys.get(item);
  if (!id) {
    id = nextKey++;
    keys.set(item, id);
  }
  return id;
}

function add() {
  if (items.value.length >= MAX_ACTIVITY_RESOURCES) return;
  items.value = [...items.value, { title: "", url: "", kind: "link" }];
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
  <div class="activity-section" data-testid="editor-resources">
    <div class="activity-toolbar">
      <h4>{{ t("activity.resources") }}</h4>
      <UiButton
        type="button"
        size="sm"
        variant="secondary"
        :disabled="disabled || items.length >= MAX_ACTIVITY_RESOURCES"
        data-testid="editor-resource-add"
        @click="add"
      >
        {{ t("activity.editor.addResource") }}
      </UiButton>
    </div>
    <p v-if="!items.length" class="activity-muted">{{ t("activity.editor.emptyResources") }}</p>
    <div
      v-for="(item, idx) in items"
      :key="itemKey(item)"
      class="activity-editor-item"
      data-neoverse-material="solid"
      data-testid="editor-resource-item"
    >
      <div class="activity-toolbar">
        <strong>{{ t("activity.editor.resourceItem", { index: idx + 1 }) }}</strong>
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
          :control-id="`act-resource-title-${idx}`"
          :label="t('activity.editor.resourceTitle')"
          required
        >
          <UiInput
            v-bind="controlAttrs"
            v-model="item.title"
            :disabled="disabled"
            maxlength="120"
          />
        </UiField>
        <UiField
          v-slot="{ controlAttrs }"
          :control-id="`act-resource-kind-${idx}`"
          :label="t('activity.editor.resourceKind')"
        >
          <UiSelect
            v-bind="controlAttrs"
            v-model="item.kind"
            :disabled="disabled"
            :options="kindOptions(item.kind)"
            :aria-label="t('activity.editor.resourceKind')"
            @update:model-value="emit('change')"
          />
        </UiField>
      </div>
      <UiField
        v-slot="{ controlAttrs }"
        :control-id="`act-resource-url-${idx}`"
        :label="t('activity.editor.resourceUrl')"
        required
      >
        <UiInput
          v-bind="controlAttrs"
          v-model="item.url"
          :disabled="disabled"
          inputmode="url"
          placeholder="https://"
          maxlength="500"
        />
      </UiField>
    </div>
  </div>
</template>
