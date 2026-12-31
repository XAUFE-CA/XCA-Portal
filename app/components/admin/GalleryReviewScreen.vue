<script setup lang="ts">
import {
  UiAction,
  UiBadge,
  UiButton,
  UiCard,
  UiEmptyState,
  UiGrid,
  UiIconButton,
  UiNotice,
  UiSearchBox,
  UiStack,
  UiTable,
  UiTabs,
} from "@neoverse-ui/vue";
import { computed, nextTick, ref, shallowRef, useId, useTemplateRef, watch } from "vue";
import { NuxtLink } from "#components";
import AccountReveal from "~/components/account/AccountReveal.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { useAdmin } from "~/features/admin/context";
import { galleryPaths, type PurgeCandidate } from "~/features/admin/gallery-review";
import { useAdminQuery } from "~/features/admin/query";
import type { GalleryProject } from "~/features/vibe-hall/gallery";
import { categoryOptions, normalizeSearch } from "~/features/vibe-hall/projects";
import { useVibeContent } from "~/features/vibe-hall/useVibeContent";
import type { MessageKey } from "~/i18n";
import GalleryPurgeDialog from "./GalleryPurgeDialog.vue";
import GalleryReviewDetail from "./GalleryReviewDetail.vue";

type Section = keyof typeof galleryPaths;
type Row = GalleryProject | PurgeCandidate;
const admin = useAdmin();
const owner = admin.actor.value;
const allowed = computed(() => admin.actor.value === owner && admin.can("gallery.review"));
const canPurge = computed(() => allowed.value && admin.can("gallery.purge"));
const { t, locale } = useSiteLocale();
const { data: catalogue } = useVibeContent();
const labels = computed(() => {
  const options = categoryOptions(catalogue.value?.catalogue.categories ?? [], locale.value);
  return new Map(options.map(({ value, label }) => [value, label]));
});
const dates = computed(
  () => new Intl.DateTimeFormat(locale.value, { dateStyle: "medium", timeStyle: "short" }),
);
const panelId = useId();
const panel = useTemplateRef<HTMLElement>("panel");
const section = ref<Section>("pending");
const route = useRoute();
const router = useRouter();
const id = computed(() => route.query.id);
watch(
  () => route.query,
  (query) => {
    if (query.id !== undefined)
      section.value = query.status === "approved" ? "approved" : "pending";
  },
  { immediate: true },
);
const tabs = computed(() =>
  (["pending", "approved", "withdrawn"] as const)
    .filter((value) => value !== "withdrawn" || canPurge.value)
    .map((value) => ({ id: `${panelId}-${value}`, value, label: t(`vibe.status.${value}`) })),
);
const { data, state, refresh } = useAdminQuery<Row[]>(() => {
  if (!allowed.value || (section.value === "withdrawn" && !canPurge.value)) return;
  return galleryPaths[section.value];
});
const search = ref("");
const results = computed(() => {
  const rows = data.value ?? [];
  const term = normalizeSearch(search.value);
  if (!term) return rows;
  return rows.filter((item) =>
    [item.name, item.author, item.version].some((field) => normalizeSearch(field).includes(term)),
  );
});
const selected = computed(() => {
  const target = id.value;
  if (typeof target !== "string") return;
  return data.value?.find(
    (row): row is GalleryProject => isProject(row) && (row.publicationId ?? row.id) === target,
  );
});
const deleting = shallowRef<PurgeCandidate>();
const notice = ref<MessageKey>();
const success = computed(() =>
  [
    "galleryReview.approved",
    "galleryReview.rejected",
    "galleryReview.withdrawn",
    "vibe.purgeSuccess",
  ].includes(notice.value ?? ""),
);
const action = computed(() =>
  t(section.value === "pending" ? "galleryReview.review" : "galleryReview.view"),
);

function isProject(item: Row): item is GalleryProject {
  return "status" in item;
}

watch(section, () => {
  search.value = "";
  notice.value = undefined;
});
watch(data, () => {
  deleting.value = undefined;
});
watch(id, async (current, previous) => {
  if (current !== undefined) {
    notice.value = undefined;
  } else if (typeof previous === "string" && !notice.value) {
    await nextTick();
    document.getElementById(`${panelId}-review-${previous}`)?.focus();
  }
});

async function reload(message?: MessageKey) {
  notice.value = message;
  deleting.value = undefined;
  if (message && id.value !== undefined) await router.replace("/admin/gallery-reviews");
  await refresh();
  if (message) panel.value?.focus();
}
</script>

<template>
  <UiCard
    v-if="allowed && id !== undefined"
    as="section"
    class="admin-panel admin-stack"
    surface="auto"
  >
    <NuxtLink class="admin-back ui-hover-link" to="/admin/gallery-reviews" replace no-prefetch>
      <SiteIcon name="chevron" aria-hidden="true" />
      {{ t("galleryReview.back") }}
    </NuxtLink>
    <AccountReveal :loading="state === 'loading'" :label="t('vibe.loading')" variant="details">
      <GalleryReviewDetail
        v-if="selected"
        :key="selected.id"
        :item="selected"
        :labels="labels"
        :submitted="dates.format(new Date(selected.submittedAt))"
        @refresh="reload"
      />
      <UiNotice v-else-if="state === 'ready'" role="status" variant="warning">
        {{ t("galleryReview.notFound") }}
      </UiNotice>
      <UiNotice v-else role="alert" variant="warning">
        {{ t(state === "denied" ? "admin.denied" : "galleryReview.loadFailed") }}
        <UiButton variant="ghost" size="sm" @click="refresh()">{{ t("vibe.retry") }}</UiButton>
      </UiNotice>
    </AccountReveal>
  </UiCard>
  <UiCard v-else-if="allowed" as="section" class="admin-panel admin-stack" surface="auto">
    <UiGrid :columns="{ base: 1, md: 2 }" responsive-to="container" align="center" :gap="3">
      <UiTabs
        v-model="section"
        :options="tabs"
        variant="pill"
        stretch
        :panel-id="panelId"
        v-bind="{ ariaLabel: t('galleryReview.status') }"
      />
      <UiStack direction="row" align="center" :gap="2">
        <UiSearchBox
          v-model="search"
          class="review-search"
          autocomplete="off"
          :aria-label="t('galleryReview.search')"
          :placeholder="t('galleryReview.search')"
          :clear-label="t('vibe.clearSearch')"
        />
        <UiIconButton
          :label="t('vibe.refresh')"
          :title="t('vibe.refresh')"
          variant="ghost"
          :disabled="state === 'loading'"
          @click="reload()"
        >
          <SiteIcon name="reload" />
        </UiIconButton>
      </UiStack>
    </UiGrid>
    <div
      :id="panelId"
      ref="panel"
      role="tabpanel"
      tabindex="-1"
      :aria-labelledby="`${panelId}-${section}`"
      class="admin-stack"
    >
      <UiNotice v-if="notice" :variant="success ? 'success' : 'warning'" role="status">
        {{ t(notice) }}
      </UiNotice>
      <AccountReveal
        :loading="state === 'loading'"
        :label="t('vibe.loading')"
        variant="table"
        :columns="section === 'withdrawn' ? 4 : 5"
        action
      >
        <UiNotice v-if="state === 'error' || state === 'denied'" role="alert" variant="warning">
          {{ t(state === "denied" ? "admin.denied" : "galleryReview.loadFailed") }}
          <UiButton variant="ghost" size="sm" @click="reload()">{{ t("vibe.retry") }}</UiButton>
        </UiNotice>
        <UiEmptyState
          v-else-if="!results.length"
          role="status"
          :title="t(search.trim() ? 'vibe.empty' : `galleryReview.empty.${section}`)"
        >
          <template #icon><SiteIcon name="galleryReviews" aria-hidden="true" /></template>
          <template v-if="search.trim()" #action>
            <UiButton variant="secondary" @click="search = ''">{{
              t("vibe.clearSearch")
            }}</UiButton>
          </template>
        </UiEmptyState>
        <template v-else>
          <UiNotice v-if="section === 'withdrawn'" variant="warning">
            {{ t("galleryReview.withdrawnHint") }}
          </UiNotice>
          <UiTable
            stacked
            glass-nesting="inherit"
            class="admin-table"
            :aria-label="t('galleryReview.queue')"
            :caption="t('galleryReview.count', { count: results.length })"
          >
            <thead>
              <tr>
                <th scope="col">{{ t("vibe.name") }}</th>
                <th scope="col">{{ t("vibe.author") }}</th>
                <th v-if="section !== 'withdrawn'" scope="col">{{ t("vibe.primaryCategory") }}</th>
                <th scope="col">{{ t("vibe.version") }}</th>
                <th scope="col">{{ t("galleryReview.submittedAt") }}</th>
                <th scope="col">{{ t("galleryReview.action") }}</th>
              </tr>
            </thead>
            <tbody data-neoverse-material="solid">
              <tr v-for="item in results" :key="item.id">
                <td :data-label="t('vibe.name')">
                  <UiStack direction="row" align="center" wrap="wrap" :gap="2">
                    <strong><bdi>{{ item.name }}</bdi></strong>
                    <UiBadge v-if="isProject(item) && item.previous" variant="info" size="sm">
                      {{ t("vibe.revision") }}
                    </UiBadge>
                  </UiStack>
                </td>
                <td :data-label="t('vibe.author')">
                  <bdi>{{ item.author || t("vibe.memberAuthor") }}</bdi>
                </td>
                <td v-if="isProject(item)" :data-label="t('vibe.primaryCategory')">
                  {{ labels.get(item.category) ?? item.category }}
                </td>
                <td :data-label="t('vibe.version')"><bdi>{{ item.version }}</bdi></td>
                <td :data-label="t('galleryReview.submittedAt')">
                  <time :datetime="item.submittedAt">{{
                    dates.format(new Date(item.submittedAt))
                  }}</time>
                </td>
                <td data-table-action>
                  <UiAction
                    v-if="isProject(item)"
                    :id="`${panelId}-review-${item.publicationId ?? item.id}`"
                    :as="NuxtLink"
                    :to="{ query: { status: section, id: item.publicationId ?? item.id } }"
                    :prefetch="false"
                    size="sm"
                    variant="secondary"
                    :aria-label="`${action} ${item.name}`"
                  >
                    {{ action }}
                  </UiAction>
                  <UiButton
                    v-else-if="canPurge"
                    size="sm"
                    variant="danger"
                    aria-haspopup="dialog"
                    @click="deleting = item"
                  >
                    {{ t("vibe.purge") }}
                  </UiButton>
                </td>
              </tr>
            </tbody>
          </UiTable>
        </template>
      </AccountReveal>
    </div>
    <GalleryPurgeDialog
      v-if="deleting && canPurge"
      :item="deleting"
      @close="deleting = undefined"
      @refresh="reload"
    />
  </UiCard>
</template>

<style scoped>
.review-search {
  flex: 1;
}
@container ui-table (width <= 48rem) {
  /* The stacked body owns the visible corners; the caption stays outside the clip.
     堆叠时由表体统一裁切圆角，表格标题留在裁切范围外。 */
  tbody {
    overflow: clip;
    border-radius: inherit;
    corner-shape: inherit;
  }
  td {
    border-radius: 0;
  }
}
</style>
