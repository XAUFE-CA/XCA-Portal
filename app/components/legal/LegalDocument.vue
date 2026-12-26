<script setup lang="ts">
import { UiCard, UiNotice, UiProse, UiSkeleton } from "@neoverse-ui/vue";
import type { LegalDocument } from "#shared/types/portal-documents";
import "~/assets/css/legal.css";
import { skeletonSwap } from "~/components/site/skeleton-swap";

withDefaults(defineProps<{ page: LegalDocument | null; pending?: boolean; errorText?: string }>(), {
  pending: false,
  errorText: "",
});
const { t } = useSiteLocale();
const contentComponents = { "ui-card": UiCard };
</script>

<template>
  <div v-if="errorText" class="legal-page page-container">
    <UiNotice as="div" variant="danger" role="alert">
      <p>{{ errorText }}</p>
    </UiNotice>
  </div>
  <article v-else class="legal-page page-container" :aria-busy="pending || undefined">
    <div class="skeleton-reveal">
      <Transition v-bind="skeletonSwap()">
        <Suspense>
          <div v-if="page">
            <header class="legal-header">
              <h1 class="legal-title">{{ page.title }}</h1>
              <p class="legal-meta">
                <span>{{ t("legal.updated", { date: page.updated }) }}</span>
              </p>
            </header>
            <!-- A draft is visible for review but must not read as a commitment in effect.
                 草案仅供审阅，不得被理解为已经生效的承诺。 -->
            <UiNotice
              v-if="page.status === 'draft'"
              as="div"
              variant="warning"
              class="legal-draft"
              role="note"
            >
              <p><strong>{{ t("legal.draftTitle") }}</strong> {{ t("legal.draftBody") }}</p>
            </UiNotice>
            <UiProse as="div" measure="none" class="legal-prose">
              <MDCRenderer
                :body="page.body"
                :data="page"
                :prose="false"
                :components="contentComponents"
              />
            </UiProse>
          </div>
          <div v-else aria-hidden="true" inert>
            <header class="legal-header">
              <h1 class="legal-title">{{ t("legal.loading") }}</h1>
              <div class="legal-meta"><UiSkeleton width="min(12rem, 100%)" :lines="1" /></div>
            </header>
            <div class="legal-skeleton">
              <UiSkeleton v-for="line in 8" :key="line" variant="text" />
            </div>
          </div>
          <template #fallback>
            <div class="legal-skeleton" aria-hidden="true">
              <UiSkeleton v-for="line in 8" :key="line" variant="text" />
            </div>
          </template>
        </Suspense>
      </Transition>
    </div>
  </article>
</template>
