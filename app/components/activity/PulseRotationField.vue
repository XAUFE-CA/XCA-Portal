<script setup lang="ts">
import { UiField, UiNumberInput } from "@neoverse-ui/vue";
import { ref, useId } from "vue";

const seconds = defineModel<number | null>({ required: true });
defineProps<{ disabled?: boolean }>();
const { t } = useSiteLocale();
const controlId = useId();
const draft = ref(String(seconds.value ?? ""));

function wholeSeconds(raw: string) {
  return /^\d+$/.test(raw.trim());
}

// The number editor consumes Enter, but a valid interval still submits its form.
// 数字输入框会拦截回车，间隔有效时仍允许回车提交表单。
function submit(event: KeyboardEvent) {
  if (!event.isComposing && seconds.value !== null && event.target instanceof HTMLInputElement)
    event.target.form?.requestSubmit();
}
</script>

<template>
  <UiField
    v-slot="{ controlAttrs }"
    :control-id="controlId"
    :label="t('activity.rotation.label')"
    :disabled="disabled"
    :validation="seconds === null ? 'error' : 'none'"
    :message="seconds === null ? t('activity.rotation.invalid') : undefined"
    required
  >
    <UiNumberInput
      v-bind="controlAttrs"
      v-model="seconds"
      v-model:draft="draft"
      :min="8"
      :max="120"
      :validate-draft="wholeSeconds"
      :increment-label="t('activity.rotation.increase')"
      :decrement-label="t('activity.rotation.decrease')"
      inputmode="numeric"
      data-testid="pulse-rotation-seconds"
      @keydown.enter="submit"
    />
  </UiField>
</template>
