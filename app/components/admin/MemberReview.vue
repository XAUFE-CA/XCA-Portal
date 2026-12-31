<script setup lang="ts">
import { UiButton, UiDetailList, UiNotice } from "@neoverse-ui/vue";
import { onMounted, useTemplateRef } from "vue";
import MemberStatus from "~/components/admin/MemberStatus.vue";
import ReviewProof from "~/components/admin/ReviewProof.vue";
import { useSiteLocale } from "~/composables/useSiteLocale";
import { useAdmin } from "~/features/admin/context";
import type { MemberIntent } from "~/features/admin/member-intent";
import type { Department } from "~/features/admin/member-records";
import type { StepUpMethod } from "~/features/authorization/step-up";

defineProps<{
  intent: MemberIntent;
  busy: boolean;
  confirm: (method?: StepUpMethod, code?: string) => Promise<"recentOtpRequired" | undefined>;
}>();
const emit = defineEmits<{ cancel: [] }>();
const { t } = useSiteLocale();
const { actorName } = useAdmin();
const heading = useTemplateRef<HTMLHeadingElement>("heading");
onMounted(() => heading.value?.focus());
function names(values: readonly Department[]) {
  return (
    values.map((slug) => t(`adminMembers.department.${slug}`)).join(t("adminMembers.separator")) ||
    t("adminMembers.noDepartments")
  );
}
</script>

<template>
  <section class="admin-stack" aria-labelledby="member-review" data-testid="member-review">
    <h3 id="member-review" ref="heading" tabindex="-1">{{ t("adminMembers.reviewHeading") }}</h3>
    <UiDetailList variant="grid" inset class="member-change">
      <div>
        <dt>{{ t("adminMembers.target") }}</dt>
        <dd>{{ intent.name }}</dd>
        <dd>{{ intent.id }}</dd>
      </div>
      <div>
        <dt>{{ t("adminMembers.actor") }}</dt>
        <dd><bdi>{{ actorName }}</bdi></dd>
      </div>
      <div>
        <dt>{{ t("adminMembers.version") }}</dt>
        <dd>{{ intent.version }}</dd>
      </div>
      <div>
        <dt>{{ t("adminMembers.before") }}</dt>
        <dd>
          <MemberStatus v-if="intent.kind === 'status'" :status="intent.previousStatus" />
          <template v-else>{{ names(intent.previousDepartments) }}</template>
        </dd>
      </div>
      <div>
        <dt>{{ t("adminMembers.after") }}</dt>
        <dd>
          <MemberStatus v-if="intent.kind === 'status'" :status="intent.status" />
          <template v-else>{{ names(intent.departments) }}</template>
        </dd>
      </div>
      <div>
        <dt>{{ t("adminMembers.reason") }}</dt>
        <dd>{{ intent.reason }}</dd>
      </div>
    </UiDetailList>
    <UiNotice variant="warning">
      <template v-if="intent.kind === 'departments'">{{
        t("adminMembers.departmentRisk")
      }}</template>
      <template v-else-if="intent.status === 'left'">{{
        t("adminMembers.leaveRisk", { departments: names(intent.previousDepartments) })
      }}</template>
      <template v-else-if="intent.status === 'suspended'">{{
        t("adminMembers.suspendRisk")
      }}</template>
      <template v-else>{{ t("adminMembers.statusRisk") }}</template>
    </UiNotice>
    <ReviewProof v-if="intent.kind === 'status'" kind="member" :busy="busy" :confirm="confirm">
      <UiButton type="button" variant="ghost" @click="emit('cancel')">{{
        t("adminMembers.cancel")
      }}</UiButton>
    </ReviewProof>
    <template v-else>
      <p v-if="busy" role="status">{{ t("adminMembers.submitting") }}</p>
      <div class="admin-actions" data-neoverse-locale-group>
        <UiButton
          type="button"
          :disabled="busy"
          data-testid="member-confirm-departments"
          @click="confirm()"
          >{{
            t("adminMembers.confirmDepartments")
          }}</UiButton
        >
        <UiButton type="button" variant="ghost" @click="emit('cancel')">{{
          t("adminMembers.cancel")
        }}</UiButton>
      </div>
    </template>
  </section>
</template>

<style scoped>
@container admin (width >= 46rem) {
  .member-change {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
</style>
