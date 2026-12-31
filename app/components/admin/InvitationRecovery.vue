<script setup lang="ts">
import { UiButton, UiCard, UiEmptyState } from "@neoverse-ui/vue";
import { computed } from "vue";
import InvitationReadState from "~/components/admin/InvitationReadState.vue";
import InvitationStatus from "~/components/admin/InvitationStatus.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { useSiteLocale } from "~/composables/useSiteLocale";
import { useAdmin } from "~/features/admin/context";
import { describePreset } from "~/features/admin/invitation-preset";
import { invitationsPath, recoveredInvitation } from "~/features/admin/invitation-records";
import { useAdminQuery } from "~/features/admin/query";

const props = defineProps<{ requestIds: string[] }>();
const emit = defineEmits<{ dismiss: [] }>();
const admin = useAdmin();
const { t } = useSiteLocale();
const { data, state, refresh } = useAdminQuery(
  () =>
    admin.can("invitation.read")
      ? `${invitationsPath}?${props.requestIds.length === 1 ? "request_id" : "request_ids"}=${encodeURIComponent(props.requestIds.join(","))}`
      : undefined,
  (raw) => recoveredInvitation(raw, admin.actor.value, props.requestIds.length),
);
const active = computed(() => data.value?.invitations.some((row) => row.status === "active"));
</script>

<template>
  <UiCard
    as="section"
    surface="auto"
    class="admin-panel admin-stack"
    data-testid="invitation-recovery"
    aria-live="polite"
  >
    <h3 class="ui-section-title">
      <SiteIcon name="reload" aria-hidden="true" />
      {{ t("adminInvitations.recovery") }}
    </h3>
    <InvitationReadState :state="state" variant="line" @refresh="refresh">
      <template v-if="data?.invitations.length">
        <div
          v-for="row in data.invitations"
          :key="row.id"
          class="admin-inset invitation-match"
          data-neoverse-material="solid"
        >
          <div class="admin-heading">
            <NuxtLink
              class="ui-hover-link"
              :to="{ path: '/admin/invitations', query: { id: row.id } }"
              no-prefetch
              >{{ row.login_name }} · {{ row.masked_email }}</NuxtLink
            >
            <InvitationStatus :status="row.status" />
          </div>
          <p>{{ describePreset(t, row) }}</p>
        </div>
        <p>
          {{ t(active ? "adminInvitations.recovered" : "adminInvitations.inactive") }}
        </p>
      </template>
      <UiEmptyState v-else-if="data" variant="compact" :title="t('adminInvitations.notConfirmed')">
        <template #icon><SiteIcon name="invitations" aria-hidden="true" /></template>
      </UiEmptyState>
    </InvitationReadState>
    <div class="admin-actions" data-neoverse-locale-group>
      <UiButton v-if="data" type="button" variant="secondary" @click="refresh()">{{
        t("adminMembers.retryRead")
      }}</UiButton>
      <UiButton type="button" variant="ghost" @click="emit('dismiss')">{{
        t("adminInvitations.close")
      }}</UiButton>
    </div>
  </UiCard>
</template>

<style scoped>
.invitation-match {
  overflow-wrap: anywhere;
}
.invitation-match p {
  margin-block-start: var(--neoverse-space-2);
  color: var(--neoverse-color-text-secondary);
  font-size: var(--neoverse-font-size-sm);
}
</style>
