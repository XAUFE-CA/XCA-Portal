<script setup lang="ts">
import { UiField, UiGrid, UiSelect } from "@neoverse-ui/vue";
import { computed } from "vue";
import AccountClassPicker from "~/components/account/AccountClassPicker.vue";
import {
  colleges,
  majorsFor,
  type ProfileFields,
  type ProfileIssues,
} from "~/features/account/profile";

const props = defineProps<{
  profile: ProfileFields;
  issues: ProfileIssues;
  blocked: boolean;
}>();
const emit = defineEmits<{ change: [value: ProfileFields] }>();
const { t } = useSiteLocale();
const collegeOptions = colleges.map((value) => ({ value, label: value }));
const majorOptions = computed(() =>
  majorsFor(props.profile.college).map((value) => ({ value, label: value })),
);
const invalidMajor = computed(() => !!props.profile.college && props.issues.program);
function edit(field: "college" | "major" | "class_name", value: unknown) {
  if (typeof value !== "string" || props.profile[field] === value) return;
  const next = { ...props.profile, [field]: value };
  if (field === "college") next.major = "";
  emit("change", next);
}
</script>

<template>
  <UiGrid class="account-profile__pair" :columns="{ base: 1, md: 2 }" align="start" :gap="4">
    <UiField
      v-slot="{ controlAttrs }"
      control-id="profile-college"
      :disabled="blocked"
      required
      :label="t('accountCenter.college')"
    >
      <UiSelect
        v-bind="controlAttrs"
        data-testid="profile-college"
        :aria-label="t('accountCenter.college')"
        :options="collegeOptions"
        :model-value="profile.college || undefined"
        :placeholder="t('accountCenter.chooseCollege')"
        @update:model-value="edit('college', $event)"
      />
    </UiField>
    <UiField
      v-slot="{ controlAttrs }"
      control-id="profile-major"
      :label="t('accountCenter.major')"
      required
      :disabled="blocked || !profile.college"
      :validation="invalidMajor ? 'error' : 'none'"
      :message="invalidMajor ? t('accountCenter.invalidProgram') : undefined"
    >
      <UiSelect
        v-bind="controlAttrs"
        data-testid="profile-major"
        :aria-label="t('accountCenter.major')"
        :options="majorOptions"
        :model-value="profile.major || undefined"
        :placeholder="
          t(profile.college ? 'accountCenter.chooseMajor' : 'accountCenter.chooseCollegeFirst')
        "
        :validation="invalidMajor ? 'error' : 'none'"
        @update:model-value="edit('major', $event)"
      />
    </UiField>
    <AccountClassPicker
      :model-value="profile.class_name"
      :disabled="blocked"
      :invalid="!!profile.class_name && issues.className"
      @update:model-value="edit('class_name', $event)"
    />
  </UiGrid>
</template>
