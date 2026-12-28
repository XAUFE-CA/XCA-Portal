<script setup lang="ts">
import { UiCard } from "@neoverse-ui/vue";
import AccountReveal from "~/components/account/AccountReveal.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { useSiteLocale } from "~/composables/useSiteLocale";
import { useAdmin } from "~/features/admin/context";
import { useAdminQuery } from "~/features/admin/query";
import { parseRoleCatalog } from "~/features/admin/role-records";
import RoleCatalogBody from "./RoleCatalogBody.vue";
import RoleReadControls from "./RoleReadControls.vue";

const { t } = useSiteLocale();
const admin = useAdmin();
const { data, state, refresh } = useAdminQuery(
  () => (admin.can("rbac.catalog.read") ? "/api/v1/rbac/roles" : undefined),
  parseRoleCatalog,
);
</script>

<template>
  <UiCard
    as="section"
    aria-labelledby="roles-catalog"
    class="admin-panel admin-stack"
    surface="auto"
  >
    <header class="admin-heading">
      <h2 id="roles-catalog" class="ui-section-title">
        <SiteIcon name="roles" aria-hidden="true" />{{ t("adminRoles.catalog") }}
      </h2>
      <RoleReadControls :state="state" @refresh="refresh" />
    </header>
    <AccountReveal
      v-if="state !== 'idle'"
      :loading="state === 'loading'"
      :label="t('adminRoles.loading')"
    >
      <template #skeleton><RoleCatalogBody /></template>
      <RoleCatalogBody v-if="data" :roles="data.roles" />
      <p v-else role="status">
        {{ t(state === "denied" ? "accountPermissions.denied" : "adminRoles.readError") }}
      </p>
    </AccountReveal>
  </UiCard>
</template>
