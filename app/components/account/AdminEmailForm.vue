<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import ManagementEmailForm from "~/components/account/ManagementEmailForm.vue";
import { getAuthClient } from "~/features/auth/session/client";

defineProps<{ disabled?: boolean }>();
const emit = defineEmits<{ verified: []; cancel: [] }>();
const auth = getAuthClient();
const owner = auth.getSnapshot().identity?.user_id;
const resendAt = ref(0);
let unsubscribe: (() => void) | undefined;

function cancel() {
  emit("cancel");
}

function current() {
  const session = auth.getSnapshot();
  return (
    owner &&
    session.status === "authenticated" &&
    !session.needsReconciliation &&
    session.identity?.user_id === owner
  );
}

onMounted(() => {
  if (!current()) return cancel();
  unsubscribe = auth.subscribe(() => {
    if (!current()) cancel();
  });
  window.addEventListener("pagehide", cancel);
});
onBeforeUnmount(() => {
  unsubscribe?.();
  window.removeEventListener("pagehide", cancel);
});
</script>

<template>
  <ManagementEmailForm
    v-if="owner"
    v-model:resend-at="resendAt"
    purpose="admin"
    :user-id="owner"
    hint="oauth.emailHint"
    :disabled="!!disabled"
    @cancel="cancel"
    @verified="current() && emit('verified')"
  />
</template>
