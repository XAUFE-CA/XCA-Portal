<script setup lang="ts">
import { UiBadge, UiButton, UiDisclosure, UiNotice, UiSkeleton } from "@neoverse-ui/vue";
import { onMounted, reactive, ref, shallowRef } from "vue";
import SkeletonReveal from "~/components/site/SkeletonReveal.vue";
import {
  type Decision,
  type GalleryProject,
  type GallerySession,
  galleryProjects,
} from "./gallery";
import ProjectField from "./ProjectField.vue";
import ProjectPublication from "./ProjectPublication.vue";
import ProjectTags from "./ProjectTags.vue";
import ProjectThumbnail from "./ProjectThumbnail.vue";

const props = defineProps<{ labels: ReadonlyMap<string, string>; session: GallerySession }>();
const emit = defineEmits<{ refresh: [] }>();
const { t } = useSiteLocale();
const pending = shallowRef<GalleryProject[]>([]);
const published = shallowRef<GalleryProject[]>([]);
const reasons = ref<Record<string, string>>({});
const busy = ref(false);
const loading = ref(true);
const failed = ref(false);
const loaded = reactive(new Set<string>());

function missingCover(item: GalleryProject) {
  return !!(item.thumbnailImage || item.thumbnail) && !loaded.has(item.id);
}

async function refresh() {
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

async function decide(item: GalleryProject, decision: Decision) {
  if (busy.value || (decision === "approved" && missingCover(item))) return;
  const { id } = item;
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
  <UiDisclosure :summary="t('vibe.reviewQueue')">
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
        <UiButton size="sm" variant="secondary" :disabled="busy" @click="refresh">{{
          t("vibe.refresh")
        }}</UiButton>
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
          :key="`${item.id}:${item.status}`"
          :summary="item.name"
        >
          <template #summary>
            <span class="gallery-review__row">
              <span>{{ item.name }}</span>
              <UiBadge :variant="item.status === 'pending' ? 'warning' : 'success'">
                {{ t(`vibe.status.${item.status}`) }}
              </UiBadge>
            </span>
          </template>
          <article class="gallery-review">
            <div class="gallery-review__row">
              <span>{{ t("vibe.author") }} · {{ item.author }}</span>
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
              :model-value="reasons[item.id] ?? ''"
              @update:model-value="reasons[item.id] = $event"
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
                :disabled="busy || !reasons[item.id]?.trim()"
                @click="decide(item, item.status === 'pending' ? 'rejected' : 'withdrawn')"
              >
                {{ t(item.status === "pending" ? "vibe.reject" : "vibe.withdraw") }}
              </UiButton>
            </div>
          </article>
        </UiDisclosure>
      </SkeletonReveal>
    </div>
  </UiDisclosure>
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
