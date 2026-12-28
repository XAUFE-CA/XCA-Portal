<script setup lang="ts">
import { UiAction, UiButton, UiCard, UiNotice } from "@neoverse-ui/vue";
import { computed, watch } from "vue";
import { NuxtLink } from "#components";
import AccountReveal from "~/components/account/AccountReveal.vue";
import AdminSectionSkeleton from "~/components/admin/AdminSectionSkeleton.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { TERMINAL_LOGIN_LINK } from "~/config/site";
import type { AccountController } from "~/features/account/use-account";
import { provideAdmin } from "~/features/admin/context";
import { adminIdentity } from "~/features/admin/identity";
import { allowsModule, moduleAt } from "~/features/admin/modules";
import type { PermissionController } from "~/features/authorization/controller";
import "~/components/admin/admin.css";

definePageMeta({ path: "/admin" });

const props = defineProps<{ account: AccountController; permissions: PermissionController }>();
const { status, info, retry } = props.account;
const actor = computed(() => (status.value === "ready" ? (info.value?.account.id ?? "") : ""));
const actorName = computed(() =>
  actor.value && info.value ? adminIdentity(info.value.profile) : "",
);
const ctx = provideAdmin(actor, actorName, props.permissions);
const { live, notice } = ctx;
const { state } = props.permissions;
const { t } = useSiteLocale();
// The gate must use the destination before Nuxt publishes the rendered page route.
// 门禁决定是否渲染页面，不能等待页面渲染之后才发布的路由。
const { currentRoute } = useRouter();
const selected = computed(() => moduleAt(currentRoute.value.path));
const ready = computed(() => live.value && allowsModule(selected.value, ctx.can));
const busy = computed(() => status.value === "checking" || state.value.status === "loading");
const denied = computed(
  () => state.value.status === "denied" || (state.value.status === "ready" && !ready.value),
);
watch(
  () => currentRoute.value.path,
  () => {
    notice.value = undefined;
  },
);
</script>

<template>
  <div class="admin-stack">
    <AccountReveal :loading="busy" :label="t('admin.checking')">
      <template #skeleton><AdminSectionSkeleton :module="selected" /></template>
      <UiCard v-if="status === 'guest'" surface="auto" class="admin-panel admin-stack admin-gate">
        <p class="ui-section-title">
          <SiteIcon name="security" aria-hidden="true" />{{ t("admin.signin") }}
        </p>
        <UiAction :as="NuxtLink" :to="TERMINAL_LOGIN_LINK">{{ t("account.signin") }}</UiAction>
      </UiCard>
      <UiNotice v-else-if="denied" variant="warning" role="status">{{
        t("admin.denied")
      }}</UiNotice>
      <template v-else-if="ready">
        <UiNotice v-if="notice" role="status">{{ t(notice) }}</UiNotice>
        <div :key="actor" class="admin-stack"><NuxtPage /></div>
      </template>
      <UiCard v-else surface="auto" class="admin-panel admin-stack admin-gate">
        <p class="ui-section-title" role="status">
          <SiteIcon name="security" aria-hidden="true" />{{ t("admin.unavailable") }}
        </p>
        <UiButton variant="secondary" @click="actor ? ctx.refresh() : retry()">
          {{ t("accountCenter.retry") }}
        </UiButton>
      </UiCard>
    </AccountReveal>
  </div>
</template>
