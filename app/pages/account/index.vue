<script setup lang="ts">
import { UiAction, UiButton, UiCard, UiGrid, UiNotice } from "@neoverse-ui/vue";
import { computed, ref, watch } from "vue";
import { NuxtLink } from "#components";
import AccountApplications from "~/components/account/AccountApplications.vue";
import AccountDraftGuard from "~/components/account/AccountDraftGuard.vue";
import AccountEmailForm from "~/components/account/AccountEmailForm.vue";
import AccountIdentity from "~/components/account/AccountIdentity.vue";
import AccountMembership from "~/components/account/AccountMembership.vue";
import AccountOverview from "~/components/account/AccountOverview.vue";
import AccountProfileForm from "~/components/account/AccountProfileForm.vue";
import AccountReveal from "~/components/account/AccountReveal.vue";
import AccountSectionSkeleton from "~/components/account/AccountSectionSkeleton.vue";
import AccountSubmissions from "~/components/account/AccountSubmissions.vue";
import AccountActivitiesSection from "~/components/activity/AccountActivitiesSection.vue";
import AuthPanel from "~/components/auth/AuthPanel.vue";
import { TERMINAL_LOGIN_LINK } from "~/config/site";
import { accountSection } from "~/features/account/sections";
import type { AccountController } from "~/features/account/use-account";
import type { PermissionController } from "~/features/authorization/controller";
import "~/components/account/account-center.css";

const props = defineProps<{
  account: AccountController;
  permissions: PermissionController;
  settings?: boolean;
}>();

const { t } = useSiteLocale();
const { $githubReturn } = useNuxtApp();
const { status, info, draft, notice, retry } = props.account;
const {
  data: capabilities,
  status: capabilityStatus,
  refresh: refreshCapabilities,
} = useFetch("/api/v1/auth/passkeys/capabilities", { server: false, retry: 0 });
const checkingCapabilities = computed(
  () => capabilityStatus.value === "idle" || capabilityStatus.value === "pending",
);
const route = useRoute();
const selected = computed(() => accountSection(route.query.section));
const securityBusy = ref(false);
const recovery = ref(false);

watch(selected, () => {
  notice.value = undefined;
});

watch(status, (state) => {
  if (state === "ready") recovery.value = false;
  if (state === "guest" && $githubReturn.value?.purpose === "bind") $githubReturn.value = undefined;
});
</script>

<template>
  <div class="account-content">
    <AccountReveal :loading="status === 'checking'" :label="t('accountCenter.checking')">
      <template #skeleton
        ><AccountSectionSkeleton :section="selected" :settings="settings" /></template
      >
      <template v-if="status === 'ready' && info && draft">
        <UiNotice v-if="securityBusy" variant="info" role="status">
          {{ t("accountCenter.securityBusy") }}
        </UiNotice>
        <UiGrid
          v-if="selected === 'overview'"
          responsive-to="container"
          :columns="{ base: 1, lg: 3 }"
          :gap="4"
        >
          <AccountIdentity :info="info" :settings="settings" />
          <AccountOverview
            v-if="!settings"
            :info="info"
            :management="capabilities?.management"
            :checking-capabilities="checkingCapabilities"
            :permissions="permissions"
          />
        </UiGrid>
        <AccountProfileForm
          v-else-if="selected === 'profile'"
          :account="account"
          :profile="draft"
          :latest="info.profile"
          @change="draft = $event"
        />
        <AccountMembership v-else-if="selected === 'organization'" :membership="info.membership" />
        <AccountActivitiesSection
          v-else-if="selected === 'activities'"
          :user-id="info.account.id"
        />
        <AccountSubmissions
          v-else-if="selected === 'submissions'"
          :key="info.account.id"
          :user-id="info.account.id"
        />
        <AccountApplications
          v-else-if="selected === 'applications'"
          :user-id="info.account.id"
          :writes-ready="account.writesReady"
          @busy="securityBusy = $event"
        />
        <AuthPanel
          v-else
          data-testid="account-security"
          :capabilities="capabilities ?? undefined"
          :checking-capabilities="checkingCapabilities"
          :signed-in-with="t(`accountCenter.${info.account.authentication_method}`)"
          @retry="refreshCapabilities()"
          @busy="securityBusy = $event"
          @recovery="recovery = $event"
        >
          <AccountEmailForm
            :account="account"
            :current-email="info.profile.email"
            :busy="securityBusy"
          />
        </AuthPanel>
      </template>
      <UiCard v-else class="account-state" surface="auto">
        <template v-if="status === 'guest'">
          <UiNotice variant="info" role="status">
            {{ t(recovery ? "accountCenter.terminalRecovery" : "accountCenter.terminalSignin") }}
          </UiNotice>
          <UiAction :as="NuxtLink" :to="TERMINAL_LOGIN_LINK" data-testid="account-terminal-login">{{
            t("account.signin")
          }}</UiAction>
        </template>
        <template v-else-if="status === 'unavailable'">
          <UiNotice variant="warning" role="status">{{ t("accountCenter.unavailable") }}</UiNotice>
          <UiButton variant="secondary" data-testid="account-retry" @click="retry">{{
            t("accountCenter.retry")
          }}</UiButton>
        </template>
      </UiCard>
    </AccountReveal>
    <AccountDraftGuard :account="account" :busy="securityBusy" />
  </div>
</template>
