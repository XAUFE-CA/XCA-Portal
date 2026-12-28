<script setup lang="ts">
import {
  UiAvatar,
  UiBadge,
  UiButton,
  UiDetailList,
  UiField,
  UiRadioGroup,
  UiStack,
  UiTextarea,
} from "@neoverse-ui/vue";
import { computed } from "vue";
import AccountEditPanel from "~/components/account/AccountEditPanel.vue";
import AccountProfileDetails from "~/components/account/AccountProfileDetails.vue";
import AccountProfileNames from "~/components/account/AccountProfileNames.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import {
  avatarStyle,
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
const options = computed(() => avatarStyles.map((value) => ({ value, label: t(labels[value]) })));
function editIdentity(value: ProfileFields) {
  if (notice.value === "loginUnavailable" && value.login_name !== props.profile.login_name)
    notice.value = undefined;
  emit("change", value);
}
function editBio(value: unknown) {
  if (typeof value === "string") emit("change", { ...props.profile, bio: value });
}
function editStyle(value: unknown) {
  if (avatarStyle(value)) emit("change", { ...props.profile, avatar_style: value });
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
      <UiDetailList>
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
      <fieldset v-if="!setupRequired" class="account-profile__avatar">
        <legend class="account-panel__subtitle">{{ t("accountCenter.avatar") }}</legend>
        <UiStack direction="row" align="center" :gap="3">
          <span
            class="ui-profile-avatar"
            :data-tone="avatarTone[profile.avatar_style]"
            aria-hidden="true"
          >
            <UiAvatar
              :name="profile.real_name.trim() || profile.login_name"
              shape="circle"
              size="lg"
            />
          </span>
          <UiBadge size="sm">{{ t(labels[profile.avatar_style]) }}</UiBadge>
        </UiStack>
        <UiRadioGroup
          name="profile-avatar-style"
          data-testid="profile-avatar-style"
          :options="options"
          :aria-label="t('accountCenter.avatar')"
          :model-value="profile.avatar_style"
          :disabled="blocked"
          @update:model-value="editStyle"
        />
      </fieldset>
      <div v-if="!setupRequired" class="account-profile__fields">
        <UiField
          v-slot="{ controlAttrs }"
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
      </div>
      <UiStack
        class="account-profile__actions"
        :direction="{ base: 'column', sm: 'row' }"
        :align="{ base: 'stretch', sm: 'center' }"
        wrap="wrap"
        :gap="3"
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
