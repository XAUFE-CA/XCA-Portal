<script setup lang="ts">
import { UiField, UiGrid, UiInput } from "@neoverse-ui/vue";
import { type ProfileFields, type ProfileIssues, profileLimits } from "~/features/account/profile";

const props = defineProps<{
  profile: ProfileFields;
  blocked: boolean;
  issues: ProfileIssues;
  setup: boolean;
  showErrors: boolean;
  unavailable: boolean;
}>();
const emit = defineEmits<{ change: [value: ProfileFields] }>();
const { t } = useSiteLocale();
function edit(field: "real_name" | "login_name", value: unknown) {
  if (typeof value === "string") emit("change", { ...props.profile, [field]: value });
}
</script>

<template>
  <UiGrid class="account-profile__pair" :columns="{ base: 1, md: 2 }" align="start" :gap="4">
    <UiField
      v-slot="{ controlAttrs }"
      control-id="profile-real-name"
      :disabled="blocked"
      :label="t('accountCenter.realName')"
      :message="
        showErrors && issues.name
          ? t('accountCenter.invalidName', { max: profileLimits.name })
          : t('accountCenter.nameHint')
      "
      :validation="showErrors && issues.name ? 'error' : 'none'"
      :required="setup"
    >
      <UiInput
        v-bind="controlAttrs"
        data-testid="profile-real-name"
        autocomplete="name"
        :validation="showErrors && issues.name ? 'error' : 'none'"
        :model-value="profile.real_name"
        @update:model-value="edit('real_name', $event)"
      />
    </UiField>
    <UiField
      v-slot="{ controlAttrs }"
      control-id="profile-login-name"
      :disabled="blocked"
      :label="t('accountCenter.accountName')"
      :message="
        unavailable
          ? t('accountCenter.loginUnavailable')
          : issues.login
            ? t('accountCenter.invalidLogin')
            : t('accountCenter.usernameHint')
      "
      :validation="unavailable || issues.login ? 'error' : 'none'"
      required
    >
      <UiInput
        v-bind="controlAttrs"
        data-testid="profile-login-name"
        autocomplete="username"
        autocapitalize="none"
        :spellcheck="false"
        :validation="unavailable || issues.login ? 'error' : 'none'"
        :model-value="profile.login_name"
        @update:model-value="edit('login_name', $event)"
      />
    </UiField>
  </UiGrid>
</template>
