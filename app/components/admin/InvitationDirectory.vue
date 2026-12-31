<script setup lang="ts">
import {
  UiAvatar,
  UiBadge,
  UiButton,
  UiCard,
  UiEmptyState,
  UiPagination,
  UiTable,
} from "@neoverse-ui/vue";
import InvitationFilters from "~/components/admin/InvitationFilters.vue";
import InvitationReadState from "~/components/admin/InvitationReadState.vue";
import InvitationStatus from "~/components/admin/InvitationStatus.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { useAuditDisplay } from "~/features/admin/audit-display";
import { useAdmin } from "~/features/admin/context";
import type { InvitationSelection } from "~/features/admin/invitation-filters";
import { describePreset } from "~/features/admin/invitation-preset";
import { invitationPage, invitationsPath } from "~/features/admin/invitation-records";
import { useAdminQuery } from "~/features/admin/query";

const selection = defineModel<InvitationSelection>("selection", { required: true });
const admin = useAdmin();
const { t, time, unknown } = useAuditDisplay();
const { data, state, refresh } = useAdminQuery(() => {
  if (!admin.can("invitation.read")) return;
  const { params, cursors } = selection.value;
  const cursor = cursors.at(-1);
  return `${invitationsPath}?${params}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
}, invitationPage);
function apply(next: InvitationSelection) {
  if (next.params === selection.value.params && !selection.value.cursors.length) void refresh();
  selection.value = next;
}
function page(next: boolean) {
  const { cursors } = selection.value;
  const cursor = data.value?.next_cursor;
  if (next && cursor && !cursors.includes(cursor))
    selection.value = { ...selection.value, cursors: [...cursors, cursor] };
  if (!next && cursors.length)
    selection.value = { ...selection.value, cursors: cursors.slice(0, -1) };
}
</script>

<template>
  <UiCard as="section" surface="auto" class="admin-panel admin-stack">
    <InvitationFilters :applied="selection.filters" @apply="apply" />
    <header class="admin-heading">
      <div class="admin-actions">
        <h2 class="ui-section-title">
          <SiteIcon name="invitations" aria-hidden="true" />
          {{ t("adminInvitations.results") }}
        </h2>
        <UiBadge v-if="data" variant="info" size="sm">{{
          t("adminInvitations.pageCount", { count: data.invitations.length })
        }}</UiBadge>
      </div>
      <UiButton
        v-if="data || state === 'loading'"
        type="button"
        variant="ghost"
        :disabled="state === 'loading'"
        data-testid="invitation-refresh"
        @click="refresh()"
      >
        <template #leading><SiteIcon name="reload" aria-hidden="true" /></template>
        {{ t("adminInvitations.refresh") }}
      </UiButton>
    </header>
    <InvitationReadState :state="state" variant="table" @refresh="refresh">
      <template v-if="data">
        <UiTable
          v-if="data.invitations.length"
          class="admin-table"
          stacked
          glass-nesting="inherit"
          :aria-label="t('adminInvitations.results')"
        >
          <thead>
            <tr>
              <th scope="col">{{ t("adminInvitations.recipient") }}</th>
              <th scope="col">{{ t("adminInvitations.status") }}</th>
              <th scope="col">{{ t("adminInvitations.creator") }}</th>
              <th scope="col">{{ t("adminInvitations.createdAt") }}</th>
              <th scope="col">{{ t("adminInvitations.expiresAt") }}</th>
            </tr>
          </thead>
          <tbody data-neoverse-material="solid">
            <tr v-for="row in data.invitations" :key="row.id" data-testid="invitation-row">
              <td :data-label="t('adminInvitations.recipient')">
                <div class="admin-identity">
                  <UiAvatar :name="row.login_name" size="sm" shape="circle" aria-hidden="true" />
                  <div>
                    <NuxtLink
                      class="invitation-login ui-hover-link"
                      :to="{ path: '/admin/invitations', query: { id: row.id } }"
                      no-prefetch
                      data-testid="invitation-detail"
                      >{{
                        row.login_name
                      }}</NuxtLink
                    >
                    <div class="invitation-secondary">{{ row.masked_email }}</div>
                  </div>
                </div>
                <div class="invitation-preset">{{ describePreset(t, row) }}</div>
              </td>
              <td :data-label="t('adminInvitations.status')">
                <InvitationStatus :status="row.status" />
              </td>
              <td :data-label="t('adminInvitations.creator')" class="invitation-secondary">
                {{ row.creator_login_name ?? row.operator ?? unknown() }}
                <UiBadge v-if="row.creator_id === admin.actor.value" variant="neutral" size="sm">{{
                  t("adminInvitations.me")
                }}</UiBadge>
              </td>
              <td :data-label="t('adminInvitations.createdAt')">{{ time(row.created_at) }}</td>
              <td :data-label="t('adminInvitations.expiresAt')">{{ time(row.expires_at) }}</td>
            </tr>
          </tbody>
        </UiTable>
        <UiEmptyState v-else role="status" :title="t('adminInvitations.empty')">
          <template #icon><SiteIcon name="invitations" aria-hidden="true" /></template>
        </UiEmptyState>
      </template>
    </InvitationReadState>
    <UiPagination
      v-if="selection.cursors.length || data?.next_cursor"
      class="admin-pagination"
      v-bind="{ ariaLabel: t('adminInvitations.pagination') }"
      :page="selection.cursors.length + 1"
      :has-previous="!!selection.cursors.length"
      :has-next="!!data?.next_cursor"
      :previous-label="t('adminMembers.previous')"
      :next-label="t('adminMembers.next')"
      :format-page-label="(page) => t('adminMembers.page', { page })"
      @update:page="page($event > selection.cursors.length + 1)"
    />
  </UiCard>
</template>

<style scoped>
.invitation-login {
  font-weight: var(--neoverse-font-weight-semibold);
}
.invitation-secondary {
  font-size: var(--neoverse-font-size-sm);
  color: var(--neoverse-color-text-secondary);
}
.invitation-preset {
  margin-block-start: var(--neoverse-space-2);
  font-size: var(--neoverse-font-size-sm);
}
th:first-child {
  inline-size: 36%;
}
th:nth-child(3) {
  inline-size: 17%;
}
</style>
