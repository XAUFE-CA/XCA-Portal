<script setup lang="ts">
import { UiGrid, UiSkeleton } from "@neoverse-ui/vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import type { Role } from "~/features/authorization/client";

const icons = {
  access_admin: "roles",
  activity_admin: "activities",
  content_admin: "applications",
  membership_admin: "members",
} as const satisfies Record<Role, string>;

defineProps<{ roles?: readonly { role: Role }[]; loading?: boolean }>();
const { t } = useSiteLocale();
</script>

<template>
  <UiGrid as="ul" class="management-roles" min-column-width="13rem" :gap="4">
    <template v-for="(icon, role) in icons" :key="role">
      <li v-if="loading">
        <UiSkeleton
          variant="rect"
          width="var(--neoverse-icon-size-lg)"
          height="var(--neoverse-icon-size-lg)"
        />
        <div>
          <UiSkeleton width="60%" :lines="1" />
          <p><UiSkeleton :lines="2" /></p>
        </div>
      </li>
      <li v-else-if="roles?.some((entry) => entry.role === role)">
        <SiteIcon :name="icon" aria-hidden="true" />
        <div>
          <strong>{{ t(`accountPermissions.${role}`) }}</strong>
          <p>{{ t(`accountPermissions.${role}Description`) }}</p>
        </div>
      </li>
    </template>
  </UiGrid>
</template>

<style scoped>
.management-roles {
  margin: 0;
  padding: 0;
  list-style: none;
}

li {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: start;
  gap: var(--neoverse-space-3);
  min-inline-size: 0;
  overflow-wrap: anywhere;
}

svg {
  color: var(--neoverse-color-accent-primary);
  inline-size: var(--neoverse-icon-size-lg);
  block-size: var(--neoverse-icon-size-lg);
}

strong {
  font-weight: var(--neoverse-font-weight-semibold);
}

.management-roles p {
  margin: var(--neoverse-space-1) 0 0;
  text-wrap: balance;
  font-size: var(--neoverse-font-size-sm);
  line-height: var(--neoverse-line-height-relaxed);
  color: var(--neoverse-color-text-secondary);
}
</style>
