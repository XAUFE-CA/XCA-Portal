<script setup lang="ts">
import {
  UiAvatar,
  UiButton,
  UiCard,
  UiDetailList,
  UiEmptyState,
  UiNotice,
  UiStatusIndicator,
  UiTable,
} from "@neoverse-ui/vue";
import { computed } from "vue";
import MemberEditor from "~/components/admin/MemberEditor.vue";
import MemberReadState from "~/components/admin/MemberReadState.vue";
import MemberStatus from "~/components/admin/MemberStatus.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { useSiteLocale } from "~/composables/useSiteLocale";
import { useAdmin } from "~/features/admin/context";
import { adminIdentity } from "~/features/admin/identity";
import { memberDetail, membersPath } from "~/features/admin/member-records";
import { useAdminQuery } from "~/features/admin/query";
import { isUUID } from "~/utils/uuid";

const admin = useAdmin();
const { t, locale } = useSiteLocale();
const route = useRoute();
const id = computed(() =>
  typeof route.params.id === "string" ? route.params.id.toLowerCase() : "",
);
const {
  data: member,
  state,
  refresh,
} = useAdminQuery(
  () =>
    isUUID(id.value) && admin.can("membership.read") ? `${membersPath}/${id.value}` : undefined,
  (raw) => memberDetail(raw, id.value),
);
const dates = computed(
  () => new Intl.DateTimeFormat(locale.value, { dateStyle: "medium", timeStyle: "medium" }),
);
</script>

<template>
  <section class="admin-stack" data-testid="admin-member-detail">
    <header class="admin-heading">
      <NuxtLink class="admin-back ui-hover-link" to="/admin/members">
        <SiteIcon name="chevron" aria-hidden="true" />{{ t("adminMembers.back") }}
      </NuxtLink>
      <h2>{{ t("adminMembers.detail") }}</h2>
    </header>
    <UiNotice v-if="!isUUID(id)" variant="warning" role="status">{{
      t("adminMembers.notFound")
    }}</UiNotice>
    <MemberReadState v-else :state="state" variant="details" @refresh="refresh">
      <template v-if="member">
        <UiCard
          as="section"
          surface="auto"
          class="admin-panel admin-stack"
          data-testid="member-summary"
        >
          <header class="admin-heading">
            <div class="admin-identity">
              <UiAvatar :name="member.login_name" shape="circle" aria-hidden="true" />
              <h2>{{ adminIdentity(member) }}</h2>
            </div>
            <UiButton type="button" variant="secondary" @click="refresh">
              <template #leading><SiteIcon name="reload" aria-hidden="true" /></template>
              {{ t("adminMembers.retryRead") }}
            </UiButton>
          </header>
          <UiDetailList variant="grid" inset class="member-facts">
            <div>
              <dt>{{ t("adminMembers.id") }}</dt>
              <dd>{{ member.user_id }}</dd>
            </div>
            <div>
              <dt>{{ t("adminMembers.accountStatus") }}</dt>
              <dd>
                <UiStatusIndicator
                  :status="member.account_status === 'active' ? 'success' : 'danger'"
                  >{{
                    t(`adminMembers.account.${member.account_status}`)
                  }}</UiStatusIndicator
                >
              </dd>
            </div>
            <div>
              <dt>{{ t("adminMembers.membershipStatus") }}</dt>
              <dd data-testid="member-current-status">
                <MemberStatus :status="member.membership_status" />
              </dd>
            </div>
            <div>
              <dt>{{ t("adminMembers.joined") }}</dt>
              <dd>
                <time v-if="member.joined_at" :datetime="member.joined_at">{{
                  dates.format(new Date(member.joined_at))
                }}</time><template v-else>{{ t("adminMembers.noJoinDate") }}</template>
              </dd>
            </div>
            <div>
              <dt>{{ t("adminMembers.departments") }}</dt>
              <dd data-testid="member-current-departments">
                {{
                  member.department_slugs
                    .map((slug) => t(`adminMembers.department.${slug}`))
                    .join(t("adminMembers.separator")) || t("adminMembers.noDepartments")
                }}
              </dd>
            </div>
            <div>
              <dt>{{ t("adminMembers.version") }}</dt>
              <dd>{{ member.version }}</dd>
            </div>
          </UiDetailList>
          <p>{{ t("adminMembers.detailHint") }}</p>
        </UiCard>
        <MemberEditor
          :key="`${admin.actor.value}:${member.user_id}:${member.version}`"
          :member="member"
          @refresh="refresh"
        />
        <UiCard as="section" surface="auto" class="admin-panel admin-stack">
          <h2 class="ui-section-title">
            <SiteIcon name="clock" aria-hidden="true" />{{ t("adminMembers.history") }}
          </h2>
          <p>{{ t("adminMembers.historyLimit") }}</p>
          <h3>{{ t("adminMembers.statusHistory") }}</h3>
          <UiTable
            v-if="member.status_history.length"
            class="admin-table"
            stacked
            glass-nesting="inherit"
            :aria-label="t('adminMembers.statusHistory')"
          >
            <thead>
              <tr>
                <th scope="col">{{ t("adminMembers.changedAt") }}</th>
                <th scope="col">{{ t("adminMembers.before") }}</th>
                <th scope="col">{{ t("adminMembers.after") }}</th>
              </tr>
            </thead>
            <tbody data-neoverse-material="solid">
              <tr v-for="(row, index) in member.status_history" :key="index">
                <td :data-label="t('adminMembers.changedAt')">
                  <time :datetime="row.changed_at">{{
                    dates.format(new Date(row.changed_at))
                  }}</time>
                </td>
                <td :data-label="t('adminMembers.before')">
                  <MemberStatus :status="row.previous_status ?? 'none'" />
                </td>
                <td :data-label="t('adminMembers.after')">
                  <MemberStatus :status="row.status" />
                </td>
              </tr>
            </tbody>
          </UiTable>
          <UiEmptyState v-else variant="compact" :title="t('adminMembers.noHistory')" />
          <h3>{{ t("adminMembers.departmentHistory") }}</h3>
          <UiTable
            v-if="member.department_history.length"
            class="admin-table"
            stacked
            glass-nesting="inherit"
            :aria-label="t('adminMembers.departmentHistory')"
          >
            <thead>
              <tr>
                <th scope="col">{{ t("adminMembers.departmentFilter") }}</th>
                <th scope="col">{{ t("adminMembers.assignedAt") }}</th>
                <th scope="col">{{ t("adminMembers.endedAt") }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, index) in member.department_history" :key="index">
                <td :data-label="t('adminMembers.departmentFilter')">
                  {{ t(`adminMembers.department.${row.department_slug}`) }}
                </td>
                <td :data-label="t('adminMembers.assignedAt')">
                  <time :datetime="row.assigned_at">{{
                    dates.format(new Date(row.assigned_at))
                  }}</time>
                </td>
                <td :data-label="t('adminMembers.endedAt')">
                  <time v-if="row.ended_at" :datetime="row.ended_at">{{
                    dates.format(new Date(row.ended_at))
                  }}</time><template v-else>{{ t("adminMembers.ongoing") }}</template>
                </td>
              </tr>
            </tbody>
          </UiTable>
          <UiEmptyState v-else variant="compact" :title="t('adminMembers.noHistory')" />
        </UiCard>
      </template>
    </MemberReadState>
  </section>
</template>
