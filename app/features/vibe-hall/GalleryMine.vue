<script setup lang="ts">
import {
  UiAction,
  UiBadge,
  UiButton,
  UiCard,
  UiDialog,
  UiEmptyState,
  UiIconButton,
  UiNotice,
  UiSkeleton,
  UiStack,
  UiStatusIndicator,
  UiTabs,
} from "@neoverse-ui/vue";
import { computed, ref, useId, watch } from "vue";
import { NuxtLink } from "#components";
import SiteIcon from "~/components/site/SiteIcon.vue";
import SkeletonReveal from "~/components/site/SkeletonReveal.vue";
import { SITE } from "~/config/site";
import { ContextMenuHost, useCoverMenu } from "~/features/context-menu";
import CoverSkeleton from "~/features/media/CoverSkeleton.vue";
import type { AuthorDecision, GalleryMine, GalleryProject, GallerySession } from "./gallery";
import { revisionHistory } from "./galleryDraft";
import ProjectField from "./ProjectField.vue";
import ProjectThumbnail from "./ProjectThumbnail.vue";

const props = defineProps<{
  session: GallerySession;
  mine: GalleryMine;
  refreshing: boolean;
}>();
const emit = defineEmits<{ refresh: [] }>();
const { locale, t } = useSiteLocale();
const menu = useCoverMenu("gallery");
const panelId = useId();
const section = ref<"projects" | "trash">("projects");
const trash = computed(() => section.value === "trash");
const tabs = computed(() => [
  {
    id: `${panelId}-projects`,
    value: "projects",
    label: t("vibe.records", { count: props.mine.projects.length }),
  },
  {
    id: `${panelId}-trash`,
    value: "trash",
    label: t("vibe.trash", { count: props.mine.trash?.length ?? 0 }),
  },
]);
const projects = computed(() => props.mine[section.value] ?? []);
const history = computed(() => revisionHistory(props.mine.projects));
const tones = {
  pending: "info",
  approved: "success",
  rejected: "warning",
  withdrawn: "neutral",
} as const;
const dates = computed(
  () => new Intl.DateTimeFormat(locale.value, { dateStyle: "medium", timeStyle: "short" }),
);
const selected = ref<{ id: string; decision: AuthorDecision; confirmationName: string }>();
const working = ref<AuthorDecision>();
const failed = ref<AuthorDecision>();
const completed = ref<AuthorDecision>();
const disabled = computed(() => props.refreshing || !!working.value);
const actions = {
  author_withdrawn: {
    label: "vibe.authorWithdraw",
    title: "vibe.confirmWithdraw",
    hint: "vibe.withdrawHint",
    confirm: "vibe.confirmWithdrawAction",
    success: "vibe.withdrawSuccess",
  },
  cancel_submission: {
    label: "vibe.cancelSubmission",
    title: "vibe.confirmCancel",
    hint: "vibe.cancelHint",
    confirm: "vibe.confirmCancelAction",
    success: "vibe.cancelSuccess",
  },
  trash: {
    label: "vibe.delete",
    title: "vibe.confirmDelete",
    hint: "vibe.deleteHint",
    confirm: "vibe.moveToTrash",
    success: "vibe.deleteSuccess",
  },
  restore: {
    label: "vibe.restore",
    title: "vibe.confirmRestore",
    hint: "vibe.restoreHint",
    confirm: "vibe.confirmRestoreAction",
    success: "vibe.restoreSuccess",
  },
  purge: {
    label: "vibe.purge",
    title: "vibe.confirmPurge",
    hint: "vibe.purgeHint",
    confirm: "vibe.confirmPurgeAction",
    success: "vibe.purgeSuccess",
  },
} as const;

function decisionFor(item: GalleryProject): AuthorDecision | undefined {
  if (trash.value) return "restore";
  if (history.value.replaced.has(item.id)) return;
  if (item.status === "approved") return "author_withdrawn";
  if (item.status === "pending") return "cancel_submission";
  if (history.value.removable(item)) return "trash";
}

function select(item: GalleryProject, decision = decisionFor(item)) {
  if (decision) selected.value = { id: item.id, decision, confirmationName: "" };
}

function actionLabel(item: GalleryProject) {
  const decision = decisionFor(item);
  return decision && t(actions[decision].label);
}

function editLabel(item: GalleryProject) {
  if (item.status === "rejected") {
    return history.value.editTarget(item) === item ? "vibe.editAsNew" : "vibe.editBase";
  }
  return item.authorWithdrawn ? "vibe.resubmit" : "vibe.edit";
}

const target = computed(() => {
  const selection = selected.value;
  if (!selection) return;
  const item = projects.value.find(({ id }) => id === selection.id);
  if (!item) return;
  const { decision } = selection;
  if (decision === "purge" ? !trash.value : decisionFor(item) !== decision) return;
  return { item, decision, action: actions[decision], selection };
});
watch(target, (item) => {
  if (!item) selected.value = undefined;
});

const canConfirm = computed(() => {
  const current = target.value;
  if (!current || disabled.value) return false;
  if (current.decision !== "purge") return true;
  return !!current.item.name && current.selection.confirmationName === current.item.name;
});

async function confirm() {
  const { session } = props;
  if (!target.value || !canConfirm.value || session.signal.aborted) return;
  const { item, decision, selection } = target.value;
  selected.value = undefined;
  working.value = decision;
  failed.value = undefined;
  completed.value = undefined;
  try {
    const confirmationName = decision === "purge" ? selection.confirmationName : undefined;
    await session.authorAction(item.id, decision, confirmationName);
    if (session.signal.aborted) return;
    completed.value = decision;
    if (decision === "restore") section.value = "projects";
  } catch {
    failed.value = decision;
  } finally {
    working.value = undefined;
    if (!session.signal.aborted) emit("refresh");
  }
}
</script>

<template>
  <UiStack direction="row" align="center" justify="between" wrap="wrap" :gap="2">
    <UiTabs
      v-model="section"
      class="gallery-mine__tabs"
      data-neoverse-size-motion
      :options="tabs"
      variant="pill"
      :panel-id="panelId"
      :inert="!!working"
      v-bind="{ ariaLabel: t('accountCenter.submissions') }"
    />
    <UiIconButton
      :label="t('vibe.refresh')"
      :title="t('vibe.refresh')"
      variant="ghost"
      :disabled="disabled"
      @click="emit('refresh')"
    >
      <SiteIcon name="reload" />
    </UiIconButton>
  </UiStack>
  <UiNotice v-if="working" role="status">
    {{ t(working === "author_withdrawn" ? "vibe.withdrawing" : "vibe.processing") }}
  </UiNotice>
  <UiNotice v-if="completed" variant="success" role="status">
    {{ t(actions[completed].success) }}
  </UiNotice>
  <UiNotice v-if="failed" variant="warning" role="alert">
    {{ t(failed === "author_withdrawn" ? "vibe.withdrawFailed" : "vibe.actionFailed") }}
  </UiNotice>
  <UiCard class="account-panel">
    <div
      :id="panelId"
      :ref="menu.regionRef"
      role="tabpanel"
      :aria-labelledby="`${panelId}-${section}`"
      tabindex="-1"
      class="gallery-mine"
    >
      <ContextMenuHost :menu="menu" />
      <p v-if="trash" class="account-panel__hint">{{ t("vibe.trashHint") }}</p>
      <SkeletonReveal
        :loading="refreshing"
        :label="t('vibe.loading')"
        data-neoverse-material="solid"
      >
        <template #skeleton>
          <UiSkeleton v-if="!projects.length" width="40%" effect="none" />
          <div v-for="item in projects" :key="item.id" class="gallery-mine__record">
            <CoverSkeleton
              v-if="item.thumbnailImage || item.thumbnail"
              class="gallery-mine__cover"
            />
            <UiSkeleton :lines="2" width="42%" effect="none" />
          </div>
        </template>
        <UiEmptyState
          v-if="!projects.length"
          class="gallery-mine__empty"
          variant="compact"
          :title="t(trash ? 'vibe.emptyTrash' : 'vibe.noSubmissions')"
        >
          <template #icon><SiteIcon name="submissions" aria-hidden="true" /></template>
          <template v-if="!trash" #action>
            <UiAction :as="NuxtLink" :to="SITE.routes.vibe" variant="ghost">
              {{ t("vibe.browseHall") }}
              <template #trailing><SiteIcon name="arrow" aria-hidden="true" /></template>
            </UiAction>
          </template>
        </UiEmptyState>
        <article
          v-for="item in projects"
          :key="item.id"
          class="gallery-mine__record"
          :aria-labelledby="`${panelId}-${item.id}`"
        >
          <div v-if="item.thumbnailImage || item.thumbnail" class="gallery-mine__cover">
            <ProjectThumbnail :project="item" lazy />
          </div>
          <div class="gallery-mine__info">
            <h2 :id="`${panelId}-${item.id}`">
              <bdi>{{ item.name }}</bdi> · <bdi>{{ item.version }}</bdi>
            </h2>
            <UiStack direction="row" align="center" wrap="wrap" :gap="2">
              <UiStatusIndicator v-if="history.replaced.has(item.id)" status="neutral">
                {{ t("vibe.replaced") }}
              </UiStatusIndicator>
              <UiStatusIndicator v-else :status="tones[item.status]">
                {{
                  t(item.authorWithdrawn ? "vibe.authorWithdrawn" : `vibe.status.${item.status}`)
                }}
              </UiStatusIndicator>
              <UiBadge v-if="item.revisionOf" size="sm">{{ t("vibe.revision") }}</UiBadge>
              <UiBadge v-if="history.pending.has(item.id)" size="sm" variant="info">
                {{ t("vibe.revisionPending") }}
              </UiBadge>
              <time class="account-panel__hint" :datetime="item.submittedAt">{{
                dates.format(new Date(item.submittedAt))
              }}</time>
            </UiStack>
            <p v-if="item.reason && !history.replaced.has(item.id)">
              {{
                item.reason === "author_cancelled"
                  ? t("vibe.cancelled")
                  : item.revisionOf && item.reason === "publication_withdrawn"
                    ? t("vibe.originalWithdrawn")
                    : item.reason
              }}
            </p>
            <p v-if="trash && item.purgeAt">
              {{ t("vibe.purgeAt") }}
              <time :datetime="item.purgeAt">{{ dates.format(new Date(item.purgeAt)) }}</time>
            </p>
          </div>
          <div class="gallery-mine__actions" data-neoverse-locale-group>
            <UiAction
              v-if="!trash && mine.member && history.editable(item)"
              :as="NuxtLink"
              :to="{ path: SITE.routes.vibeSubmit, query: { edit: history.editTarget(item).id } }"
              :prefetch="false"
              :disabled="disabled"
              variant="secondary"
            >
              {{ t(editLabel(item)) }}
            </UiAction>
            <UiButton
              v-if="decisionFor(item)"
              variant="ghost"
              :disabled="disabled"
              aria-haspopup="dialog"
              @click="select(item)"
            >
              {{ actionLabel(item) }}
            </UiButton>
            <UiButton
              v-if="trash"
              variant="danger"
              :disabled="disabled"
              aria-haspopup="dialog"
              @click="select(item, 'purge')"
            >
              {{ t(actions.purge.label) }}
            </UiButton>
          </div>
        </article>
      </SkeletonReveal>
    </div>
  </UiCard>
  <UiDialog
    :open="!!target"
    :title="
      target ? t(target.action.title, { name: target.item.name, version: target.item.version }) : ''
    "
    :description="target ? t(target.action.hint) : ''"
    @update:open="selected = undefined"
  >
    <template v-if="target?.decision === 'purge'">
      <bdi class="gallery-mine__name">{{ target.item.name }}</bdi>
      <ProjectField
        v-model="target.selection.confirmationName"
        :label="t('vibe.purgeName')"
        autocomplete="off"
        required
      />
    </template>
    <template #footer>
      <UiButton variant="ghost" @click="selected = undefined">
        {{ t(target?.decision === "author_withdrawn" ? "vibe.keepOnline" : "interaction.cancel") }}
      </UiButton>
      <UiButton
        v-if="target"
        :variant="target.decision === 'purge' ? 'danger' : 'primary'"
        :disabled="!canConfirm"
        @click="confirm"
      >
        {{ t(target.action.confirm) }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.gallery-mine {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--neoverse-space-3);
  overflow-wrap: anywhere;
}
.gallery-mine__empty {
  display: grid;
  min-block-size: var(--neoverse-empty-state-min-height);
  text-align: center;
}
.gallery-mine__name {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.gallery-mine__record {
  display: flex;
  align-items: center;
  gap: var(--neoverse-space-4);
}
.gallery-mine__record + .gallery-mine__record {
  margin-block-start: var(--neoverse-space-4);
  padding-block-start: var(--neoverse-space-4);
  border-block-start: var(--neoverse-border-width-thin) solid var(--neoverse-color-border-subtle);
}
.gallery-mine__cover {
  flex: none;
  inline-size: min(28%, 9rem);
}
.gallery-mine__info {
  flex: 1;
  min-inline-size: 0;
  display: grid;
  gap: var(--neoverse-space-2);
}
.gallery-mine__info h2 {
  font-size: var(--neoverse-typography-title-md-size);
  font-weight: var(--neoverse-typography-title-md-weight);
  line-height: var(--neoverse-typography-title-md-line-height);
}
.gallery-mine__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--neoverse-space-2);
}
.gallery-mine__actions:empty {
  display: none;
}
@container workspace (width < 21rem) {
  .gallery-mine__tabs {
    --neoverse-tabs-tab-padding: var(--neoverse-space-2);
    --neoverse-tabs-tab-font-size: var(--neoverse-font-size-xs);
  }
}
@container workspace (width < 48rem) {
  .gallery-mine__record {
    align-items: start;
    flex-wrap: wrap;
    gap: var(--neoverse-space-3);
  }
  .gallery-mine__actions {
    flex-basis: 100%;
    justify-content: end;
  }
}
</style>
