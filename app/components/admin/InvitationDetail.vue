<script setup lang="ts">
import { UiAvatar, UiButton, UiCard, UiDetailList, UiNotice } from "@neoverse-ui/vue";
import { computed, nextTick, ref, useTemplateRef, watch } from "vue";
import InvitationEditor from "~/components/admin/InvitationEditor.vue";
import InvitationReadState from "~/components/admin/InvitationReadState.vue";
import InvitationStatus from "~/components/admin/InvitationStatus.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { useAuditDisplay } from "~/features/admin/audit-display";
import { useAdmin } from "~/features/admin/context";
import { type InvitationResult, invitationMessage } from "~/features/admin/invitation-change";
import { describePreset, isLegacyFull } from "~/features/admin/invitation-preset";
import { invitationDetail, invitationsPath } from "~/features/admin/invitation-records";
import { useAdminQuery } from "~/features/admin/query";
import type { MessageKey } from "~/i18n";

const props = defineProps<{ id: string }>();
const admin = useAdmin();
const { t, unknown, time } = useAuditDisplay();
const {
  data: row,
  state,
  refresh,
} = useAdminQuery(
  () => (admin.can("invitation.read") ? `${invitationsPath}/${props.id}` : undefined),
  (raw) => invitationDetail(raw, props.id),
);
const heading = useTemplateRef<HTMLHeadingElement>("heading");
const editing = ref(false);
const notice = ref<MessageKey>();
const canRevoke = computed(
  () =>
    row.value?.status === "active" &&
    admin.can("invitation.revoke") &&
    (!row.value.roles.length || admin.can("rbac.assignment.grant")),
);
watch(
  [() => props.id, admin.actor],
  () => {
    notice.value = undefined;
    editing.value = false;
  },
  { flush: "sync" },
);
watch(
  canRevoke,
  () => {
    editing.value = false;
  },
  { flush: "sync" },
);
function finish(result?: InvitationResult) {
  editing.value = false;
  void nextTick().then(() => heading.value?.focus());
  if (!result) return;
  notice.value = invitationMessage(result, "revoke");
  if (result === "denied" || result === "signIn") admin.changed();
  if (
    result === "saved" ||
    result === "conflict" ||
    result === "uncertain" ||
    result === "notFound"
  )
    void refresh();
}
</script>

<template>
  <InvitationEditor v-if="editing && row && canRevoke" :row="row" @finish="finish" />
  <UiCard
    v-else
    as="section"
    surface="auto"
    class="admin-panel admin-stack"
    data-testid="invitation-summary"
  >
    <h2 ref="heading" class="ui-section-title" tabindex="-1">
      <SiteIcon name="ticket" aria-hidden="true" />
      {{ t("adminInvitations.detail") }}
    </h2>
    <UiNotice v-if="notice" role="status">{{ t(notice) }}</UiNotice>
    <InvitationReadState :state="state" variant="details" @refresh="refresh">
      <template v-if="row">
        <UiDetailList variant="grid" inset>
          <div>
            <dt>{{ t("adminInvitations.login") }}</dt>
            <dd class="admin-identity">
              <UiAvatar :name="row.login_name" shape="circle" size="sm" aria-hidden="true" />
              <NuxtLink
                v-if="row.user_id && admin.can('membership.read')"
                class="ui-hover-link"
                :to="`/admin/members/${row.user_id}`"
                no-prefetch
                >{{
                  row.login_name
                }}</NuxtLink
              >
              <strong v-else>{{ row.login_name }}</strong>
            </dd>
          </div>
          <div>
            <dt>{{ t("adminInvitations.email") }}</dt>
            <dd>{{ row.masked_email }}</dd>
          </div>
          <div>
            <dt>{{ t("adminInvitations.status") }}</dt>
            <dd data-testid="invitation-current-status">
              <InvitationStatus :status="row.status" />
            </dd>
          </div>
          <div class="invitation-wide">
            <dt>{{ t("adminInvitations.preset") }}</dt>
            <dd data-testid="invitation-detail-preset">{{ describePreset(t, row) }}</dd>
          </div>
        </UiDetailList>
        <UiDetailList variant="grid" inset>
          <div>
            <dt>{{ t("adminInvitations.createdAt") }}</dt>
            <dd>{{ time(row.created_at) }}</dd>
          </div>
          <div>
            <dt>{{ t("adminInvitations.expiresAt") }}</dt>
            <dd>{{ time(row.expires_at) }}</dd>
          </div>
          <div v-if="row.used_at">
            <dt>{{ t("adminInvitations.usedAt") }}</dt>
            <dd>{{ time(row.used_at) }}</dd>
          </div>
          <div v-if="row.revoked_at">
            <dt>{{ t("adminInvitations.revokedAt") }}</dt>
            <dd>{{ time(row.revoked_at) }}</dd>
          </div>
          <div>
            <dt>{{ t(row.operator ? "adminAudit.operator" : "adminInvitations.creator") }}</dt>
            <dd>{{ row.creator_login_name ?? row.operator ?? unknown() }}</dd>
          </div>
          <div>
            <dt>{{ t("adminInvitations.id") }}</dt>
            <dd class="invitation-id">{{ row.id }}</dd>
          </div>
          <div class="invitation-wide">
            <dt>{{ t("adminInvitations.reason") }}</dt>
            <dd>{{ row.reason ?? unknown() }}</dd>
          </div>
        </UiDetailList>
        <UiNotice v-if="row.status !== 'active'">
          {{ t(`adminInvitations.note.${row.status}`) }}
        </UiNotice>
        <UiNotice v-else-if="isLegacyFull(row.roles)" variant="warning" role="status">{{
          t("adminInvitations.reissue")
        }}</UiNotice>
        <div class="admin-actions" data-neoverse-locale-group>
          <UiButton
            v-if="canRevoke"
            type="button"
            variant="danger"
            data-testid="invitation-revoke"
            @click="editing = true"
            >{{
              t("adminInvitations.revoke")
            }}</UiButton
          >
          <UiButton type="button" variant="secondary" @click="refresh()">{{
            t("adminMembers.retryRead")
          }}</UiButton>
          <NuxtLink
            v-if="admin.can('audit.membership.read')"
            class="ui-hover-link"
            :to="{ path: '/admin/audit', query: { invitation_id: row.id } }"
            data-testid="invitation-history"
            no-prefetch
            >{{
              t("adminInvitations.history")
            }}</NuxtLink
          >
        </div>
      </template>
    </InvitationReadState>
  </UiCard>
</template>

<style scoped>
.invitation-wide {
  grid-column: 1 / -1;
}
.invitation-id {
  font-family: var(--neoverse-font-family-mono);
  font-size: var(--neoverse-font-size-sm);
}
</style>
