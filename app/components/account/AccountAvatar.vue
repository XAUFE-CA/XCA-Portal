<script setup lang="ts">
import { UiAvatar } from "@neoverse-ui/vue";

defineProps<{ name: string }>();
</script>

<template>
  <span class="account-avatar">
    <UiAvatar :name="name" shape="circle" size="lg" />
  </span>
</template>
