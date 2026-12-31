<script setup lang="ts">
import {
  UiAction,
  UiBadge,
  UiButton,
  UiCard,
  UiEmptyState,
  UiGrid,
  UiNotice,
  UiProgress,
  UiStack,
  UiStatCard,
  UiStatusIndicator,
} from "@neoverse-ui/vue";
import { onMounted, ref, watch } from "vue";
import { NuxtLink } from "#components";
import AccountReveal from "~/components/account/AccountReveal.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { getMyPassport } from "~/features/activity/api";
import { useActivityCategories } from "~/features/activity/categories";
import {
  activityErrorKey,
  formatDateRange,
  type PassportSummary,
  type RegistrationStatus,
  registrationBadgeVariant,
  statusBadgeVariant,
} from "~/features/activity/types";
import type { MessageKey } from "~/i18n";
import ActivityPassButton from "./ActivityPassButton.vue";
import "./activity.css";

const props = defineProps<{ userId: string }>();
const { locale, t } = useSiteLocale();
const { categoryNames } = useActivityCategories();
const error = ref<MessageKey>();
const passport = ref<PassportSummary>();
let sequence = 0;

async function load() {
  const current = ++sequence;
  passport.value = undefined;
  error.value = undefined;
  const res = await getMyPassport(props.userId);
  if (current !== sequence) return;
  if (res.ok) passport.value = res.data;
  else error.value = activityErrorKey(res.code);
}

function isRegistrationStatus(status: string | null): status is RegistrationStatus {
  return (
    status === "registered" ||
    status === "waitlisted" ||
    status === "cancelled" ||
    status === "rejected"
  );
}
watch(() => props.userId, load);
onMounted(load);
</script>

<template>
  <UiStack as="section" :gap="4" data-testid="account-activity-passport">
    <UiStack as="header" direction="row" align="center" justify="between" wrap="wrap" :gap="3">
      <UiStack :gap="1">
        <h2 class="ui-section-title">
          <SiteIcon name="ticket" aria-hidden="true" />
          {{ t("activity.passport.heading") }}
        </h2>
        <p class="account-panel__hint">{{ t("activity.passport.subtitle") }}</p>
      </UiStack>
      <UiAction :as="NuxtLink" to="/activities" variant="secondary">
        <template #leading><SiteIcon name="activities" aria-hidden="true" /></template>
        {{ t("activity.passport.browse") }}
      </UiAction>
    </UiStack>
    <AccountReveal :loading="!passport && !error" :label="t('activity.loading')" variant="passport">
      <template v-if="error">
        <UiNotice variant="warning" role="alert">{{ t(error) }}</UiNotice>
        <UiStack align="start">
          <UiButton variant="secondary" @click="load">
            <template #leading><SiteIcon name="reload" aria-hidden="true" /></template>
            {{ t("activity.retry") }}
          </UiButton>
        </UiStack>
      </template>
      <template v-else-if="passport">
        <UiGrid responsive-to="container" :columns="{ base: 2, md: 4 }" :gap="3">
          <UiStatCard
            :label="t('activity.passport.registered')"
            :value="passport.total_registered"
          />
          <UiStatCard :label="t('activity.passport.upcoming')" :value="passport.upcoming_count" />
          <UiStatCard :label="t('activity.passport.attended')" :value="passport.total_attended" />
          <UiStatCard :label="t('activity.passport.completed')" :value="passport.total_completed" />
        </UiGrid>
        <UiEmptyState v-if="!passport.items.length" :title="t('activity.passport.empty')">
          <template #icon><SiteIcon name="ticket" aria-hidden="true" /></template>
        </UiEmptyState>
        <UiGrid v-else min-column-width="28rem" :gap="4">
          <UiCard
            v-for="item in passport.items"
            :key="item.activity_id"
            as="article"
            class="account-panel"
            surface="auto"
            data-testid="passport-activity-item"
          >
            <div class="account-passport__row" data-neoverse-material="solid">
              <UiStack :gap="2">
                <UiStack direction="row" align="center" wrap="wrap" :gap="2">
                  <UiStatusIndicator
                    v-if="isRegistrationStatus(item.registration_status)"
                    :status="registrationBadgeVariant(item.registration_status)"
                  >
                    {{ t(`activity.reg.${item.registration_status}`) }}
                  </UiStatusIndicator>
                  <UiBadge v-if="item.waitlist_position" size="sm" variant="warning">
                    {{ t("activity.waitlistPosition", { position: item.waitlist_position }) }}
                  </UiBadge>
                  <UiBadge
                    v-if="item.activity_status !== 'published'"
                    size="sm"
                    :variant="statusBadgeVariant(item.activity_status)"
                  >
                    {{ t(`activity.status.${item.activity_status}`) }}
                  </UiBadge>
                  <span class="account-panel__hint">{{ categoryNames(item.categories) }}</span>
                </UiStack>
                <h3 class="ui-section-title">
                  <SiteIcon name="activities" aria-hidden="true" />
                  <NuxtLink class="ui-hover-link" :to="`/activities/${item.activity_slug}`">
                    {{ item.activity_title }}
                  </NuxtLink>
                </h3>
                <UiStack direction="row" wrap="wrap" :gap="3" class="account-panel__hint">
                  <UiStack direction="row" align="center" :gap="2">
                    <SiteIcon class="passport-icon" name="clock" aria-hidden="true" />
                    <time :datetime="item.starts_at">
                      {{ formatDateRange(item.starts_at, item.ends_at, locale) }}
                    </time>
                  </UiStack>
                  <UiStack
                    v-if="item.format !== 'online' && item.location"
                    direction="row"
                    align="center"
                    :gap="2"
                  >
                    <SiteIcon class="passport-icon" name="location" aria-hidden="true" />
                    <span>{{ item.location }}</span>
                  </UiStack>
                </UiStack>
              </UiStack>
              <ActivityPassButton
                :actor-id="userId"
                :activity-id="item.activity_id"
                test-id="passport-open-pass-btn"
              />
            </div>
            <UiProgress
              v-if="
                !item.waitlist_position &&
                item.required_count > 0 &&
                (item.completed_count || item.registration_status === 'registered')
              "
              size="sm"
              data-neoverse-material="solid"
              :tone="item.completed ? 'success' : 'accent'"
              :value="item.completed_count"
              :max="item.required_count"
              :label="
                item.completed
                  ? t('activity.pass.completed')
                  : t('activity.pass.inProgress', {
                      done: item.completed_count,
                      total: item.required_count,
                    })
              "
            />
          </UiCard>
        </UiGrid>
      </template>
    </AccountReveal>
  </UiStack>
</template>

<style scoped>
.passport-icon {
  flex: none;
  inline-size: var(--neoverse-icon-size-md);
  block-size: var(--neoverse-icon-size-md);
}
</style>
