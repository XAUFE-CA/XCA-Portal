<script setup lang="ts">
import {
  UiBadge,
  UiCard,
  UiDetailList,
  UiDivider,
  UiEmptyState,
  UiNotice,
  UiTag,
} from "@neoverse-ui/vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import type { AccountOverview } from "~/features/account/client";

defineProps<{ membership: AccountOverview["membership"]; overview?: boolean }>();
const { locale, t } = useSiteLocale();
function format(value: string) {
  return new Intl.DateTimeFormat(locale.value, { dateStyle: "medium" }).format(new Date(value));
}
</script>

<template>
  <UiCard
    as="section"
    surface="auto"
    class="account-panel"
    :data-testid="overview ? undefined : 'account-membership'"
  >
    <template v-if="overview">
      <h2 class="ui-section-title">
        <SiteIcon name="organization" />{{ t("accountCenter.organization") }}
      </h2>
      <UiDivider decorative />
    </template>
    <UiNotice v-else variant="info">{{ t("accountCenter.organizationHint") }}</UiNotice>
    <template v-if="membership">
      <UiDetailList :variant="overview ? 'rows' : 'grid'">
        <div>
          <dt>{{ t("accountCenter.membershipStatus") }}</dt>
          <dd>
            <UiBadge :variant="membership.status === 'active' ? 'success' : 'warning'">{{
              t(`accountCenter.${membership.status}`)
            }}</UiBadge>
          </dd>
        </div>
        <div v-if="membership.joined_at">
          <dt>{{ t("accountCenter.joined") }}</dt>
          <dd><time :datetime="membership.joined_at">{{ format(membership.joined_at) }}</time></dd>
        </div>
        <div>
          <dt>{{ t("accountCenter.departments") }}</dt>
          <dd>
            <ul v-if="membership.departments.length" class="account-tags">
              <li v-for="department in membership.departments" :key="department.slug">
                <UiTag variant="info" size="sm">
                  {{ locale === "zh-CN" ? department.name_zh : department.name_en }}
                </UiTag>
              </li>
            </ul>
            <span v-else>{{ t("accountCenter.departmentsNone") }}</span>
          </dd>
        </div>
      </UiDetailList>
    </template>
    <UiEmptyState v-else variant="compact" :title="t('accountCenter.organizationNone')" />
  </UiCard>
</template>
