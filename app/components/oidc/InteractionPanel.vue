<script setup lang="ts">
import {
  UiAction,
  UiButton,
  UiCard,
  UiField,
  UiInput,
  UiNotice,
  UiSpinner,
  UiTag,
} from "@neoverse-ui/vue";
import { computed, watch } from "vue";
import { NuxtLink } from "#components";
import { SITE } from "~/config/site";
import type { InteractionKind } from "~/features/oidc/interaction";
import { useInteraction } from "~/features/oidc/use-interaction";

const { kind } = defineProps<{ kind: InteractionKind }>();
const { t } = useSiteLocale();
const { view, refresh, submit, writesReady, reauth, prove } = useInteraction(kind);
const { awaitingCode, code, validCode, pending, resendIn, retryIn, notice } = reauth;
const proofDisabled = computed(
  () => !writesReady.value || Boolean(pending.value) || retryIn.value > 0,
);
watch(
  pending,
  (next, previous) => {
    if (
      !next &&
      awaitingCode.value &&
      (previous === "request" || (previous === "verify" && notice.value))
    )
      document.getElementById("oidc-code")?.focus();
  },
  { flush: "post" },
);
const title = computed(() => {
  if (kind === "logout") return t("oidc.logoutTitle");
  if (typeof view.value !== "string" && view.value.status === "reauth")
    return t("oidc.reauthTitle");
  return t("oidc.consentTitle");
});
useSeoMeta({ title, robots: "noindex,nofollow" });
</script>

<template>
  <section class="page-container oidc-page" aria-labelledby="oidc-title">
    <UiCard
      class="oidc-panel"
      surface="auto"
      data-testid="oidc-panel"
      :data-status="typeof view === 'string' ? view : view.status"
    >
      <h1 id="oidc-title">{{ title }}</h1>
      <template v-if="typeof view !== 'string'">
        <dl class="oidc-details">
          <div>
            <dt>{{ t("oidc.application") }}</dt>
            <dd>
              <strong><bdi>{{ view.name }}</bdi></strong>
              <bdi class="oidc-secondary">{{ view.client_id }}</bdi>
            </dd>
            <dd v-if="view.description" class="oidc-secondary">
              <bdi>{{ view.description }}</bdi>
            </dd>
          </div>
          <div>
            <dt>{{ t("oidc.account") }}</dt>
            <dd>
              <strong><bdi>{{ view.user }}</bdi></strong>
            </dd>
          </div>
        </dl>
        <section v-if="view.status !== 'logout'" aria-labelledby="oidc-scopes">
          <h2 id="oidc-scopes">{{ t("oidc.scopes") }}</h2>
          <ul class="oidc-scopes">
            <li v-for="scope in view.scopes" :key="scope">
              <UiTag variant="info" size="sm">{{ scope }}</UiTag>
              <span>{{ t(`oidc.scope.${scope}`) }}</span>
            </li>
          </ul>
        </section>
        <p class="oidc-secondary">{{ t(`oidc.${view.status}Hint`) }}</p>
        <p v-if="view.status === 'consent'" class="oidc-legal">
          {{ t("oidc.legalLead") }}
          <NuxtLink class="ui-hover-link" :to="SITE.links.privacy">{{
            t("footer.legalPrivacy")
          }}</NuxtLink>
          <span aria-hidden="true">·</span>
          <NuxtLink class="ui-hover-link" :to="SITE.links.terms">{{
            t("footer.legalTerms")
          }}</NuxtLink>
        </p>
        <UiNotice v-if="writesReady === false" variant="warning" role="status">
          {{ t("oidc.blocked") }}
        </UiNotice>
        <div class="oidc-actions" data-neoverse-locale-group>
          <UiButton
            variant="secondary"
            data-testid="oidc-deny"
            :disabled="!writesReady"
            @click="submit(false)"
          >
            {{ t(view.status === "logout" ? "oidc.stay" : "oidc.deny") }}
          </UiButton>
          <template v-if="view.status === 'reauth'">
            <UiButton
              data-testid="oidc-reauth"
              :disabled="proofDisabled"
              :loading="pending === 'passkey'"
              @click="prove('passkey')"
            >
              {{ t("oidc.reauth") }}
            </UiButton>
            <UiButton
              data-testid="oidc-reauth-otp"
              variant="secondary"
              :disabled="proofDisabled || resendIn > 0"
              :loading="pending === 'request'"
              @click="prove('request')"
            >
              {{ resendIn ? t("account.resendIn", { seconds: resendIn }) : t("oidc.requestCode") }}
            </UiButton>
          </template>
          <UiButton
            v-else
            :variant="view.status === 'consent' ? 'primary' : 'danger'"
            data-testid="oidc-allow"
            :disabled="!writesReady"
            @click="submit(true)"
          >
            {{ t(view.status === "consent" ? "oidc.allow" : "oidc.logout") }}
          </UiButton>
        </div>
        <template v-if="view.status === 'reauth'">
          <form
            v-if="awaitingCode"
            class="oidc-code"
            autocomplete="off"
            @submit.prevent="prove('verify')"
          >
            <UiField
              v-slot="{ controlAttrs }"
              control-id="oidc-code"
              :label="t('oidc.code')"
              required
            >
              <UiInput
                v-bind="controlAttrs"
                v-model="code"
                data-testid="oidc-reauth-code"
                inputmode="numeric"
                autocomplete="one-time-code"
                maxlength="6"
                pattern="[0-9]{6}"
                :disabled="proofDisabled"
              />
            </UiField>
            <UiButton
              type="submit"
              class="oidc-verify"
              data-testid="oidc-reauth-verify"
              :disabled="proofDisabled || !validCode"
              :loading="pending === 'verify'"
            >
              {{ t("oidc.verifyCode") }}
            </UiButton>
          </form>
          <UiNotice v-if="retryIn" variant="warning" role="status">
            {{ t("account.rateLimited", { seconds: retryIn }) }}
          </UiNotice>
          <UiNotice v-else-if="notice" variant="warning" role="alert">
            {{ t(notice) }}
          </UiNotice>
        </template>
      </template>
      <div
        v-else-if="view === 'loading' || view === 'submitting'"
        class="oidc-pending"
        role="status"
      >
        <UiSpinner size="sm" aria-hidden="true" />
        {{ t(`oidc.${view}`) }}
      </div>
      <template v-else>
        <UiNotice variant="warning" role="alert">
          {{ t(`oidc.${view}`) }}
        </UiNotice>
        <div class="oidc-actions" data-neoverse-locale-group>
          <UiAction :as="NuxtLink" :to="SITE.routes.home" variant="secondary">{{
            t("nav.home")
          }}</UiAction>
          <UiButton v-if="view === 'unavailable'" data-testid="oidc-retry" @click="refresh">{{
            t("oidc.retry")
          }}</UiButton>
        </div>
      </template>
    </UiCard>
  </section>
</template>

<style scoped>
.oidc-page {
  max-inline-size: var(--neoverse-layout-container-sm);
  padding-top: clamp(var(--neoverse-space-3), 3svh, var(--neoverse-space-8));
  overflow-wrap: anywhere;
}
.oidc-panel {
  container: interaction / inline-size;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--neoverse-space-4);
  padding: clamp(var(--neoverse-space-4), 3vw, var(--neoverse-space-6));
  line-height: var(--neoverse-line-height-relaxed);
}
.oidc-panel :is(h1, h2, dl, dd, ul, p) {
  margin: 0;
}
.oidc-panel :is(h1, h2) {
  font-weight: var(--neoverse-font-weight-semibold);
  line-height: var(--neoverse-line-height-snug);
}
.oidc-panel h1 {
  font-size: var(--neoverse-font-size-xl);
}
.oidc-panel h2 {
  font-size: var(--neoverse-font-size-md);
}
.oidc-details {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
  gap: var(--neoverse-space-3);
}
.oidc-details dt,
.oidc-secondary,
.oidc-legal {
  color: var(--neoverse-color-text-secondary);
  font-size: var(--neoverse-font-size-sm);
}
.oidc-details dd,
.oidc-pending,
.oidc-actions,
.oidc-legal {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--neoverse-space-1) var(--neoverse-space-3);
}
.oidc-scopes {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  padding: var(--neoverse-space-2) 0 0;
  list-style: none;
  gap: var(--neoverse-space-2) var(--neoverse-space-3);
}
.oidc-scopes li {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: subgrid;
  justify-items: start;
  align-items: start;
  font-size: var(--neoverse-font-size-sm);
}
.oidc-actions,
.oidc-pending {
  align-items: center;
  gap: var(--neoverse-space-3);
}
.oidc-actions {
  justify-content: end;
}
.oidc-code {
  display: grid;
  align-items: end;
  gap: var(--neoverse-space-3);
}
@container interaction (width >= 26rem) {
  .oidc-code {
    grid-template-columns: minmax(0, 1fr) auto;
  }
}
@container interaction (width < 26rem) {
  .oidc-actions > *,
  .oidc-verify {
    flex: 1 1 auto;
    min-block-size: var(--neoverse-space-11);
    white-space: normal;
  }
}
</style>
