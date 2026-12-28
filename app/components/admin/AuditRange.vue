<script setup lang="ts">
import { parseTimeInput } from "@neoverse-ui/overlay-runtime";
import { UiDatePicker, UiField, UiTimePicker } from "@neoverse-ui/vue";
import { computed, useId, watch } from "vue";
import { useSiteLocale } from "~/composables/useSiteLocale";
import { timeFields } from "~/features/admin/audit";

const props = defineProps<{ labels?: { from: string; to: string }; required?: boolean }>();
const from = defineModel<string>("from", { required: true });
const to = defineModel<string>("to", { required: true });
const models = { from, to };
const emit = defineEmits<{ "update:invalid": [invalid: boolean] }>();
const { t, locale } = useSiteLocale();
const rangeId = useId();
const bounds = computed(() =>
  timeFields.map((field) => {
    const date = models[field].value.slice(0, 10);
    const time = models[field].value.slice(11);
    const invalid = !!date && !parseTimeInput(time);
    const label = props.labels?.[field] ?? t(`adminAudit.${field}`);
    return { field, label, date, time, invalid };
  }),
);
watch(
  () => bounds.value.some((bound) => bound.invalid),
  (invalid) => emit("update:invalid", invalid),
  { immediate: true },
);
</script>

<template>
  <div class="admin-toolbar audit-range">
    <UiField
      v-for="{ field, label, date, time, invalid } in bounds"
      :key="field"
      v-slot="{ controlAttrs }"
      :control-id="`${rangeId}-${field}`"
      :label="label"
      :required="required"
    >
      <div class="audit-bound">
        <UiDatePicker
          v-bind="controlAttrs"
          :model-value="date || null"
          :locale="locale"
          :placeholder="t('adminAudit.selectDate')"
          :year-label="t('adminAudit.year')"
          :month-label="t('adminAudit.month')"
          :previous-month-label="t('adminAudit.previousMonth')"
          :next-month-label="t('adminAudit.nextMonth')"
          :today-label="t('adminAudit.today')"
          :clear-label="t('adminAudit.clearDate')"
          @update:model-value="models[field].value = $event ? `${$event}T${time || '00:00'}` : ''"
        />
        <UiTimePicker
          :aria-label="label"
          :adjust-label="t('adminAudit.adjustTime', { label })"
          :hour-label="t('adminAudit.hour')"
          :minute-label="t('adminAudit.minute')"
          :cancel-label="t('interaction.cancel')"
          :confirm-label="t('adminAudit.done')"
          :disabled="!date"
          :validation="invalid ? 'error' : 'none'"
          :model-value="time"
          @update:model-value="models[field].value = `${date}T${$event}`"
        />
      </div>
    </UiField>
  </div>
</template>

<style scoped>
.audit-range {
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr));
  container: audit-range / inline-size;
  font-variant-numeric: tabular-nums;
}
.audit-bound {
  display: grid;
  grid-template-columns: minmax(0, 1fr) var(--neoverse-space-28);
  align-items: center;
  gap: var(--neoverse-space-2);
}
@container audit-range (width < 18rem) {
  .audit-bound {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
