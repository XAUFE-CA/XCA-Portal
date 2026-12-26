<script setup lang="ts">
import {
  UiAction,
  UiBadge,
  UiButton,
  UiCard,
  UiNotice,
  UiSegmentedControl,
  UiSelect,
} from "@neoverse-ui/vue";
import { computed, onBeforeUnmount, ref } from "vue";
import { NuxtLink } from "#components";
import SiteIcon from "~/components/site/SiteIcon.vue";
import SkeletonReveal from "~/components/site/SkeletonReveal.vue";
import {
  cancelActivityRegistration,
  getPublicActivity,
  registerForActivity,
} from "~/features/activity/api";
import { type ActivityDetail, activityErrorKey } from "~/features/activity/types";
import { useActivityViewer } from "~/features/activity/viewer";
import { ContextMenuHost, useCoverMenu } from "~/features/context-menu";
import type { MessageKey } from "~/i18n";
import ActivityCover from "./ActivityCover.vue";
import ActivityDetailSkeleton from "./ActivityDetailSkeleton.vue";
import ActivityInfo from "./ActivityInfo.vue";
import ActivityMarkdown from "./ActivityMarkdown.vue";
import ActivityParticipation from "./ActivityParticipation.vue";
import ActivityResourceList from "./ActivityResourceList.vue";
import ActivitySpeakerList from "./ActivitySpeakerList.vue";
import "./activity.css";
import "./activity-detail.css";

const props = defineProps<{ slug: string }>();
const { t } = useSiteLocale();
const menu = useCoverMenu("activity");
const loading = ref(true);
const failure = ref<MessageKey>();
const detail = ref<ActivityDetail>();
const activeTab = ref("overview");
const busy = ref(false);
const error = ref<MessageKey>();
let sequence = 0;
const actorId = useActivityViewer(() => {
  detail.value = undefined;
  busy.value = false;
  error.value = undefined;
  void load();
});

const tabs = computed(() => [
  { value: "overview", label: t("activity.tabOverview") },
  { value: "agenda", label: t("activity.tabAgenda") },
  { value: "checkpoints", label: t("activity.tabCheckpoints") },
  { value: "recap", label: t("activity.tabRecap") },
]);
const checked = computed(
  () =>
    new Set(
      detail.value?.my_checkpoints
        .filter((mark) => mark.status === "valid")
        .map((mark) => mark.checkpoint_id),
    ),
);

async function load() {
  const current = ++sequence;
  loading.value = true;
  const res = await getPublicActivity(props.slug);
  if (current !== sequence) return;
  loading.value = false;
  if (res.ok) {
    detail.value = res.data;
    failure.value = undefined;
  } else {
    failure.value = res.status === 404 ? "activity.notFound" : activityErrorKey(res.code);
  }
}

async function changeRegistration(cancel: boolean) {
  if (!detail.value || !actorId.value || busy.value) return;
  busy.value = true;
  error.value = undefined;
  const current = sequence;
  const change = cancel ? cancelActivityRegistration : registerForActivity;
  const res = await change(detail.value.id, actorId.value);
  if (current !== sequence) return;
  busy.value = false;
  if (!res.ok) error.value = activityErrorKey(res.code, cancel ? "withdraw" : "register");
  await load();
}

onBeforeUnmount(() => {
  sequence++;
});
</script>

<template>
  <div
    :ref="menu.regionRef"
    class="activity-page activity-public activity-detail"
    data-testid="activity-detail"
  >
    <ContextMenuHost :menu="menu" />
    <UiAction :as="NuxtLink" class="activity-back" to="/activities" variant="ghost" size="sm">
      <template #leading><SiteIcon name="arrow" aria-hidden="true" /></template>
      {{ t("activity.backToCenter") }}
    </UiAction>
    <SkeletonReveal
      class="activity-detail-content"
      :loading="loading"
      :label="t('activity.loading')"
    >
      <template #skeleton>
        <ActivityDetailSkeleton :detail="detail" />
      </template>
      <UiCard v-if="failure" class="activity-panel" surface="auto">
        <UiNotice variant="warning">{{ t(failure) }}</UiNotice>
        <div><UiButton variant="secondary" @click="load">{{ t("activity.retry") }}</UiButton></div>
      </UiCard>
      <template v-else-if="detail">
        <UiCard as="header" class="activity-panel activity-detail-feature" surface="auto">
          <ActivityCover :activity="detail" />
          <ActivityInfo :item="detail" variant="detail">
            <p v-if="detail.summary && detail.description_md">{{ detail.summary }}</p>
          </ActivityInfo>
        </UiCard>
        <div class="activity-detail-grid">
          <ActivityParticipation
            :detail="detail"
            :actor-id="actorId"
            :busy="busy"
            :error="error"
            @change="changeRegistration"
            @refresh="load"
          />
          <UiCard class="activity-panel activity-detail-reading" surface="auto">
            <div class="activity-tabs">
              <UiSegmentedControl
                v-model="activeTab"
                surface="auto"
                shape="rounded"
                :options="tabs"
                :aria-label="t('activity.viewLabel')"
              />
            </div>
            <div class="activity-detail-picker">
              <UiSelect v-model="activeTab" :options="tabs" :aria-label="t('activity.viewLabel')" />
            </div>
            <div :key="activeTab" class="activity-stack activity-arrive">
              <template v-if="activeTab === 'overview'">
                <ActivityMarkdown v-if="detail.description_md" :content="detail.description_md" />
                <p v-else>{{ detail.summary || t("activity.noDescription") }}</p>
                <section v-if="detail.speakers.length" class="activity-section">
                  <h2>{{ t("activity.speakers") }}</h2>
                  <ActivitySpeakerList :speakers="detail.speakers" />
                </section>
              </template>
              <template v-else-if="activeTab === 'agenda'">
                <div v-if="detail.agenda.length" class="activity-agenda-list">
                  <div v-for="(item, idx) in detail.agenda" :key="idx" class="activity-agenda-row">
                    <span class="activity-agenda-time">{{ item.time }}</span>
                    <div class="activity-heading">
                      <div class="activity-inline-actions">
                        <strong>{{ item.title }}</strong>
                        <UiBadge v-if="item.speaker" size="sm" variant="neutral">{{
                          item.speaker
                        }}</UiBadge>
                      </div>
                      <p v-if="item.description" class="activity-muted">{{ item.description }}</p>
                    </div>
                  </div>
                </div>
                <p v-else class="activity-muted">{{ t("activity.noAgenda") }}</p>
              </template>
              <template v-else-if="activeTab === 'checkpoints'">
                <p v-if="!detail.checkpoints.length" class="activity-muted">
                  {{ t("activity.noCheckpoints") }}
                </p>
                <div v-for="cp in detail.checkpoints" :key="cp.id" class="activity-section">
                  <div class="activity-toolbar">
                    <strong>{{ cp.title }}</strong>
                    <span v-if="checked.has(cp.id)" class="activity-accent">{{
                      t("activity.mark.valid")
                    }}</span>
                    <UiAction
                      v-else-if="cp.session_status === 'open' && detail.status === 'published'"
                      :as="NuxtLink"
                      :to="{
                        path: `/activities/${detail.slug}/checkin`,
                        query: { checkpoint: cp.id },
                      }"
                      variant="secondary"
                      size="sm"
                      >{{
                        t("activity.enterPulse")
                      }}</UiAction
                    >
                    <span v-else class="activity-muted">{{
                      t(`activity.console.session.${cp.session_status ?? "closed"}`)
                    }}</span>
                  </div>
                  <div class="activity-meta">
                    <span>{{ t(`activity.checkpoint.${cp.kind}`) }}</span>
                    <span>{{
                      t(
                        cp.required_for_completion
                          ? "activity.checkpoint.required"
                          : "activity.checkpoint.optional",
                      )
                    }}</span>
                    <span v-if="cp.require_registration">{{
                      t("activity.checkpoint.registration")
                    }}</span>
                    <span v-if="cp.require_passkey">{{ t("activity.checkpoint.passkey") }}</span>
                  </div>
                </div>
              </template>
              <template v-else>
                <section v-if="detail.resources.length" class="activity-section">
                  <h2>{{ t("activity.resources") }}</h2>
                  <ActivityResourceList :items="detail.resources" />
                </section>
                <section v-if="detail.recap_md" class="activity-section">
                  <h2>{{ t("activity.recap") }}</h2>
                  <ActivityMarkdown :content="detail.recap_md" />
                </section>
                <p v-if="!detail.resources.length && !detail.recap_md" class="activity-muted">
                  {{ t("activity.noResources") }}
                </p>
              </template>
            </div>
          </UiCard>
        </div>
      </template>
    </SkeletonReveal>
  </div>
</template>
