<script setup lang="ts">
import { UiBadge } from "@neoverse-ui/vue";
import { useSiteLocale } from "~/composables/useSiteLocale";
import type { Invitation } from "~/features/admin/invitation-records";

defineProps<{ status: Invitation["status"] }>();
const { t } = useSiteLocale();
const tones = { active: "info", used: "success", expired: "neutral", revoked: "warning" } as const;
</script>

<template>
  <UiBadge :variant="tones[status]" size="sm">{{ t(`adminInvitations.status.${status}`) }}</UiBadge>
</template>
