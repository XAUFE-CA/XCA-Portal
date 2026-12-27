<script setup lang="ts">
import { UiBadge, UiButton, UiDialog } from "@neoverse-ui/vue";
import { computed, ref, watch } from "vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import type { PermissionController } from "~/features/authorization/controller";
import { isRoleBundle, roleBundles, rolePresets } from "~/features/authorization/role-presets";
import AccountReveal from "./AccountReveal.vue";
import ManagementRoleList from "./ManagementRoleList.vue";

const props = defineProps<{ controller: PermissionController }>();
const { t } = useSiteLocale();
const { state } = props.controller;
const details = ref(false);
const roles = computed(() =>
  state.value.status === "ready" ? state.value.value.roles : undefined,
);
watch(roles, (current) => {
  if (!current?.length) details.value = false;
});
// Summarize the effective set, not the preset originally used to grant access.
// 按当前生效的角色组合展示，不推断当初采用的授权方式。
const summary = computed(() => {
  const active = roles.value;
  if (!active?.length) return;
  if (active.length === 1) return active[0]?.role;
  return rolePresets.find(
    (key) =>
      isRoleBundle(key) &&
      roleBundles[key].length === active.length &&
      roleBundles[key].every((role) => active.some((entry) => entry.role === role)),
  );
});
</script>

<template>
  <div data-testid="account-permissions">
    <dt>{{ t("accountPermissions.heading") }}</dt>
    <dd>
      <AccountReveal
        role="status"
        :loading="state.status === 'loading'"
        :label="t('accountPermissions.loading')"
        :data-state="state.status"
        variant="line"
      >
        <template v-if="roles">
          <UiButton
            v-if="roles.length"
            class="role-details"
            variant="ghost"
            size="sm"
            aria-haspopup="dialog"
            @click="details = true"
          >
            <span class="role-summary">
              <UiBadge v-if="summary" variant="info" size="sm">
                {{ t(`accountPermissions.${summary}`) }}
              </UiBadge>
              <span v-if="roles.length > 1">{{
                t("accountPermissions.included", { count: roles.length })
              }}</span>
              <span class="role-action">{{ t("accountPermissions.showDetails") }}</span>
            </span>
            <template #trailing><SiteIcon name="chevron" /></template>
          </UiButton>
          <template v-else>{{ t("accountPermissions.empty") }}</template>
        </template>
        <template v-else-if="state.status === 'denied' || state.status === 'unauthenticated'">{{
          t("accountPermissions.denied")
        }}</template>
        <template v-else-if="state.status === 'unavailable'">{{
          t("accountPermissions.unavailable")
        }}</template>
      </AccountReveal>
      <UiButton
        v-if="state.status === 'unavailable' || state.status === 'unauthenticated'"
        variant="ghost"
        @click="controller.refresh()"
      >
        {{ t("accountCenter.retry") }}
      </UiButton>
      <UiDialog
        v-if="roles?.length"
        v-model:open="details"
        :title="t('accountPermissions.heading')"
      >
        <ManagementRoleList :roles="roles" />
        <template #footer>
          <UiButton variant="secondary" @click="details = false">{{
            t("accountPermissions.close")
          }}</UiButton>
        </template>
      </UiDialog>
    </dd>
  </div>
</template>

<style scoped>
dd,
.role-summary {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--neoverse-space-2);
}
.role-details {
  max-inline-size: 100%;
  block-size: auto;
  padding-block: var(--neoverse-space-1);
}
.role-action {
  color: var(--neoverse-color-accent-primary);
}
@media (max-width: 38rem) {
  .role-details {
    min-block-size: var(--neoverse-space-11);
    padding-inline: 0;
  }
  .role-action {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
}
</style>
