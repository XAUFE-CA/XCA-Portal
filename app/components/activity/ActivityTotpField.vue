<script setup lang="ts">
import { UiField, UiInput } from "@neoverse-ui/vue";

const code = defineModel<string>({ required: true });
defineProps<{ disabled: boolean }>();
const { t } = useSiteLocale();
</script>

<template>
  <UiField
    v-slot="{ controlAttrs }"
    control-id="activity-stepup-totp"
    :label="t('activity.totpCode')"
    required
  >
    <UiInput
      v-bind="controlAttrs"
      v-model="code"
      :disabled="disabled"
      autocomplete="one-time-code"
      inputmode="numeric"
      maxlength="6"
      pattern="[0-9]{6}"
    />
  </UiField>
</template>
