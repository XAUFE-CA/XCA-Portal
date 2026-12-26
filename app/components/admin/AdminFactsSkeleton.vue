<script setup lang="ts">
import { UiSkeleton } from "@neoverse-ui/vue";
</script>

<template>
  <dl class="admin-facts">
    <div v-for="item in 6" :key="item">
      <dt><UiSkeleton width="36%" :lines="1" /></dt>
      <dd><UiSkeleton width="72%" :lines="1" /></dd>
    </div>
  </dl>
</template>
