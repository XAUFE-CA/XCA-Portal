<script setup lang="ts">
import { UiButton, UiField, UiNotice, UiSearchBox, UiSelect, UiSpinner } from "@neoverse-ui/vue";
import { computed, ref, shallowRef, watch } from "vue";
import { useAdmin } from "~/features/admin/context";
import { adminIdentity } from "~/features/admin/identity";
import {
  departments,
  type MemberSummary,
  memberPage,
  membersPath,
} from "~/features/admin/member-records";
import { useAdminQuery } from "~/features/admin/query";

const props = defineProps<{
  disabled: boolean;
  full: boolean;
  pickedNames: ReadonlySet<string>;
  pickedIds: ReadonlySet<string>;
}>();
const emit = defineEmits<{ pick: [member: MemberSummary] }>();
const { t } = useSiteLocale();
const admin = useAdmin();

const q = ref("");
const department = ref<string | number>("");
const selection = shallowRef({
  params: "status=active&account_status=active&limit=8",
  cursors: [] as string[],
});
const queryValid = computed(() => /^[^\p{Cc}]{0,64}$/u.test(q.value.trim()));
const departmentOptions = computed(() => [
  { value: "", label: t("adminMembers.all") },
  ...departments.map((value) => ({ value, label: t(`adminMembers.department.${value}`) })),
]);

function apply() {
  if (!queryValid.value) return;
  const params = new URLSearchParams({
    status: "active",
    account_status: "active",
    limit: "8",
  });
  if (q.value.trim()) params.set("q", q.value.trim());
  if (department.value) params.set("department", String(department.value));
  selection.value = { params: params.toString(), cursors: [] };
}

function reset() {
  q.value = "";
  department.value = "";
  apply();
}

watch(admin.actor, reset, { flush: "sync" });

const { data, state, refresh } = useAdminQuery(() => {
  if (!admin.can("membership.read")) return;
  const { params, cursors } = selection.value;
  const cursor = cursors.at(-1);
  return `${membersPath}?${params}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
}, memberPage);

function go(next: boolean) {
  const { params, cursors } = selection.value;
  const cursor = data.value?.next_cursor;
  if (next && cursor && !cursors.includes(cursor)) {
    selection.value = { params, cursors: [...cursors, cursor] };
  }
  if (!next && cursors.length) {
    selection.value = { params, cursors: cursors.slice(0, -1) };
  }
}

function isAdded(member: MemberSummary) {
  return (
    props.pickedIds.has(member.user_id) ||
    props.pickedNames.has(member.real_name.trim()) ||
    props.pickedNames.has(member.login_name.trim())
  );
}

function departmentSummary(member: MemberSummary) {
  return (
    member.department_slugs
      .map((slug) => t(`adminMembers.department.${slug}`))
      .join(t("adminMembers.separator")) || t("adminMembers.noDepartments")
  );
}
</script>

<template>
  <div class="speaker-picker" data-testid="speaker-member-picker">
    <div class="activity-control-row">
      <UiField
        v-slot="{ controlAttrs }"
        control-id="speaker-member-search"
        :label="t('activity.editor.searchMember')"
        :message="queryValid ? undefined : t('adminMembers.searchInvalid')"
        :validation="queryValid ? 'none' : 'error'"
      >
        <UiSearchBox
          v-bind="controlAttrs"
          v-model="q"
          autocomplete="off"
          :disabled="disabled"
          :placeholder="t('activity.editor.searchMemberPlaceholder')"
          :clear-label="t('adminMembers.clearSearch')"
          :validation="queryValid ? 'none' : 'error'"
          @keydown.enter.prevent="apply"
          @clear="apply"
        />
      </UiField>
      <UiField
        v-slot="{ controlAttrs }"
        control-id="speaker-member-dept"
        :label="t('adminMembers.departmentFilter')"
      >
        <UiSelect
          v-bind="controlAttrs"
          v-model="department"
          :disabled="disabled"
          :aria-label="t('adminMembers.departmentFilter')"
          :options="departmentOptions"
          @update:model-value="apply"
        />
      </UiField>
      <UiButton
        type="button"
        variant="secondary"
        :disabled="disabled || !queryValid"
        data-testid="speaker-member-search-btn"
        @click="apply"
      >
        {{ t("adminRoles.search") }}
      </UiButton>
    </div>

    <UiSpinner v-if="state === 'loading'" :label="t('activity.editor.loadingMembers')" />
    <div v-else-if="state === 'error' || state === 'denied'" class="activity-inline-actions">
      <UiNotice variant="warning" role="status">
        {{ t(state === "denied" ? "accountPermissions.denied" : "adminRoles.readError") }}
      </UiNotice>
      <UiButton type="button" size="sm" variant="secondary" @click="refresh">
        {{ t("activity.retry") }}
      </UiButton>
    </div>
    <template v-else-if="data">
      <p class="activity-muted" role="status">
        {{ t("adminMembers.matches", { count: data.matched_accounts }) }}
      </p>
      <ul v-if="data.members.length" class="speaker-picker-list">
        <li
          v-for="member in data.members"
          :key="member.user_id"
          class="speaker-picker-row"
          data-testid="speaker-member-row"
        >
          <div class="activity-heading">
            <strong><bdi>{{ adminIdentity(member) }}</bdi></strong>
            <span class="activity-muted">{{ departmentSummary(member) }}</span>
          </div>
          <UiButton
            type="button"
            size="sm"
            :variant="isAdded(member) ? 'ghost' : 'secondary'"
            :disabled="disabled || full || isAdded(member)"
            @click="emit('pick', member)"
          >
            {{
              t(isAdded(member) ? "activity.editor.memberAdded" : "activity.editor.addFromMember")
            }}
          </UiButton>
        </li>
      </ul>
      <p v-else class="activity-muted" role="status">{{ t("adminMembers.noMatches") }}</p>
      <nav
        v-if="selection.cursors.length || data.next_cursor"
        class="activity-inline-actions"
        :aria-label="t('adminMembers.pagination')"
      >
        <UiButton
          type="button"
          size="sm"
          variant="secondary"
          :disabled="disabled || !selection.cursors.length"
          @click="go(false)"
        >
          {{ t("adminMembers.previous") }}
        </UiButton>
        <span class="activity-muted" aria-live="polite">
          {{ t("adminMembers.page", { page: selection.cursors.length + 1 }) }}
        </span>
        <UiButton
          type="button"
          size="sm"
          variant="secondary"
          :disabled="disabled || !data.next_cursor"
          @click="go(true)"
        >
          {{ t("adminMembers.next") }}
        </UiButton>
      </nav>
    </template>
  </div>
</template>

<style scoped>
.speaker-picker {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--neoverse-space-3);
  padding: var(--neoverse-space-3);
  border: var(--neoverse-border-width-thin) solid var(--neoverse-color-border-subtle);
  border-radius: var(--neoverse-radius-md);
}
.speaker-picker-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--neoverse-space-2);
}
.speaker-picker-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--neoverse-space-2);
  padding-block: var(--neoverse-space-2);
  border-block-start: var(--neoverse-border-width-thin) solid var(--neoverse-color-border-subtle);
}
.speaker-picker-row:first-child {
  border-block-start: none;
  padding-block-start: 0;
}
</style>
