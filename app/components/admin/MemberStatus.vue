<script setup lang="ts">
import { UiBadge } from "@neoverse-ui/vue";
import type { MemberSummary } from "~/features/admin/member-records";

defineProps<{ status: MemberSummary["membership_status"] }>();
const { t } = useSiteLocale();
const tones = {
  active: "success",
  suspended: "warning",
  pending: "info",
  left: "neutral",
  none: "neutral",
} as const;
</script>

<template>
  <UiBadge :variant="tones[status]">{{ t(`adminMembers.status.${status}`) }}</UiBadge>
</template>
