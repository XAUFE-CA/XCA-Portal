<script setup lang="ts">
import { UiBadge, UiButton, UiDisclosure, UiNotice, UiSkeleton } from "@neoverse-ui/vue";
import { computed, onMounted, reactive, ref, shallowRef, watch } from "vue";
import SkeletonReveal from "~/components/site/SkeletonReveal.vue";
import type { MessageKey } from "~/i18n";
import GalleryChanges from "./GalleryChanges.vue";
import GalleryPurgeDialog from "./GalleryPurgeDialog.vue";
import {
  type Decision,
  type GalleryMine,
  type GalleryProject,
  type GallerySession,
  galleryProjects,
} from "./gallery";
import { type PurgeCandidate, purgeCandidates } from "./galleryPurge";
import ProjectField from "./ProjectField.vue";
import ProjectPublication from "./ProjectPublication.vue";
import ProjectTags from "./ProjectTags.vue";
import ProjectThumbnail from "./ProjectThumbnail.vue";

const props = defineProps<{
  labels: ReadonlyMap<string, string>;
  session: GallerySession;
  mine: GalleryMine;
}>();
const emit = defineEmits<{ refresh: [] }>();
const { locale, t } = useSiteLocale();
const route = useRoute();
const dates = computed(
  () => new Intl.DateTimeFormat(locale.value, { dateStyle: "medium", timeStyle: "short" }),
);
const pending = shallowRef<GalleryProject[]>([]);
const published = shallowRef<GalleryProject[]>([]);
const reasons = ref<Record<string, string>>({});
const busy = ref(false);
const loading = ref(true);
const failed = ref(false);
const loaded = reactive(new Set<string>());
const revision = ref(0);
const withdrawn = shallowRef<PurgeCandidate[]>([]);
const loadingWithdrawn = ref(false);
const withdrawnFailed = ref(false);
const selected = shallowRef<PurgeCandidate>();
const notice = ref<MessageKey>();

watch([revision, () => props.mine.canPurge], async ([, allowed], _, cleanup) => {
  selected.value = undefined;
  withdrawn.value = [];
  withdrawnFailed.value = false;
  loadingWithdrawn.value = allowed === true;
  if (allowed !== true) return;
  const controller = new AbortController();
  cleanup(() => controller.abort());
  const { session } = props;
  try {
    const items = await purgeCandidates(session, controller.signal);
    if (!controller.signal.aborted && !session.signal.aborted) withdrawn.value = items;
  } catch {
    if (controller.signal.aborted || session.signal.aborted) return;
    withdrawnFailed.value = true;
    emit("refresh");
  } finally {
    if (!controller.signal.aborted) loadingWithdrawn.value = false;
  }
});

function afterPurge(message: MessageKey) {
  notice.value = message;
  selected.value = undefined;
  emit("refresh");
  void refresh();
}

function missingCover(item: GalleryProject) {
  return !!(item.thumbnailImage || item.thumbnail) && !loaded.has(item.id);
}

async function refresh() {
  revision.value++;
  busy.value = true;
  loading.value = true;
  failed.value = false;
  try {
    [pending.value, published.value] = await Promise.all([
      props.session.pending(),
      galleryProjects(props.session.signal),
    ]);
  } catch {
    pending.value = [];
    published.value = [];
    failed.value = true;
    if (!props.session.signal.aborted) emit("refresh");
  } finally {
    busy.value = false;
    loading.value = false;
  }
}
onMounted(refresh);

const refreshRequested = ref(false);
watch([busy, refreshRequested], ([working, requested]) => {
  if (working || !requested || props.session.signal.aborted) return;
  refreshRequested.value = false;
  void refresh();
});
defineExpose({
  refreshAfterAuthorAction() {
    refreshRequested.value = true;
  },
});

async function decide(item: GalleryProject, decision: Decision) {
  if (busy.value || (decision === "approved" && missingCover(item))) return;
  const id = item.publicationId ?? item.id;
  busy.value = true;
  try {
    await props.session.review(id, decision, reasons.value[id]?.trim() ?? "");
    if (props.session.signal.aborted) return;
    delete reasons.value[id];
    emit("refresh");
    await refresh();
  } catch {
    failed.value = true;
    busy.value = false;
    if (!props.session.signal.aborted) emit("refresh");
  }
}
</script>

<template>
  <UiDisclosure :summary="t('vibe.reviewQueue')" :open="route.hash === '#reviews'">
    <template #summary>
      <span class="gallery-review__row">
        {{ t("vibe.reviewQueue") }}
        <UiSkeleton v-if="loading" width="4em" effect="none" />
        <UiBadge v-else size="sm" :variant="pending.length ? 'warning' : 'neutral'">
          {{ t("vibe.pendingCount", { count: pending.length }) }}
        </UiBadge>
      </span>
    </template>
    <div class="gallery-reviews">
      <UiNotice v-if="failed" variant="warning">{{ t("vibe.reviewFailed") }}</UiNotice>
      <div>
        <UiButton
          size="sm"
          variant="secondary"
          :disabled="busy || loadingWithdrawn"
          @click="refresh"
        >
          {{ t("vibe.refresh") }}
        </UiButton>
      </div>
      <SkeletonReveal class="gallery-reviews" :loading="loading" :label="t('vibe.loading')">
        <template #skeleton>
          <UiSkeleton
            v-for="row in Math.min(pending.length + published.length || 3, 3)"
            :key="row"
            variant="rect"
            height="var(--vibe-disclosure-height)"
            radius="var(--neoverse-disclosure-radius)"
            effect="none"
          />
        </template>
        <UiDisclosure
          v-for="item in [...pending, ...published]"
          :key="`${item.publicationId ?? item.id}:${item.status}`"
          :summary="item.name"
        >
          <template #summary>
            <span class="gallery-review__row">
              <span>{{ item.name }}</span>
              <UiBadge v-if="item.previous" variant="info">{{ t("vibe.revision") }}</UiBadge>
              <UiBadge :variant="item.status === 'pending' ? 'warning' : 'success'">
                {{ t(`vibe.status.${item.status}`) }}
              </UiBadge>
            </span>
          </template>
          <article class="gallery-review">
            <GalleryChanges
              v-if="item.previous"
              :before="item.previous"
              :after="item"
              :labels="labels"
            />
            <div class="gallery-review__row">
              <span>{{ t("vibe.author") }} · {{ item.author || t("vibe.memberAuthor") }}</span>
              <UiBadge>{{ labels.get(item.category) }}</UiBadge>
            </div>
            <p>{{ item.version }} · {{ item.releaseDate }}</p>
            <ProjectThumbnail
              v-if="item.thumbnailImage || item.thumbnail"
              :project="item"
              full
              lazy
              @available="$event ? loaded.add(item.id) : loaded.delete(item.id)"
            />
            <p>{{ item.description }}</p>
            <ProjectTags :tags="item.tags" />
            <ProjectPublication :project="item" link />
            <ProjectField
              :model-value="reasons[item.publicationId ?? item.id] ?? ''"
              @update:model-value="reasons[item.publicationId ?? item.id] = $event"
              :label="t('vibe.reason')"
              :rows="2"
              :max-length="500"
            />
            <div class="gallery-review__row">
              <UiButton
                v-if="item.status === 'pending'"
                :disabled="busy || missingCover(item)"
                @click="decide(item, 'approved')"
              >
                {{ t("vibe.approve") }}
              </UiButton>
              <UiButton
                variant="secondary"
                :disabled="busy || !reasons[item.publicationId ?? item.id]?.trim()"
                @click="decide(item, item.status === 'pending' ? 'rejected' : 'withdrawn')"
              >
                {{ t(item.status === "pending" ? "vibe.reject" : "vibe.withdraw") }}
              </UiButton>
            </div>
          </article>
        </UiDisclosure>
      </SkeletonReveal>
      <section v-if="mine.canPurge === true" class="gallery-reviews">
        <h3>{{ t("vibe.withdrawnProjects") }}</h3>
        <UiNotice
          v-if="notice"
          :variant="notice === 'vibe.purgeSuccess' ? 'success' : 'warning'"
          role="status"
        >
          {{ t(notice) }}
        </UiNotice>
        <UiNotice v-if="withdrawnFailed" variant="warning" role="alert">
          {{ t("vibe.withdrawnFailed") }}
        </UiNotice>
        <SkeletonReveal
          v-else
          class="gallery-reviews"
          :loading="loadingWithdrawn"
          :label="t('vibe.loading')"
        >
          <template #skeleton><UiSkeleton :lines="2" width="45%" effect="none" /></template>
          <p v-if="!withdrawn.length">{{ t("vibe.withdrawnEmpty") }}</p>
          <article v-for="item in withdrawn" :key="item.id" class="gallery-review__row">
            <div>
              <h4><bdi>{{ item.name }}</bdi> · {{ item.version }}</h4>
              <p>{{ t("vibe.author") }} · <bdi>{{ item.author }}</bdi></p>
              <p>
                {{ t("vibe.submittedAt") }} ·
                <time :datetime="item.submittedAt">{{
                  dates.format(new Date(item.submittedAt))
                }}</time>
              </p>
            </div>
            <UiButton
              size="sm"
              variant="danger"
              :disabled="busy"
              @click="
                notice = undefined;
                selected = item;
              "
            >
              {{ t("vibe.purge") }}
            </UiButton>
          </article>
        </SkeletonReveal>
      </section>
    </div>
  </UiDisclosure>
  <GalleryPurgeDialog
    v-if="mine.canPurge === true && selected"
    :session="session"
    :item="selected"
    @close="selected = undefined"
    @refresh="afterPurge"
  />
</template>

<style scoped>
.gallery-reviews,
.gallery-review {
  display: grid;
  gap: var(--neoverse-space-3);
  min-inline-size: 0;
  overflow-wrap: anywhere;
}
.gallery-review__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--neoverse-space-2);
}
</style>
