<script setup lang="ts">
import { UiSkeleton } from "@neoverse-ui/vue";
import ManagementRoleList from "~/components/account/ManagementRoleList.vue";
import { useSiteLocale } from "~/composables/useSiteLocale";
import type { RoleCatalog } from "~/features/admin/role-records";
import { roleBundles } from "~/features/authorization/role-presets";

defineProps<{ roles?: RoleCatalog["roles"] }>();
const { t } = useSiteLocale();
</script>

<template>
  <ManagementRoleList :roles="roles" :loading="!roles" />
  <section class="role-bundles" :aria-labelledby="roles ? 'role-groups' : undefined">
    <h3 v-if="roles" id="role-groups">{{ t("adminRoles.bundles") }}</h3>
    <h3 v-else><UiSkeleton width="10ch" :lines="1" /></h3>
    <dl>
      <div v-for="(group, bundle) in roleBundles" :key="bundle" class="admin-inset">
        <dt>
          <template v-if="roles">{{ t(`accountPermissions.${bundle}`) }}</template>
          <UiSkeleton v-else width="36%" :lines="1" />
        </dt>
        <dd>
          <template v-if="roles">{{
            group.map((role) => t(`accountPermissions.${role}`)).join(" + ")
          }}</template>
          <UiSkeleton v-else width="86%" :lines="1" />
        </dd>
      </div>
    </dl>
    <p v-if="roles">{{ t("adminRoles.bundleHint") }}</p>
    <p v-else><UiSkeleton width="68%" :lines="1" /></p>
  </section>
</template>

<style scoped>
.role-bundles {
  display: grid;
  gap: var(--neoverse-space-3);
  padding-block-start: var(--neoverse-space-4);
  border-block-start: var(--neoverse-border-width-thin) solid var(--neoverse-color-border-subtle);
}
.role-bundles dl {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 23rem), 1fr));
  gap: var(--neoverse-space-3);
  margin: 0;
}
.role-bundles dt {
  color: var(--neoverse-color-text-primary);
  font-weight: var(--neoverse-font-weight-semibold);
}
.role-bundles dd {
  margin: var(--neoverse-space-1) 0 0;
  overflow-wrap: anywhere;
}
.role-bundles dd,
.role-bundles p {
  text-wrap: balance;
  color: var(--neoverse-color-text-secondary);
  font-size: var(--neoverse-font-size-sm);
  line-height: var(--neoverse-line-height-relaxed);
}
</style>
