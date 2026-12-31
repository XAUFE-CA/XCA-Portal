<script setup lang="ts">
import {
  UiAvatar,
  UiButton,
  UiCard,
  UiEmptyState,
  UiField,
  UiSearchBox,
  UiSelect,
  UiTable,
} from "@neoverse-ui/vue";
import { computed, ref, watch } from "vue";
import AccountReveal from "~/components/account/AccountReveal.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { useSiteLocale } from "~/composables/useSiteLocale";
import { useAdmin } from "~/features/admin/context";
import { adminIdentity } from "~/features/admin/identity";
import type { RoleSelection } from "~/features/admin/role-change";
import { useRolePage } from "~/features/admin/role-paging";
import { parseRoleCandidates } from "~/features/admin/role-records";
import {
  isDelegableRole,
  isRoleBundle,
  type RolePreset,
  rolePresets,
} from "~/features/authorization/role-presets";
import RoleReadControls from "./RoleReadControls.vue";

const emit = defineEmits<{ select: [target: RoleSelection]; clear: [] }>();
const { t } = useSiteLocale();
const admin = useAdmin();
const draft = ref("");
const search = ref("");
const preset = ref<RolePreset>("membership_admin");
const delegableOptions = computed(() =>
  rolePresets.map((value) => ({ value, label: t(`accountPermissions.${value}`) })),
);
function choosePreset(value: unknown) {
  if (isDelegableRole(value) || isRoleBundle(value)) preset.value = value;
}
const valid = computed(() => /^[^\p{Cc}]{0,64}$/u.test(draft.value.trim()));
const base = () => {
  if (!admin.can("rbac.assignment.grant")) return;
  const params = new URLSearchParams({ limit: "25" });
  params.set(isRoleBundle(preset.value) ? "bundle" : "role", preset.value);
  if (search.value) params.set("q", search.value);
  return `/api/v1/rbac/candidates?${params}`;
};
const { data, state, page, go, refresh } = useRolePage(base, parseRoleCandidates);
watch(data, () => emit("clear"), { flush: "sync" });
function applySearch() {
  if (!valid.value) return;
  search.value = draft.value.trim();
}
</script>

<template>
  <UiCard class="admin-panel" surface="auto">
    <section aria-labelledby="role-candidates" class="admin-stack">
      <h2 id="role-candidates" class="ui-section-title">
        <SiteIcon name="members" aria-hidden="true" />{{ t("adminRoles.candidates") }}
      </h2>
      <form class="admin-toolbar role-search" @submit.prevent="applySearch">
        <UiField control-id="role-candidate-target" :label="t('adminRoles.preset')">
          <template #default="{ controlAttrs }">
            <UiSelect
              v-bind="controlAttrs"
              id="role-candidate-target"
              :aria-label="t('adminRoles.preset')"
              :model-value="preset"
              :options="delegableOptions"
              @update:model-value="choosePreset"
            />
          </template>
        </UiField>
        <UiField
          control-id="role-search"
          :label="t('adminRoles.searchLabel')"
          :message="!valid ? t('adminRoles.searchLimit') : undefined"
        >
          <template #default="{ controlAttrs }">
            <UiSearchBox
              v-bind="controlAttrs"
              id="role-search"
              v-model="draft"
              :aria-label="t('adminRoles.searchLabel')"
              :clear-label="t('adminRoles.clearSearch')"
            />
          </template>
        </UiField>
        <UiButton type="submit" :disabled="!valid">{{ t("adminRoles.search") }}</UiButton>
      </form>
      <p class="admin-inset role-scope">
        <SiteIcon name="roles" aria-hidden="true" />
        {{ t(`accountPermissions.${preset}Description`) }}
      </p>
      <AccountReveal
        v-if="state !== 'idle'"
        :loading="state === 'loading'"
        :label="t('adminRoles.loading')"
        variant="table"
        :columns="3"
        action
      >
        <UiTable
          v-if="data?.candidates.length"
          class="admin-table"
          stacked
          glass-nesting="inherit"
          aria-labelledby="role-candidates"
        >
          <thead>
            <tr>
              <th scope="col">{{ t("adminRoles.account") }}</th>
              <th scope="col">{{ t("adminRoles.accountId") }}</th>
              <th scope="col">{{ t("adminRoles.action") }}</th>
            </tr>
          </thead>
          <tbody data-neoverse-material="solid">
            <tr v-for="row in data.candidates" :key="row.user_id">
              <td :data-label="t('adminRoles.account')">
                <div class="admin-identity">
                  <UiAvatar :name="row.login_name" shape="circle" size="sm" aria-hidden="true" />
                  <bdi>{{ adminIdentity(row) }}</bdi>
                </div>
              </td>
              <td class="admin-id" :data-label="t('adminRoles.accountId')">{{ row.user_id }}</td>
              <td :data-label="t('adminRoles.action')">
                <UiButton
                  v-if="row.user_id !== admin.actor.value"
                  size="sm"
                  variant="secondary"
                  @click="
                    emit('select', {
                      action: 'grant',
                      userId: row.user_id,
                      preset,
                      identity: adminIdentity(row),
                    })
                  "
                  >{{
                    t("adminRoles.grant")
                  }}</UiButton
                >
              </td>
            </tr>
          </tbody>
        </UiTable>
        <UiEmptyState
          v-else-if="data"
          role="status"
          variant="compact"
          :title="t('adminRoles.noCandidates')"
        />
        <p v-else role="status">
          {{ t(state === "denied" ? "accountPermissions.denied" : "adminRoles.readError") }}
        </p>
      </AccountReveal>
      <RoleReadControls
        :state="state"
        :page="page"
        :has-next="!!data?.next_cursor"
        @refresh="refresh"
        @go="go"
      />
    </section>
  </UiCard>
</template>

<style scoped>
.role-search {
  --neoverse-button-height-md: var(--neoverse-form-control-min-height);
}
.role-scope {
  display: flex;
  align-items: center;
  gap: var(--neoverse-space-3);
  color: var(--neoverse-color-text-secondary);
}
.role-scope svg {
  flex: none;
  inline-size: var(--neoverse-icon-size-lg);
  block-size: var(--neoverse-icon-size-lg);
  color: var(--neoverse-color-accent-primary);
}
</style>
