<script setup lang="ts">
import { UiButton, UiCard, UiNotice, UiSkeleton } from "@neoverse-ui/vue";
import AccountReveal from "~/components/account/AccountReveal.vue";
import AdminFactsSkeleton from "~/components/admin/AdminFactsSkeleton.vue";
import { useSiteLocale } from "~/composables/useSiteLocale";
import type { ReadState } from "~/features/admin/query";

defineProps<{ state: ReadState; variant: "table" | "details" }>();
const emit = defineEmits<{ refresh: [] }>();
const { t } = useSiteLocale();
</script>

<template>
  <AccountReveal
    v-if="state !== 'idle'"
    :loading="state === 'loading'"
    :label="t('adminMembers.loading')"
    :variant="variant"
  >
    <template v-if="variant === 'details'" #skeleton>
      <UiCard surface="auto" class="admin-panel admin-stack">
        <h2><UiSkeleton width="38%" :lines="1" /></h2>
        <AdminFactsSkeleton />
        <UiSkeleton variant="rect" width="6rem" height="var(--neoverse-button-height-md)" />
      </UiCard>
    </template>
    <div v-if="state === 'error' || state === 'denied'" class="admin-stack">
      <UiNotice variant="warning" role="status">{{
        t(state === "denied" ? "adminMembers.readDenied" : "adminMembers.readError")
      }}</UiNotice>
      <div class="admin-actions">
        <UiButton type="button" variant="secondary" @click="emit('refresh')">{{
          t("adminMembers.retryRead")
        }}</UiButton>
      </div>
    </div>
    <slot v-else />
  </AccountReveal>
</template>
