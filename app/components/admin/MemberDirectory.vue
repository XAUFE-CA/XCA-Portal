<script setup lang="ts">
import {
  UiAvatar,
  UiBadge,
  UiButton,
  UiCard,
  UiEmptyState,
  UiField,
  UiPagination,
  UiSearchBox,
  UiSelect,
  UiStatusIndicator,
  UiTable,
} from "@neoverse-ui/vue";
import { computed, ref, shallowRef, watch } from "vue";
import MemberReadState from "~/components/admin/MemberReadState.vue";
import MemberStatus from "~/components/admin/MemberStatus.vue";
import MembershipStats from "~/components/admin/MembershipStats.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { useSiteLocale } from "~/composables/useSiteLocale";
import { useAdmin } from "~/features/admin/context";
import { adminIdentity } from "~/features/admin/identity";
import {
  accountStatuses,
  departments,
  directoryStatuses,
  memberPage,
  membersPath,
} from "~/features/admin/member-records";
import { useAdminQuery } from "~/features/admin/query";

const { t } = useSiteLocale();
const admin = useAdmin();
const identityLabel = computed(() => `${t("adminMembers.realName")} · ${t("adminMembers.login")}`);
const q = ref("");
const status = ref<string | number>("");
const department = ref<string | number>("");
const accountStatus = ref<string | number>("");
const limit = ref<string | number>(25);
const choices = computed(() => {
  const all = { value: "", label: t("adminMembers.all") };
  return {
    status: [
      all,
      ...directoryStatuses.map((value) => ({
        value,
        label: t(`adminMembers.status.${value}`),
      })),
    ],
    department: [
      all,
      ...departments.map((value) => ({ value, label: t(`adminMembers.department.${value}`) })),
    ],
    account: [
      all,
      ...accountStatuses.map((value) => ({ value, label: t(`adminMembers.account.${value}`) })),
    ],
  };
});
const pageSizes = [10, 25, 50].map((value) => ({ value, label: String(value) }));
const selection = shallowRef({ params: "limit=25", cursors: [] as string[] });
const queryValid = computed(() => /^[^\p{Cc}]{0,64}$/u.test(q.value.trim()));
function apply() {
  if (!queryValid.value) return;
  const params = new URLSearchParams({ limit: String(limit.value) });
  if (q.value.trim()) params.set("q", q.value.trim());
  if (status.value) params.set("status", String(status.value));
  if (department.value) params.set("department", String(department.value));
  if (accountStatus.value) params.set("account_status", String(accountStatus.value));
  selection.value = { params: params.toString(), cursors: [] };
}
function reset() {
  q.value = "";
  status.value = "";
  department.value = "";
  accountStatus.value = "";
  limit.value = 25;
  apply();
}
watch(admin.actor, reset, { flush: "sync" });
const { data, state, refresh } = useAdminQuery(() => {
  if (!admin.can("membership.read")) return;
  const { params, cursors } = selection.value;
  const cursor = cursors.at(-1);
  return `${membersPath}?${params}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
}, memberPage);
function page(next: boolean) {
  const { params, cursors } = selection.value;
  const cursor = data.value?.next_cursor;
  if (next && cursor && !cursors.includes(cursor))
    selection.value = { params, cursors: [...cursors, cursor] };
  if (!next && cursors.length) selection.value = { params, cursors: cursors.slice(0, -1) };
}
</script>

<template>
  <section class="admin-stack" data-testid="admin-members">
    <UiCard v-if="data || state === 'loading'" surface="auto" class="admin-panel admin-stack">
      <MembershipStats :statuses="data?.statuses" />
      <p>{{ t("adminMembers.statsHint") }}</p>
    </UiCard>
    <UiCard as="section" surface="auto" class="admin-panel admin-stack">
      <header class="member-intro">
        <h2 class="ui-section-title">
          <SiteIcon name="filter" aria-hidden="true" />{{ t("adminMembers.directory") }}
        </h2>
        <p>{{ t("adminMembers.directoryHint") }}</p>
      </header>
      <form class="admin-toolbar member-filters" @submit.prevent="apply">
        <UiField
          v-slot="{ controlAttrs }"
          control-id="member-search"
          :label="t('adminMembers.search')"
          :message="queryValid ? undefined : t('adminMembers.searchInvalid')"
          :validation="queryValid ? 'none' : 'error'"
        >
          <UiSearchBox
            v-bind="controlAttrs"
            v-model="q"
            autocomplete="off"
            :clear-label="t('adminMembers.clearSearch')"
            :validation="queryValid ? 'none' : 'error'"
          />
        </UiField>
        <UiField
          v-slot="{ controlAttrs }"
          control-id="member-status-filter"
          :label="t('adminMembers.membershipStatus')"
        >
          <UiSelect
            v-bind="controlAttrs"
            v-model="status"
            :aria-label="t('adminMembers.membershipStatus')"
            :options="choices.status"
          />
        </UiField>
        <UiField
          v-slot="{ controlAttrs }"
          control-id="member-department-filter"
          :label="t('adminMembers.departmentFilter')"
        >
          <UiSelect
            v-bind="controlAttrs"
            v-model="department"
            :aria-label="t('adminMembers.departmentFilter')"
            :options="choices.department"
          />
        </UiField>
        <UiField
          v-slot="{ controlAttrs }"
          control-id="member-account-filter"
          :label="t('adminMembers.accountStatus')"
        >
          <UiSelect
            v-bind="controlAttrs"
            v-model="accountStatus"
            :aria-label="t('adminMembers.accountStatus')"
            :options="choices.account"
          />
        </UiField>
        <UiField
          v-slot="{ controlAttrs }"
          control-id="member-limit"
          :label="t('adminMembers.pageSize')"
        >
          <UiSelect
            v-bind="controlAttrs"
            v-model="limit"
            :aria-label="t('adminMembers.pageSize')"
            :options="pageSizes"
          />
        </UiField>
        <div class="admin-actions" data-neoverse-locale-group>
          <UiButton type="submit" :disabled="!queryValid">{{
            t("adminMembers.applyFilters")
          }}</UiButton>
          <UiButton type="button" variant="secondary" @click="reset">{{
            t("adminMembers.resetFilters")
          }}</UiButton>
        </div>
      </form>
    </UiCard>
    <UiCard as="section" surface="auto" class="admin-panel admin-stack">
      <header v-if="data || state === 'loading'" class="admin-heading member-results">
        <h2 class="ui-section-title">
          <SiteIcon name="members" aria-hidden="true" />{{ t("adminMembers.results") }}
        </h2>
        <UiBadge v-if="data" variant="info" role="status">{{
          t("adminMembers.matches", { count: data.matched_accounts })
        }}</UiBadge>
      </header>
      <MemberReadState :state="state" variant="table" @refresh="refresh">
        <template v-if="data">
          <UiTable
            v-if="data.members.length"
            class="admin-table"
            stacked
            glass-nesting="inherit"
            :aria-label="t('adminMembers.results')"
          >
            <thead>
              <tr>
                <th scope="col">{{ identityLabel }}</th>
                <th scope="col">{{ t("adminMembers.accountStatus") }}</th>
                <th scope="col">{{ t("adminMembers.membershipStatus") }}</th>
                <th scope="col">{{ t("adminMembers.departments") }}</th>
              </tr>
            </thead>
            <!-- Let the panel own the blur. Per-row avatar and badge filters can drop entire tiles in Chromium.
                 仅由面板提供背景模糊，避免逐行叠加头像和徽章滤镜导致 Chromium 整块漏绘。 -->
            <tbody data-neoverse-material="solid">
              <tr v-for="member in data.members" :key="member.user_id">
                <td :data-label="identityLabel">
                  <div class="admin-identity">
                    <UiAvatar
                      :name="member.login_name"
                      shape="circle"
                      size="sm"
                      aria-hidden="true"
                    />
                    <NuxtLink
                      class="ui-hover-link"
                      :to="`/admin/members/${member.user_id}`"
                      no-prefetch
                      >{{
                        adminIdentity(member)
                      }}</NuxtLink
                    >
                  </div>
                </td>
                <td :data-label="t('adminMembers.accountStatus')">
                  <UiStatusIndicator
                    :status="member.account_status === 'active' ? 'success' : 'danger'"
                    >{{
                      t(`adminMembers.account.${member.account_status}`)
                    }}</UiStatusIndicator
                  >
                </td>
                <td :data-label="t('adminMembers.membershipStatus')">
                  <MemberStatus :status="member.membership_status" />
                </td>
                <td :data-label="t('adminMembers.departments')">
                  {{
                    member.department_slugs
                      .map((slug) => t(`adminMembers.department.${slug}`))
                      .join(t("adminMembers.separator")) || t("adminMembers.noDepartments")
                  }}
                </td>
              </tr>
            </tbody>
          </UiTable>
          <UiEmptyState
            v-else
            role="status"
            variant="compact"
            :title="t('adminMembers.noMatches')"
          />
        </template>
      </MemberReadState>
      <UiPagination
        class="admin-pagination"
        v-bind="{ ariaLabel: t('adminMembers.pagination') }"
        :page="selection.cursors.length + 1"
        :has-previous="!!selection.cursors.length"
        :has-next="!!data?.next_cursor"
        :previous-label="t('adminMembers.previous')"
        :next-label="t('adminMembers.next')"
        :format-page-label="(page) => t('adminMembers.page', { page })"
        @update:page="page($event > selection.cursors.length + 1)"
      />
    </UiCard>
  </section>
</template>

<style scoped>
.member-intro {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--neoverse-space-2) var(--neoverse-space-4);
}
.member-intro p {
  flex: 1 1 30rem;
  color: var(--neoverse-color-text-secondary);
}
.member-results {
  min-block-size: var(--neoverse-space-8);
}
</style>
