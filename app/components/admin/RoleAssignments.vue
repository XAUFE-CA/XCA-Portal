<script setup lang="ts">
import {
  UiBadge,
  UiButton,
  UiCard,
  UiCheckbox,
  UiEmptyState,
  UiField,
  UiInput,
  UiSelect,
  UiTable,
} from "@neoverse-ui/vue";
import { computed, ref, watch } from "vue";
import AccountReveal from "~/components/account/AccountReveal.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { useSiteLocale } from "~/composables/useSiteLocale";
import { useAdmin } from "~/features/admin/context";
import type { RoleSelection } from "~/features/admin/role-change";
import { useRolePage } from "~/features/admin/role-paging";
import { parseRoleAssignments } from "~/features/admin/role-records";
import { assignmentsPath } from "~/features/authorization/assignment-records";
import { isDelegableRole, roleBundles } from "~/features/authorization/role-presets";
import { isUUID } from "~/utils/uuid";
import RoleReadControls from "./RoleReadControls.vue";

const emit = defineEmits<{ select: [target: RoleSelection]; clear: [] }>();
const { locale, t } = useSiteLocale();
const admin = useAdmin();
const accountDraft = ref("");
const account = ref("");
const accountValid = computed(
  () => !accountDraft.value.trim() || isUUID(accountDraft.value.trim().toLowerCase()),
);
const roleFilter = ref("");
const unrevoked = ref(false);
const effective = ref("");
const roleOptions = computed(() => [
  { value: "", label: t("adminRoles.allRoles") },
  ...roleBundles.full_admin.map((value) => ({ value, label: t(`accountPermissions.${value}`) })),
]);
const effectiveOptions = computed(() => [
  { value: "", label: t("adminRoles.allStates") },
  { value: "yes", label: t("adminRoles.effective") },
  { value: "no", label: t("adminRoles.ineffective") },
]);
const base = () => {
  if (!admin.can("rbac.assignment.read")) return;
  const params = new URLSearchParams({ active_only: String(unrevoked.value), limit: "25" });
  if (account.value) params.set("user_id", account.value);
  if (roleFilter.value) params.set("role", roleFilter.value);
  return `${assignmentsPath}?${params}`;
};
const { data, state, page, go, refresh } = useRolePage(base, parseRoleAssignments);
const rows = computed(() =>
  effective.value
    ? data.value?.assignments.filter((row) => row.effective === (effective.value === "yes"))
    : data.value?.assignments,
);
const dates = computed(
  () => new Intl.DateTimeFormat(locale.value, { dateStyle: "medium", timeStyle: "medium" }),
);
watch([data, effective], () => emit("clear"), { flush: "sync" });
function filterAccount() {
  if (accountValid.value) account.value = accountDraft.value.trim().toLowerCase();
}
</script>

<template>
  <UiCard class="admin-panel" surface="auto">
    <section aria-labelledby="role-assignments" class="admin-stack">
      <h2 id="role-assignments" class="ui-section-title">
        <SiteIcon name="roles" aria-hidden="true" />{{ t("adminRoles.assignments") }}
      </h2>
      <form class="admin-toolbar role-account" @submit.prevent="filterAccount">
        <UiField
          control-id="role-account-id"
          :label="t('adminRoles.filterAccount')"
          :message="accountValid ? undefined : t('adminRoles.invalidId')"
        >
          <template #default="{ controlAttrs }"
            ><UiInput
              v-bind="controlAttrs"
              id="role-account-id"
              :model-value="accountDraft"
              autocomplete="off"
              @update:model-value="accountDraft = String($event)"
            /></template
          >
        </UiField>
        <UiButton variant="secondary" type="submit" :disabled="!accountValid">{{
          t("adminRoles.applyAccount")
        }}</UiButton>
      </form>
      <div class="admin-toolbar">
        <UiField control-id="role-filter" :label="t('adminRoles.role')"
          ><UiSelect
            id="role-filter"
            :aria-label="t('adminRoles.role')"
            :model-value="roleFilter"
            :options="roleOptions"
            @update:model-value="roleFilter = String($event)"
          /></UiField
        >
        <UiField control-id="role-effective" :label="t('adminRoles.filterEffective')"
          ><UiSelect
            id="role-effective"
            :aria-label="t('adminRoles.filterEffective')"
            :model-value="effective"
            :options="effectiveOptions"
            @update:model-value="effective = String($event)"
          /></UiField
        >
        <UiCheckbox v-model="unrevoked">{{ t("adminRoles.onlyUnrevoked") }}</UiCheckbox>
      </div>
      <AccountReveal
        v-if="state !== 'idle'"
        :loading="state === 'loading'"
        :label="t('adminRoles.loading')"
        variant="table"
        :columns="5"
        action
      >
        <UiTable
          v-if="rows?.length"
          class="admin-table assignments"
          stacked
          glass-nesting="inherit"
          aria-labelledby="role-assignments"
        >
          <thead>
            <tr>
              <th scope="col">{{ t("adminRoles.record") }}</th>
              <th scope="col">{{ t("adminRoles.state") }}</th>
              <th scope="col">{{ t("adminRoles.granted") }}</th>
              <th scope="col">{{ t("adminRoles.revoked") }}</th>
              <th scope="col">{{ t("adminRoles.action") }}</th>
            </tr>
          </thead>
          <tbody data-neoverse-material="solid">
            <tr v-for="row in rows" :key="row.id">
              <td :data-label="t('adminRoles.record')">
                <strong>{{ t(`accountPermissions.${row.role}`) }}</strong>
                <dl class="assignment-ids">
                  <dt>{{ t("adminRoles.accountId") }}</dt>
                  <dd class="admin-id">{{ row.user_id }}</dd>
                  <dt>{{ t("adminRoles.assignmentId") }}</dt>
                  <dd class="admin-id">{{ row.id }}</dd>
                </dl>
              </td>
              <td :data-label="t('adminRoles.state')">
                <UiBadge :variant="row.effective ? 'success' : 'neutral'">{{
                  t(row.effective ? "adminRoles.effective" : "adminRoles.ineffective")
                }}</UiBadge>
                <p>{{ t(row.revoked_at ? "adminRoles.revoked" : "adminRoles.unrevoked") }}</p>
              </td>
              <td :data-label="t('adminRoles.granted')">
                <time :datetime="row.granted_at">{{
                  dates.format(Date.parse(row.granted_at))
                }}</time>
                {{
                  t("adminRoles.operator", {
                    actor: row.granted_by ?? row.grant_operator ?? t("adminRoles.notRecorded"),
                  })
                }} · {{ t(`adminRoles.source.${row.grant_source}`) }}
                <p>{{ t("adminRoles.recordReason", { reason: row.grant_reason }) }}</p>
              </td>
              <td :data-label="t('adminRoles.revoked')">
                <template v-if="row.revoked_at">
                  <time :datetime="row.revoked_at">{{
                    dates.format(Date.parse(row.revoked_at))
                  }}</time>
                  {{
                    t("adminRoles.operator", {
                      actor:
                        row.revoked_by ??
                        row.revoke_operator ??
                        t(
                          row.revoke_source === "membership_lifecycle"
                            ? "adminRoles.system"
                            : "adminRoles.notRecorded",
                        ),
                    })
                  }}
                  <template v-if="row.revoke_source">
                    · {{ t(`adminRoles.source.${row.revoke_source}`) }}</template
                  >
                  <p>
                    {{
                      t("adminRoles.recordReason", {
                        reason: row.revoke_reason ?? t("adminRoles.unknownReason"),
                      })
                    }}
                  </p>
                </template>
                <template v-else>{{ t("adminRoles.unrevoked") }}</template>
              </td>
              <td :data-label="t('adminRoles.action')">
                <UiButton
                  v-if="
                    admin.can('rbac.assignment.revoke') &&
                    isDelegableRole(row.role) &&
                    row.user_id !== admin.actor.value &&
                    row.effective &&
                    !row.revoked_at
                  "
                  size="sm"
                  variant="secondary"
                  @click="
                    emit('select', {
                      action: 'revoke',
                      userId: row.user_id,
                      role: row.role,
                      assignmentId: row.id,
                    })
                  "
                  >{{
                    t("adminRoles.revoke")
                  }}</UiButton
                >
                <span v-else>{{ t("adminRoles.readOnly") }}</span>
              </td>
            </tr>
          </tbody>
        </UiTable>
        <UiEmptyState
          v-else-if="data"
          role="status"
          variant="compact"
          :title="t('adminRoles.noAssignments')"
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
.role-account {
  --neoverse-button-height-md: var(--neoverse-form-control-min-height);
}
@container admin (width >= 32rem) {
  .role-account {
    grid-template-columns: minmax(0, 1fr) auto;
  }
}
@container admin (width >= 48rem) {
  .assignments th:first-child {
    width: 30%;
  }
  .assignments td {
    vertical-align: top;
  }
}
.assignment-ids {
  margin: 0;
  font-size: var(--neoverse-font-size-xs);
}
.assignment-ids dt,
.assignments td p {
  margin-block-start: var(--neoverse-space-2);
}
.assignment-ids dd {
  margin: 0;
}
.assignments time {
  display: block;
  color: var(--neoverse-color-text-primary);
  margin-block-end: var(--neoverse-space-2);
  font-weight: var(--neoverse-font-weight-medium);
}
</style>
