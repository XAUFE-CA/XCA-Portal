<script setup lang="ts">
import { UiAvatar, UiButton, UiDetailList, UiField, UiStack, UiTextarea } from "@neoverse-ui/vue";
import { computed } from "vue";
import AccountEditPanel from "~/components/account/AccountEditPanel.vue";
import AccountProfileDetails from "~/components/account/AccountProfileDetails.vue";
import AccountProfileNames from "~/components/account/AccountProfileNames.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import {
  avatarStyles,
  type ProfileFields,
  profileLimits,
  unicodeLength,
  validateProfile,
} from "~/features/account/profile";
import type { AccountController } from "~/features/account/use-account";
import { avatarTone } from "./avatar-tone";

const props = defineProps<{
  account: AccountController;
  profile: ProfileFields;
  latest: ProfileFields;
}>();
const emit = defineEmits<{ change: [value: ProfileFields] }>();
const { t } = useSiteLocale();
const {
  dirty,
  saving,
  writesReady,
  conflict,
  validationShown,
  notice,
  setupRequired,
  save,
  discard,
} = props.account;
const issues = computed(() => validateProfile(props.profile, setupRequired.value));
const blocked = computed(() => writesReady.value !== true || saving.value || conflict.value);
const canSave = computed(
  () =>
    dirty.value &&
    !blocked.value &&
    notice.value !== "loginUnavailable" &&
    !issues.value.login &&
    !issues.value.program &&
    !issues.value.className &&
    !issues.value.name,
);
const labels = {
  default: "accountCenter.avatarDefault",
  ocean: "accountCenter.avatarOcean",
  forest: "accountCenter.avatarForest",
  amber: "accountCenter.avatarAmber",
  slate: "accountCenter.avatarSlate",
} as const;
const avatarName = computed(() => props.profile.real_name.trim() || props.profile.login_name);
function editIdentity(value: ProfileFields) {
  if (notice.value === "loginUnavailable" && value.login_name !== props.profile.login_name)
    notice.value = undefined;
  emit("change", value);
}
function editBio(value: unknown) {
  if (typeof value === "string") emit("change", { ...props.profile, bio: value });
}
</script>

<template>
  <AccountEditPanel
    :account="account"
    :saved-label="t('accountCenter.saved')"
    data-testid="account-profile"
  >
    <template #latest>
      <h2 class="ui-section-title">
        <SiteIcon name="profile" aria-hidden="true" />
        {{ t("accountCenter.latestProfile") }}
      </h2>
      <UiDetailList variant="grid">
        <div>
          <dt>{{ t("accountCenter.realName") }}</dt>
          <dd>{{ latest.real_name || t("accountCenter.notSet") }}</dd>
        </div>
        <div>
          <dt>{{ t("accountCenter.accountName") }}</dt>
          <dd>{{ latest.login_name }}</dd>
        </div>
        <div v-if="!setupRequired">
          <dt>{{ t("accountCenter.bio") }}</dt>
          <dd>{{ latest.bio || t("accountCenter.emptyBio") }}</dd>
        </div>
        <div v-if="!setupRequired">
          <dt>{{ t("accountCenter.avatar") }}</dt>
          <dd>{{ t(labels[latest.avatar_style]) }}</dd>
        </div>
        <div>
          <dt>{{ t("accountCenter.college") }}</dt>
          <dd>{{ latest.college || t("accountCenter.notSet") }}</dd>
        </div>
        <div>
          <dt>{{ t("accountCenter.major") }}</dt>
          <dd>{{ latest.major || t("accountCenter.notSet") }}</dd>
        </div>
        <div>
          <dt>{{ t("accountCenter.className") }}</dt>
          <dd>{{ latest.class_name || t("accountCenter.notSet") }}</dd>
        </div>
      </UiDetailList>
    </template>
    <form class="account-profile__form" novalidate @submit.prevent="canSave && save()">
      <AccountProfileNames
        :profile="profile"
        :issues="issues"
        :blocked="blocked"
        :setup="setupRequired"
        :show-errors="validationShown || !!profile.real_name"
        :unavailable="notice === 'loginUnavailable'"
        @change="editIdentity"
      />
      <AccountProfileDetails
        :profile="profile"
        :issues="issues"
        :blocked="blocked"
        @change="emit('change', $event)"
      />
      <div v-if="!setupRequired" class="account-profile__personal">
        <UiField
          v-slot="{ controlAttrs }"
          class="account-profile__bio"
          control-id="profile-bio"
          :disabled="blocked"
          :label="t('accountCenter.bio')"
          :description="
            t('accountCenter.bioLength', {
              count: unicodeLength(profile.bio),
              max: profileLimits.bio,
            })
          "
          :message="
            issues.bio ? t('accountCenter.invalidBio', { max: profileLimits.bio }) : undefined
          "
          :validation="issues.bio ? 'error' : 'none'"
        >
          <UiTextarea
            v-bind="controlAttrs"
            data-testid="profile-bio"
            rows="4"
            :model-value="profile.bio"
            :validation="issues.bio ? 'error' : 'none'"
            @update:model-value="editBio"
          />
        </UiField>
        <fieldset
          class="account-profile__avatar"
          data-testid="profile-avatar-style"
          :disabled="blocked"
        >
          <legend>{{ t("accountCenter.avatar") }}</legend>
          <div class="account-profile__styles">
            <label v-for="style in avatarStyles" :key="style" class="account-profile__style">
              <input
                class="ui-choice__native"
                type="radio"
                name="profile-avatar-style"
                :value="style"
                :checked="profile.avatar_style === style"
                @change="emit('change', { ...profile, avatar_style: style })"
              >
              <span class="ui-profile-avatar" :data-tone="avatarTone[style]" aria-hidden="true">
                <UiAvatar :name="avatarName" shape="circle" />
                <SiteIcon v-if="profile.avatar_style === style" name="check" />
              </span>
              {{ t(labels[style]) }}
            </label>
          </div>
        </fieldset>
      </div>
      <UiStack
        class="account-profile__actions"
        data-neoverse-locale-group
        direction="row"
        align="center"
        wrap="wrap"
        :gap="2"
      >
        <UiButton type="submit" :disabled="!canSave" :loading="saving" data-testid="profile-save">
          <template v-if="!setupRequired" #leading>
            <SiteIcon name="check" aria-hidden="true" />
          </template>
          {{ t(setupRequired ? "accountCenter.finishSetup" : "accountCenter.save") }}
        </UiButton>
        <UiButton
          variant="ghost"
          type="button"
          :disabled="!dirty || saving || conflict"
          data-testid="profile-reset"
          @click="discard"
        >
          <template #leading><SiteIcon name="reload" aria-hidden="true" /></template>
          {{ t("accountCenter.reset") }}
        </UiButton>
      </UiStack>
    </form>
  </AccountEditPanel>
</template>
