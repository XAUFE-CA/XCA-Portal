<script setup lang="ts">
import { UiField, UiInput } from "@neoverse-ui/vue";
import { onBeforeUnmount, onMounted, useId } from "vue";
import { useSiteLocale } from "~/composables/useSiteLocale";

const { t } = useSiteLocale();
const id = useId();
const props = defineProps<{ busy: boolean; focus?: boolean }>();
const code = defineModel<string>({ required: true });
function clear() {
  code.value = "";
}
onMounted(() => {
  if (props.focus) document.getElementById(id)?.focus();
  window.addEventListener("pagehide", clear);
});
onBeforeUnmount(() => window.removeEventListener("pagehide", clear));
</script>

<template>
  <UiField v-slot="{ controlAttrs }" :control-id="id" :label="t('adminMembers.totpCode')" required>
    <UiInput
      v-bind="controlAttrs"
      v-model="code"
      autocomplete="one-time-code"
      inputmode="numeric"
      maxlength="6"
      pattern="[0-9]{6}"
      :disabled="busy"
    />
  </UiField>
</template>
