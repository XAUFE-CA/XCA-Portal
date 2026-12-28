<script setup lang="ts">
import {
  type BadgeVariant,
  UiBadge,
  UiButton,
  UiCard,
  UiEmptyState,
  UiField,
  UiInput,
  UiNotice,
  UiSelect,
  UiStack,
  UiTable,
} from "@neoverse-ui/vue";
import { computed, reactive, ref, watch } from "vue";
import AuditRange from "~/components/admin/AuditRange.vue";
import AuditResults from "~/components/admin/AuditResults.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { useAuditDisplay } from "~/features/admin/audit-display";
import { useAuditPage } from "~/features/admin/audit-page";
import { useAdmin } from "~/features/admin/context";
import {
  blankGalleryFilters,
  galleryAuditPage,
  galleryAuditSearch,
  galleryOperations,
} from "~/features/admin/gallery-audit";
import type { MessageKey } from "~/i18n";

const admin = useAdmin();
const owner = admin.actor.value;
const allowed = computed(() => owner === admin.actor.value && admin.can("gallery.audit.read"));
const { t, time } = useAuditDisplay();
const draft = reactive({ ...blankGalleryFilters });
const idLabels = {
  project_id: "galleryAudit.project_id",
  actor_id: "adminAudit.actor_id",
} as const;
const operationTone = {
  approved: "success",
  rejected: "warning",
  withdrawn: "warning",
  author_withdrawn: "neutral",
  superseded: "info",
  publication_withdrawn: "warning",
  cancel_submission: "neutral",
  trash: "warning",
  restore: "success",
  purge: "danger",
  admin_purge: "danger",
  auto_purge: "danger",
} satisfies Record<(typeof galleryOperations)[number], BadgeVariant>;
const options = computed(() => [
  { value: "", label: t("adminAudit.any") },
  ...galleryOperations.map((value) => ({ value, label: t(`galleryAudit.operation.${value}`) })),
]);
const invalidClock = ref(false);
const error = ref<MessageKey>();
const invalidId = ref<keyof typeof idLabels>();
const { data, state, errorStatus, refresh, page, next, previous, apply } = useAuditPage(
  () => (allowed.value ? "/api/v1/gallery/audit" : undefined),
  "",
  galleryAuditPage,
);

function clearError() {
  error.value = undefined;
  invalidId.value = undefined;
}
watch(draft, clearError);
function submit() {
  clearError();
  if (invalidClock.value) {
    error.value = "adminAudit.invalidClock";
    return;
  }
  const result = galleryAuditSearch(draft);
  if (result.error) {
    if (result.error === "adminAudit.invalidId") invalidId.value = result.field;
    error.value = result.error;
    return;
  }
  apply(result.query);
}
function reset() {
  Object.assign(draft, blankGalleryFilters);
  invalidClock.value = false;
  clearError();
  apply("");
}
</script>

<template>
  <div v-if="allowed" class="admin-stack">
    <UiCard as="section" surface="auto" class="admin-panel admin-stack">
      <UiStack as="header" direction="column" :gap="2">
        <h2 id="gallery-audit-filters" class="ui-section-title">
          <SiteIcon name="filter" aria-hidden="true" />
          {{ t("adminAudit.filters") }}
        </h2>
        <p id="gallery-project-hint">{{ t("galleryAudit.hint") }}</p>
      </UiStack>
      <form
        class="admin-stack"
        aria-labelledby="gallery-audit-filters"
        autocomplete="off"
        novalidate
        @submit.prevent="submit"
      >
        <div class="admin-toolbar gallery-fields">
          <UiField
            v-for="(label, field) in idLabels"
            :key="field"
            :control-id="`gallery-audit-${field}`"
            :label="t(label)"
            :validation="invalidId === field ? 'error' : 'none'"
          >
            <template #default="{ controlAttrs }">
              <UiInput
                v-model="draft[field]"
                v-bind="controlAttrs"
                :name="field"
                autocomplete="off"
                :spellcheck="false"
                :validation="invalidId === field ? 'error' : 'none'"
                :aria-invalid="invalidId === field"
                :aria-describedby="
                  invalidId === field
                    ? 'gallery-id-error'
                    : field === 'project_id'
                      ? 'gallery-project-hint'
                      : undefined
                "
              />
            </template>
          </UiField>
          <UiField control-id="gallery-audit-operation" :label="t('adminAudit.operation')">
            <template #default="{ controlAttrs }">
              <UiSelect
                v-bind="controlAttrs"
                :aria-label="t('adminAudit.operation')"
                name="operation"
                :options="options"
                :model-value="draft.operation"
                @update:model-value="draft.operation = String($event)"
              />
            </template>
          </UiField>
        </div>
        <AuditRange
          v-model:from="draft.from"
          v-model:to="draft.to"
          class="admin-inset"
          @update:invalid="invalidClock = $event"
        />
        <UiNotice
          v-if="error"
          :id="invalidId ? 'gallery-id-error' : undefined"
          variant="warning"
          role="alert"
        >
          {{ t(error) }}
        </UiNotice>
        <div class="admin-actions admin-filter-actions">
          <UiButton type="submit">{{ t("adminAudit.apply") }}</UiButton>
          <UiButton type="button" variant="ghost" @click="reset">{{
            t("adminAudit.reset")
          }}</UiButton>
        </div>
      </form>
    </UiCard>
    <AuditResults
      :state="state"
      :error-status="errorStatus"
      :page="page"
      :has-next="!!data?.next_cursor"
      @previous="previous"
      @next="next"
      @refresh="refresh"
    >
      <UiTable
        v-if="data?.events.length"
        class="admin-table gallery-audit"
        stacked
        glass-nesting="inherit"
        :aria-label="t('adminAudit.results')"
      >
        <thead>
          <tr>
            <th scope="col">{{ t("adminAudit.time") }}</th>
            <th scope="col">{{ t("adminAudit.operation") }}</th>
            <th scope="col">{{ t("galleryAudit.project_id") }}</th>
            <th scope="col">{{ t("adminAudit.actor_id") }}</th>
            <th scope="col">{{ t("adminAudit.reason") }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="event in data.events" :key="event.id">
            <td :data-label="t('adminAudit.time')">
              <time :datetime="event.occurred_at">{{ time(event.occurred_at) }}</time>
            </td>
            <td :data-label="t('adminAudit.operation')">
              <UiBadge class="gallery-operation" :variant="operationTone[event.operation]">
                <span>{{ t(`galleryAudit.operation.${event.operation}`) }}</span>
              </UiBadge>
            </td>
            <td :data-label="t('galleryAudit.project_id')">
              <bdi class="gallery-id">{{ event.project_id }}</bdi>
              <p v-if="event.root_id !== event.project_id" class="gallery-root">
                {{ t("galleryAudit.rootId") }}
                <bdi class="gallery-id">{{ event.root_id }}</bdi>
              </p>
            </td>
            <td :data-label="t('adminAudit.actor_id')">
              <bdi v-if="event.actor_id" class="gallery-id">{{ event.actor_id }}</bdi>
              <UiBadge v-else variant="neutral">{{ t("adminAudit.source.system") }}</UiBadge>
            </td>
            <td :data-label="t('adminAudit.reason')">
              <bdi v-if="event.reason !== null" class="gallery-reason">{{ event.reason }}</bdi>
              <span v-else class="gallery-no-reason">{{ t("galleryAudit.noReason") }}</span>
            </td>
          </tr>
        </tbody>
      </UiTable>
      <UiEmptyState v-else role="status" :title="t('adminAudit.empty')">
        <template #icon><SiteIcon name="galleryAudit" aria-hidden="true" /></template>
      </UiEmptyState>
    </AuditResults>
  </div>
</template>

<style scoped>
#gallery-project-hint,
.gallery-no-reason,
.gallery-root {
  color: var(--neoverse-color-text-secondary);
  font-size: var(--neoverse-font-size-sm);
}
.gallery-fields {
  align-items: start;
}
.gallery-audit {
  table-layout: fixed;
}
.gallery-audit th:first-child {
  width: 17%;
}
.gallery-audit th:nth-child(3) {
  width: 23%;
}
.gallery-audit th:last-child {
  width: 24%;
}
.gallery-audit time {
  display: inline-block;
  max-inline-size: 100%;
  font-variant-numeric: tabular-nums;
  text-wrap: balance;
  color: var(--neoverse-color-text-secondary);
}
.gallery-operation {
  max-inline-size: 100%;
}
.gallery-operation span {
  white-space: normal;
  overflow-wrap: anywhere;
}
.gallery-id {
  font-family: var(--neoverse-font-family-mono);
  font-size: var(--neoverse-font-size-sm);
}
.gallery-root {
  display: grid;
  gap: var(--neoverse-space-1);
  margin-block-start: var(--neoverse-space-2);
}
.gallery-reason {
  white-space: pre-wrap;
}
</style>
