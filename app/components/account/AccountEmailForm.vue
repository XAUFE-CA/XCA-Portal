<script setup lang="ts">
import { UiButton, UiDivider, UiField, UiGrid, UiInput, UiStack } from "@neoverse-ui/vue";
import { computed, ref, watch } from "vue";
import AccountEditPanel from "~/components/account/AccountEditPanel.vue";
import SiteIcon from "~/components/site/SiteIcon.vue";
import { normalizedEmail } from "~/features/account/profile";
import type { AccountController } from "~/features/account/use-account";

const props = defineProps<{ account: AccountController; currentEmail: string; busy: boolean }>();
const { t } = useSiteLocale();
const {
  newEmail,
  emailTarget,
  codes,
  conflict,
  notice,
  saving,
  writesReady,
  requestCode,
  save,
  discard,
} = props.account;
const editing = ref(Boolean(newEmail.value));
const blocked = computed(
  () => props.busy || writesReady.value !== true || saving.value || conflict.value,
);
const canSave = computed(() => !blocked.value && Boolean(emailTarget.value) && codes.ready());
const error = computed(() => {
  if (!newEmail.value || emailTarget.value) return;
  return t(
    normalizedEmail(newEmail.value) === props.currentEmail
      ? "accountCenter.sameEmail"
      : "accountCenter.invalidEmail",
  );
});
const targets = computed(() =>
  (["current", "new"] as const).map((target) => ({ target, field: codes.fields[target] })),
);
watch(notice, (value) => {
  if (value === "saved") editing.value = false;
});
function close() {
  discard();
  editing.value = false;
}
</script>

<template>
  <AccountEditPanel
    :account="account"
    :saved-label="t('accountCenter.emailChanged')"
    data-testid="account-email"
  >
    <UiStack direction="row" align="center" justify="between" wrap="wrap" :gap="3">
      <UiStack :gap="1" class="account-email__identity">
        <h2 class="ui-section-title">
          <SiteIcon name="invitations" aria-hidden="true" />
          {{ t("accountCenter.email") }}
        </h2>
        <bdi data-testid="account-current-email">{{ currentEmail }}</bdi>
      </UiStack>
      <UiButton
        v-if="!editing"
        variant="secondary"
        :disabled="blocked"
        data-testid="email-change"
        @click="editing = true"
      >
        {{ t("accountCenter.changeEmail") }}
      </UiButton>
    </UiStack>
    <form v-if="editing" class="account-email__form" novalidate @submit.prevent="canSave && save()">
      <UiDivider decorative />
      <UiField
        v-slot="{ controlAttrs }"
        control-id="profile-email"
        :label="t('accountCenter.newEmail')"
        :description="t('accountCenter.verifyBoth')"
        :validation="error ? 'error' : 'none'"
        :message="error"
        required
      >
        <UiInput
          v-bind="controlAttrs"
          v-model="newEmail"
          type="email"
          data-testid="profile-email"
          autocomplete="off"
          :disabled="blocked"
          :validation="error ? 'error' : 'none'"
        />
      </UiField>
      <UiGrid v-if="!conflict" min-column-width="20rem" align="start" :gap="4">
        <UiField
          v-for="{ target, field } in targets"
          :key="target"
          v-slot="{ controlAttrs }"
          :control-id="`profile-${target}-code`"
          :label="t(target === 'current' ? 'accountCenter.currentCode' : 'accountCenter.newCode')"
          :validation="field.error ? 'error' : 'none'"
          :message="field.error ? t(field.error) : undefined"
          required
        >
          <UiStack direction="row" wrap="wrap" align="center" :gap="2">
            <UiInput
              v-bind="controlAttrs"
              class="account-email__code"
              :data-testid="`profile-${target}-code`"
              autocomplete="one-time-code"
              inputmode="numeric"
              maxlength="6"
              pattern="[0-9]{6}"
              :placeholder="t('accountCenter.codePlaceholder')"
              :model-value="field.code"
              :disabled="blocked || !field.flowId || field.sending"
              @update:model-value="codes.edit(target, $event)"
            />
            <UiButton
              type="button"
              variant="secondary"
              :data-testid="`profile-${target}-send`"
              :loading="field.sending"
              :disabled="blocked || codes.sending || field.cooldown > 0 || !emailTarget"
              @click="requestCode(target)"
            >
              {{
                field.cooldown > 0
                  ? t("account.resendIn", { seconds: field.cooldown })
                  : t(field.flowId ? "accountCenter.resendCode" : "accountCenter.sendCode")
              }}
            </UiButton>
          </UiStack>
          <p v-if="!field.error && field.flowId" class="account-panel__hint" role="status">
            {{ t("accountCenter.codeSent") }}
          </p>
        </UiField>
      </UiGrid>
      <div class="account-actions" data-neoverse-locale-group>
        <UiButton type="submit" :disabled="!canSave" :loading="saving" data-testid="email-save">
          {{
            codes.save.cooldown
              ? t("accountCenter.retrySave", { seconds: codes.save.cooldown })
              : t("accountCenter.confirmEmail")
          }}
        </UiButton>
        <UiButton type="button" variant="ghost" :disabled="saving || conflict" @click="close">
          {{ t("interaction.cancel") }}
        </UiButton>
      </div>
    </form>
  </AccountEditPanel>
</template>

<style scoped>
.account-email__identity {
  overflow-wrap: anywhere;
}
.account-email__form {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--neoverse-space-4);
}
.account-email__code {
  flex: 1 1 10rem;
  min-inline-size: 0;
}
</style>
