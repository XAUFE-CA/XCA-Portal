<script setup lang="ts">
import AuthPanel from "~/components/auth/AuthPanel.vue";

const { data: capabilities } = useFetch("/api/v1/auth/passkeys/capabilities", {
  server: false,
  retry: 0,
});
</script>

<template>
  <AuthPanel :capabilities="capabilities ?? undefined" />
</template>
