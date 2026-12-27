<script setup lang="ts">
import { UiCard, UiProgress } from "@neoverse-ui/vue";
import { computed } from "vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { type ActivityPass, formatDateTime } from "~/features/activity/types";
import ActivityPassFace from "./ActivityPassFace.vue";
import "./activity-pass.css";
import "./activity-pass-layouts.css";

const props = defineProps<{ pass: ActivityPass; cover?: string }>();
const { locale, t } = useSiteLocale();
// Preset codes are stable even when a host renames a category in either language.
// 主办方修改任一语言的分类名称时，预设代码仍保持不变。
const layouts = ["workshop", "tech_talk", "competition", "club_meeting", "joint_event"];
const layout = computed(
  () => props.pass.categories.find((code) => layouts.includes(code)) ?? "landscape",
);
</script>

<template>
  <UiCard as="article" class="activity-pass" surface="auto" data-testid="activity-pass-card">
    <div class="pass-sheet" :data-layout="layout">
      <ActivityPassFace :pass="pass" :cover="cover" :motif="layout" />

      <dl class="pass-holder">
        <div class="pass-person">
          <dt>{{ t("activity.pass.participant") }}</dt>
          <dd>
            <strong><bdi>{{ pass.display_name }}</bdi></strong>
            <bdi v-if="pass.login_name && pass.login_name !== pass.display_name" class="pass-handle"
              >@{{ pass.login_name }}</bdi
            >
          </dd>
        </div>
        <div class="pass-first">
          <dt>{{ t("activity.pass.firstCheckIn") }}</dt>
          <dd>
            <time v-if="pass.first_checked_in_at" :datetime="pass.first_checked_in_at">{{
              formatDateTime(pass.first_checked_in_at, locale)
            }}</time>
            <span v-else>{{ t("activity.pass.notCheckedIn") }}</span>
          </dd>
        </div>
      </dl>

      <div class="pass-progress" :data-complete="pass.required_count > 0 && pass.completed">
        <template v-if="pass.required_count">
          <strong>{{
            t(pass.completed ? "activity.pass.completed" : "activity.pass.required")
          }}</strong>
          <div class="pass-count">
            <UiProgress
              v-if="pass.required_count > 1"
              size="sm"
              :tone="pass.completed ? 'success' : 'accent'"
              :aria-label="t('activity.pass.required')"
              :value="pass.completed_count"
              :max="pass.required_count"
            />
            <span>{{ pass.completed_count }} / {{ pass.required_count }}</span>
          </div>
        </template>
        <strong v-else>{{ t("activity.pass.noRequired") }}</strong>
      </div>

      <ol v-if="pass.checkpoints.length" class="pass-marks">
        <li
          v-for="cp in pass.checkpoints"
          :key="cp.checkpoint_id"
          :data-mark="cp.status"
          data-testid="activity-pass-checkpoint"
        >
          <strong class="pass-stop">{{ cp.title }}</strong>
          <span class="pass-state">
            {{ t(`activity.mark.${cp.status}`)
            }}<template v-if="cp.is_late"> · {{ t("activity.pass.late") }}</template>
          </span>
          <div class="pass-evidence">
            <span v-if="!cp.title.includes(t(`activity.checkpoint.${cp.kind}`))">{{
              t(`activity.checkpoint.${cp.kind}`)
            }}</span>
            <span v-if="!cp.required">{{ t("activity.checkpoint.optional") }}</span>
            <span v-if="cp.verification_method">{{
              t(`activity.method.${cp.verification_method}`)
            }}</span>
            <time
              v-if="
                cp.checked_in_at &&
                (pass.checkpoints.length > 1 || cp.checked_in_at !== pass.first_checked_in_at)
              "
              :datetime="cp.checked_in_at"
              >{{
                formatDateTime(cp.checked_in_at, locale)
              }}</time
            >
          </div>
        </li>
      </ol>
      <footer class="pass-notice">
        <SiteIcon name="security" aria-hidden="true" />
        {{ t("activity.pass.notice") }}
      </footer>
    </div>
  </UiCard>
</template>
