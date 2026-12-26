<script setup lang="ts">
import { UiBadge, UiButton, UiDialog, UiDisclosure, UiNotice, UiSkeleton } from "@neoverse-ui/vue";
import { computed, ref, watch } from "vue";
import SkeletonReveal from "~/components/site/SkeletonReveal.vue";
import CoverSkeleton from "~/features/media/CoverSkeleton.vue";
import type { AuthorDecision, GalleryMine, GalleryProject, GallerySession } from "./gallery";
import type { revisionHistory } from "./galleryDraft";
import ProjectField from "./ProjectField.vue";
import ProjectThumbnail from "./ProjectThumbnail.vue";

const props = defineProps<{
  session: GallerySession;
  mine: GalleryMine;
  history: ReturnType<typeof revisionHistory>;
  busy: boolean;
  saved: boolean;
  refreshing: boolean;
}>();
const emit = defineEmits<{ refresh: []; changed: []; edit: [item: GalleryProject] }>();
const { locale, t } = useSiteLocale();
const trash = ref(false);
const projects = computed(() => (trash.value ? (props.mine.trash ?? []) : props.mine.projects));
const dates = computed(
  () => new Intl.DateTimeFormat(locale.value, { dateStyle: "medium", timeStyle: "short" }),
);
const selected = ref<{ id: string; decision: AuthorDecision; confirmationName: string }>();
const working = ref<AuthorDecision>();
const failed = ref<AuthorDecision>();
const completed = ref<AuthorDecision>();
const disabled = computed(() => props.busy || props.refreshing || !!working.value);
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
  if (props.history.replaced.has(item.id)) return;
  if (item.status === "approved") return "author_withdrawn";
  if (item.status === "pending") return "cancel_submission";
  if (props.history.removable(item)) return "trash";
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
    return props.history.editTarget(item) === item ? "vibe.editAsNew" : "vibe.editBase";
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
    if (decision === "restore") trash.value = false;
  } catch {
    failed.value = decision;
  } finally {
    working.value = undefined;
    if (!session.signal.aborted) {
      emit("changed");
      emit("refresh");
    }
  }
}
</script>

<template>
  <UiDisclosure :summary="t('vibe.mine')" :open="saved">
    <template #summary>
      <span class="gallery-mine__summary">
        {{ t("vibe.mine") }}
        <UiBadge size="sm" variant="info">{{ mine.projects.length }}</UiBadge>
      </span>
    </template>
    <div class="gallery-mine__actions">
      <UiButton size="sm" variant="secondary" :disabled="!!working" @click="trash = !trash">
        {{ trash ? t("vibe.backToMine") : t("vibe.trash", { count: mine.trash?.length ?? 0 }) }}
      </UiButton>
      <UiButton
        size="sm"
        variant="ghost"
        :disabled="refreshing || !!working"
        @click="emit('refresh')"
      >
        {{ t("vibe.refresh") }}
      </UiButton>
    </div>
    <UiNotice v-if="trash">{{ t("vibe.trashHint") }}</UiNotice>
    <UiNotice v-if="working">
      {{ t(working === "author_withdrawn" ? "vibe.withdrawing" : "vibe.processing") }}
    </UiNotice>
    <UiNotice v-if="completed" variant="success">{{ t(actions[completed].success) }}</UiNotice>
    <UiNotice v-if="failed" variant="warning" role="alert">
      {{ t(failed === "author_withdrawn" ? "vibe.withdrawFailed" : "vibe.actionFailed") }}
    </UiNotice>
    <SkeletonReveal class="gallery-mine" :loading="refreshing" :label="t('vibe.loading')">
      <template #skeleton>
        <UiSkeleton v-if="!projects.length" width="40%" effect="none" />
        <div v-for="item in projects" :key="item.id" class="gallery-mine__record">
          <CoverSkeleton v-if="item.thumbnailImage || item.thumbnail" class="gallery-mine__cover" />
          <UiSkeleton :lines="2" width="42%" effect="none" />
        </div>
      </template>
      <p v-if="!projects.length">{{ t(trash ? "vibe.emptyTrash" : "vibe.noSubmissions") }}</p>
      <article v-for="item in projects" :key="item.id" class="gallery-mine__record">
        <div v-if="item.thumbnailImage || item.thumbnail" class="gallery-mine__cover">
          <ProjectThumbnail :project="item" lazy />
        </div>
        <div>
          <h3>{{ item.name }} · {{ item.version }}</h3>
          <UiBadge v-if="item.revisionOf" variant="info">{{ t("vibe.revision") }}</UiBadge>
          <UiBadge v-if="history.replaced.has(item.id)">{{ t("vibe.replaced") }}</UiBadge>
          <template v-else>
            <UiBadge>{{
              t(item.authorWithdrawn ? "vibe.authorWithdrawn" : `vibe.status.${item.status}`)
            }}</UiBadge>
            <p v-if="item.reason === 'author_cancelled'">{{ t("vibe.cancelled") }}</p>
            <p v-else-if="item.reason">
              {{
                item.revisionOf && item.reason === "publication_withdrawn"
                  ? t("vibe.originalWithdrawn")
                  : item.reason
              }}
            </p>
          </template>
          <p v-if="trash && item.purgeAt">
            {{ t("vibe.purgeAt") }}
            <time :datetime="item.purgeAt">{{ dates.format(new Date(item.purgeAt)) }}</time>
          </p>
          <p v-if="history.pending.has(item.id)">{{ t("vibe.revisionPending") }}</p>
          <div class="gallery-mine__actions">
            <UiButton
              v-if="!trash && mine.member && history.editable(item)"
              size="sm"
              variant="secondary"
              :disabled="disabled"
              @click="emit('edit', history.editTarget(item))"
            >
              {{ t(editLabel(item)) }}
            </UiButton>
            <UiButton
              v-if="decisionFor(item)"
              size="sm"
              variant="ghost"
              :disabled="disabled"
              @click="select(item)"
            >
              {{ actionLabel(item) }}
            </UiButton>
            <UiButton
              v-if="trash"
              size="sm"
              variant="danger"
              :disabled="disabled"
              @click="select(item, 'purge')"
            >
              {{ t(actions.purge.label) }}
            </UiButton>
          </div>
        </div>
      </article>
    </SkeletonReveal>
  </UiDisclosure>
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
  gap: var(--neoverse-space-3);
  overflow-wrap: anywhere;
  padding-block: var(--neoverse-space-3) var(--neoverse-space-4);
}
.gallery-mine__name {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.gallery-mine__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--neoverse-space-2);
}
.gallery-mine__summary,
.gallery-mine__record {
  display: flex;
  align-items: center;
  gap: var(--neoverse-space-3);
}
.gallery-mine__record {
  flex-wrap: wrap;
}
.gallery-mine__cover {
  max-inline-size: 10rem;
  inline-size: 100%;
}
</style>
