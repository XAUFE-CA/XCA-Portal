<script setup lang="ts">
import { UiButton, UiDetailList, UiGrid, UiNotice, UiStack } from "@neoverse-ui/vue";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef } from "vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { useAdmin } from "~/features/admin/context";
import { GalleryReview, type ReviewDecision } from "~/features/admin/gallery-review";
import { ContextMenuHost, useCoverMenu } from "~/features/context-menu";
import type { GalleryProject } from "~/features/vibe-hall/gallery";
import ProjectField from "~/features/vibe-hall/ProjectField.vue";
import ProjectPublication from "~/features/vibe-hall/ProjectPublication.vue";
import ProjectTags from "~/features/vibe-hall/ProjectTags.vue";
import ProjectThumbnail from "~/features/vibe-hall/ProjectThumbnail.vue";
import type { MessageKey } from "~/i18n";
import GalleryChanges from "./GalleryChanges.vue";

const props = defineProps<{
  item: GalleryProject;
  labels: ReadonlyMap<string, string>;
  submitted: string;
}>();
const emit = defineEmits<{ refresh: [message: MessageKey] }>();
const busy = ref(false);
const { t } = useSiteLocale();
const admin = useAdmin();
const actor = admin.actor.value;
const menu = useCoverMenu("gallery");
const heading = useTemplateRef<HTMLElement>("heading");
const actions = useTemplateRef<HTMLElement>("actions");
const editor = useTemplateRef<HTMLElement>("editor");
const loaded = ref(false);
const hasCover = computed(() => !!(props.item.thumbnailImage || props.item.thumbnail));
const pending = computed(() => props.item.status === "pending");
const confirming = ref(false);
const reason = ref("");
const error = ref<MessageKey>();
let active: GalleryReview | undefined;

async function toggleReason(open: boolean) {
  if (busy.value) return;
  confirming.value = open;
  reason.value = "";
  error.value = undefined;
  await nextTick();
  if (open) editor.value?.querySelector("textarea")?.focus();
  else actions.value?.querySelector("button")?.focus();
}

onMounted(() => heading.value?.focus());
onBeforeUnmount(() => {
  active?.cancel();
  active = undefined;
});

async function decide(decision: ReviewDecision) {
  const { item } = props;
  const current = () =>
    admin.actor.value === actor && admin.can("gallery.review") && props.item === item;
  if (busy.value || !current()) return;
  if (decision === "approved" ? hasCover.value && !loaded.value : !reason.value.trim()) return;
  const review = {
    projectId: item.publicationId ?? item.id,
    decision,
    reason: decision === "approved" ? undefined : reason.value.trim(),
  };
  const operation = new GalleryReview({ actor, review }, admin.request, current);
  active = operation;
  busy.value = true;
  error.value = undefined;
  const result = await operation.submit();
  if (active !== operation) return;
  active = undefined;
  busy.value = false;
  if (!current()) return;
  switch (result) {
    case "saved":
      emit("refresh", `galleryReview.${decision}`);
      return;
    case "notFound":
    case "conflict":
    case "uncertain":
      emit(
        "refresh",
        result === "uncertain" ? "galleryReview.uncertain" : "galleryReview.conflict",
      );
      return;
    case "denied":
    case "signIn":
    case "sessionChanged":
      void admin.refresh();
      return;
    default:
      error.value = `adminMembers.${result}`;
  }
}
</script>

<template>
  <article
    :ref="menu.regionRef"
    class="gallery-review admin-stack"
    :aria-label="item.name"
    :aria-busy="busy"
  >
    <header class="admin-heading">
      <h2 ref="heading" tabindex="-1">
        <bdi>{{
          item.previous && item.previous.name !== item.name ? t("galleryReview.changes") : item.name
        }}</bdi>
      </h2>
      <p class="admin-actions">
        <bdi v-if="!item.previous || item.previous.author === item.author">{{
          item.author ? `@${item.author}` : t("vibe.memberAuthor")
        }}</bdi>
        <time v-if="item.previous" :datetime="item.submittedAt"
          >{{ t("galleryReview.submittedAt") }} {{ submitted }}</time
        >
      </p>
    </header>
    <ContextMenuHost :menu="menu" />
    <GalleryChanges
      v-if="item.previous"
      :before="item.previous"
      :after="item"
      :labels="labels"
      @available="loaded = $event"
    />
    <UiGrid
      v-else
      :columns="hasCover ? { base: 1, md: 2 } : 1"
      responsive-to="container"
      :gap="4"
      align="start"
    >
      <ProjectThumbnail v-if="hasCover" :project="item" full @available="loaded = $event" />
      <UiStack :gap="3">
        <UiDetailList variant="grid" inset class="review-facts">
          <div>
            <dt>{{ t("vibe.primaryCategory") }}</dt>
            <dd>{{ labels.get(item.category) ?? item.category }}</dd>
          </div>
          <div>
            <dt>{{ t("vibe.version") }}</dt>
            <dd><bdi>{{ item.version }}</bdi></dd>
          </div>
          <div>
            <dt>{{ t("vibe.releaseDate") }}</dt>
            <dd><time :datetime="item.releaseDate">{{ item.releaseDate }}</time></dd>
          </div>
          <div>
            <dt>{{ t("galleryReview.submittedAt") }}</dt>
            <dd><time :datetime="item.submittedAt">{{ submitted }}</time></dd>
          </div>
        </UiDetailList>
        <p class="review-description">{{ item.description }}</p>
        <ProjectTags :tags="item.tags" />
        <ProjectPublication :project="item" link />
      </UiStack>
    </UiGrid>
    <UiNotice v-if="pending && hasCover && !loaded" role="status">
      {{ t("galleryReview.waitForCover") }}
    </UiNotice>
    <div v-if="confirming" ref="editor" class="admin-stack" :inert="busy">
      <h3>
        {{
          t(pending ? "galleryReview.rejectTitle" : "galleryReview.withdrawTitle", {
            name: item.name,
            version: item.version,
          })
        }}
      </h3>
      <p>{{ t(pending ? "galleryReview.rejectHint" : "galleryReview.withdrawHint") }}</p>
      <ProjectField
        v-model="reason"
        :label="t(pending ? 'galleryReview.rejectReason' : 'galleryReview.withdrawReason')"
        :rows="3"
        :max-length="500"
        required
        @update:model-value="error = undefined"
      />
    </div>
    <UiNotice v-if="error" role="alert" variant="warning">{{ t(error) }}</UiNotice>
    <footer ref="actions" class="admin-actions admin-filter-actions" data-neoverse-locale-group>
      <template v-if="confirming">
        <UiButton variant="ghost" :disabled="busy" @click="toggleReason(false)">{{
          t("interaction.cancel")
        }}</UiButton>
        <UiButton
          :variant="pending ? 'primary' : 'danger'"
          :disabled="busy || !reason.trim()"
          :loading="busy"
          @click="decide(pending ? 'rejected' : 'withdrawn')"
        >
          {{ t(pending ? "galleryReview.confirmReject" : "vibe.confirmWithdrawAction") }}
        </UiButton>
      </template>
      <template v-else>
        <UiButton
          :variant="pending ? 'secondary' : 'danger'"
          :disabled="busy"
          @click="toggleReason(true)"
        >
          {{ t(pending ? "galleryReview.reject" : "galleryReview.withdraw") }}
        </UiButton>
        <UiButton
          v-if="pending"
          :disabled="busy || (hasCover && !loaded)"
          :loading="busy"
          @click="decide('approved')"
        >
          <template #leading><SiteIcon name="check" /></template>
          {{ t("galleryReview.approve") }}
        </UiButton>
      </template>
    </footer>
  </article>
</template>

<style scoped>
.gallery-review {
  overflow-wrap: anywhere;
}
.admin-actions {
  justify-content: flex-end;
}
.project-thumbnail {
  max-block-size: 32dvh;
}
.review-facts {
  --neoverse-detail-list-grid-min-width: var(--neoverse-space-32);
}
.review-description {
  white-space: pre-wrap;
}
</style>
