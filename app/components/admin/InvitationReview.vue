<script setup lang="ts">
import { UiButton, UiNotice, UiTable } from "@neoverse-ui/vue";
import { computed, onMounted, useTemplateRef } from "vue";
import ReviewProof from "~/components/admin/ReviewProof.vue";
import { useSiteLocale } from "~/composables/useSiteLocale";
import { useAdmin } from "~/features/admin/context";
import { type InvitationIntent, invitationScope } from "~/features/admin/invitation-intent";
import { describePreset, grantsContent } from "~/features/admin/invitation-preset";
import type { StepUpMethod } from "~/features/authorization/step-up";

const props = defineProps<{
  intent: InvitationIntent;
  busy: boolean;
  confirm: (method: StepUpMethod, code?: string) => void;
}>();
const full = computed(() => invitationScope(props.intent) === "full");
const content = computed(() => {
  const { intent } = props;
  if (intent.kind === "revoke") return false;
  return intent.kind === "batch"
    ? intent.target.recipients.some(grantsContent)
    : grantsContent(intent.target);
});
const emit = defineEmits<{ cancel: []; edit: [] }>();
const { t } = useSiteLocale();
const { actorName } = useAdmin();
const heading = useTemplateRef<HTMLHeadingElement>("heading");
onMounted(() => heading.value?.focus());
</script>

<template>
  <h2 ref="heading" tabindex="-1">
    {{
      intent.kind === "batch"
        ? t("adminInvitations.confirmBatch", { count: intent.target.recipients.length })
        : t(
            intent.kind === "create"
              ? "adminInvitations.confirmCreate"
              : "adminInvitations.confirmRevoke",
          )
    }}
  </h2>
  <UiNotice v-if="full" variant="warning" role="status" data-testid="invitation-full-scope">
    {{ t(intent.kind === "revoke" ? "adminInvitations.fullRevoke" : "adminInvitations.fullScope") }}
  </UiNotice>
  <UiNotice v-else-if="content" variant="warning" role="status">{{
    t("adminInvitations.contentScope")
  }}</UiNotice>
  <UiTable
    v-if="intent.kind === 'batch'"
    class="admin-table invitation-preview"
    data-testid="invitation-preview"
    :aria-label="t('adminInvitations.list')"
  >
    <thead>
      <tr>
        <th scope="col">{{ t("adminInvitations.row") }}</th>
        <th scope="col">{{ t("adminInvitations.email") }}</th>
        <th scope="col">{{ t("adminInvitations.login") }}</th>
        <th scope="col">{{ t("adminInvitations.display") }}</th>
        <th scope="col">{{ t("adminInvitations.preset") }}</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="(recipient, index) in intent.target.recipients" :key="recipient.request_id">
        <td :data-label="t('adminInvitations.row')">{{ intent.lines[index] }}</td>
        <td :data-label="t('adminInvitations.email')">{{ recipient.email }}</td>
        <td :data-label="t('adminInvitations.login')">{{ recipient.login_name }}</td>
        <td :data-label="t('adminInvitations.display')">
          <bdi>{{ recipient.display_name }}</bdi>
        </td>
        <td :data-label="t('adminInvitations.preset')">{{ describePreset(t, recipient) }}</td>
      </tr>
    </tbody>
  </UiTable>
  <dl class="admin-facts">
    <div>
      <dt>{{ t("adminMembers.actor") }}</dt>
      <dd><bdi>{{ actorName }}</bdi></dd>
    </div>
    <template v-if="intent.kind === 'create'">
      <div>
        <dt>{{ t("adminInvitations.email") }}</dt>
        <dd>{{ intent.target.email }}</dd>
      </div>
      <div>
        <dt>{{ t("adminInvitations.login") }}</dt>
        <dd>{{ intent.target.login_name }}</dd>
      </div>
      <div>
        <dt>{{ t("adminInvitations.display") }}</dt>
        <dd>{{ intent.target.display_name }}</dd>
      </div>
      <div>
        <dt>{{ t("adminInvitations.preset") }}</dt>
        <dd data-testid="invitation-preview-preset">{{ describePreset(t, intent.target) }}</dd>
      </div>
    </template>
    <div v-if="intent.kind !== 'revoke'">
      <dt>{{ t("adminInvitations.ttl") }}</dt>
      <dd>{{ intent.duration }} {{ t(`adminInvitations.unit.${intent.unit}`) }}</dd>
    </div>
    <template v-else>
      <div>
        <dt>{{ t("adminInvitations.id") }}</dt>
        <dd>{{ intent.target.invitation_id }}</dd>
      </div>
      <div>
        <dt>{{ t("adminInvitations.recipient") }}</dt>
        <dd>{{ intent.login }} · {{ intent.masked }}</dd>
      </div>
      <div>
        <dt>{{ t("adminInvitations.preset") }}</dt>
        <dd data-testid="invitation-preview-preset">{{ describePreset(t, intent.preset) }}</dd>
      </div>
    </template>
    <div>
      <dt>
        {{
          t(intent.kind === "revoke" ? "adminInvitations.revokeReason" : "adminInvitations.reason")
        }}
      </dt>
      <dd>{{ intent.target.reason }}</dd>
    </div>
  </dl>
  <p v-if="intent.kind !== 'revoke'">{{ t("adminInvitations.hint") }}</p>
  <UiNotice variant="warning">{{
    t(intent.kind === "revoke" ? "adminInvitations.revokeRisk" : "adminInvitations.oneTime")
  }}</UiNotice>
  <ReviewProof kind="invitation" :high-risk="full" :busy="busy" :confirm="confirm">
    <UiButton
      v-if="!busy"
      type="button"
      variant="ghost"
      data-testid="invitation-edit"
      @click="emit('edit')"
      >{{
        t("adminInvitations.edit")
      }}</UiButton
    >
    <UiButton
      type="button"
      variant="ghost"
      data-testid="invitation-cancel"
      @click="emit('cancel')"
      >{{
        t("adminMembers.cancel")
      }}</UiButton
    >
  </ReviewProof>
</template>

<style scoped>
@media (width > 54rem) {
  :deep(.invitation-preview) {
    table-layout: fixed;
  }
  th:first-child {
    inline-size: 4rem;
  }
  th:nth-child(2) {
    inline-size: 28%;
  }
}
</style>
