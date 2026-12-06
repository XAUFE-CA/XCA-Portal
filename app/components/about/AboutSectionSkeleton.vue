<script setup lang="ts">
import { UiCard, UiSkeleton, UiSurface } from "@neoverse-ui/vue";

const introLines = [88, 64] as const;
const valuesLines = [82, 60] as const;
const topicColumns = [
  [90, 66],
  [84, 62],
] as const;
const participateLines = [80, 56] as const;
const chipWidths = [4.5, 5, 4.5] as const;
const valueChipWidths = [4.2, 4.2, 4.2, 4.2] as const;
const stepPlaceholders = [0, 1, 2] as const;
</script>

<template>
  <!-- Mirror the four independent chapter compositions and widgets so lazy loading settles smoothly.
       骨架复刻四个独立章节的破框几何与微部件高度，确保懒加载切换正文时不发生明显重排。 -->
  <div class="about-card__layer" aria-hidden="true" inert>
    <div class="about-hero-banner-stage">
      <UiCard as="div" surface="auto" class="about-card__banner">
        <UiSkeleton
          variant="rect"
          class="about-card__banner-skeleton"
          radius="calc(var(--neoverse-radius-panel) - var(--neoverse-space-2))"
        />
      </UiCard>
    </div>

    <div class="about-card__content about-card__content--skeleton">
      <section class="about-chapter about-chapter--hero">
        <div class="about-hero-grid">
          <UiCard as="div" surface="auto" class="about-hero__carrier">
            <div class="about-hero__content about-card__skeleton-block">
              <UiSkeleton
                variant="rect"
                width="38%"
                height="var(--neoverse-font-size-2xl)"
                radius="var(--neoverse-radius-xs)"
              />
              <UiSkeleton
                v-for="(width, index) in introLines"
                :key="index"
                variant="text"
                :style="{ width: `${width}%` }"
              />
              <div class="about-card__skeleton-row">
                <UiSkeleton
                  v-for="(width, index) in chipWidths"
                  :key="index"
                  variant="rect"
                  :width="`${width}rem`"
                  height="1.25rem"
                />
              </div>
            </div>
          </UiCard>
        </div>
      </section>

      <section class="about-chapter about-chapter--values">
        <div class="about-values-grid">
          <UiCard as="div" surface="auto" class="about-values__carrier">
            <div class="about-values__head about-card__skeleton-block">
              <UiSkeleton variant="title" width="28%" />
            </div>
            <div class="about-values__body about-card__skeleton-block">
              <UiSkeleton
                v-for="(width, index) in valuesLines"
                :key="index"
                variant="text"
                :style="{ width: `${width}%` }"
              />
              <div class="about-card__skeleton-row">
                <UiSkeleton
                  v-for="(width, index) in valueChipWidths"
                  :key="index"
                  variant="rect"
                  :width="`${width}rem`"
                  height="1.5rem"
                />
              </div>
            </div>
          </UiCard>
          <UiCard as="div" surface="auto" class="about-values__breakout">
            <div class="about-values__breakout-inner">
              <UiSkeleton
                variant="rect"
                width="62%"
                height="var(--neoverse-font-size-2xl)"
                radius="var(--neoverse-radius-xs)"
              />
            </div>
          </UiCard>
          <UiSurface
            surface="auto"
            class="about-values__mark"
            data-about-depth="object"
            aria-hidden="true"
          >
            <UiSkeleton
              variant="rect"
              width="56%"
              height="56%"
              radius="var(--neoverse-radius-md)"
            />
          </UiSurface>
        </div>
      </section>

      <section class="about-chapter about-chapter--topics">
        <div class="about-topics-grid">
          <UiCard
            as="div"
            surface="auto"
            class="about-topic about-topic--primary about-card__skeleton-column"
          >
            <UiSkeleton variant="title" />
            <UiSkeleton
              v-for="(width, index) in topicColumns[0]"
              :key="index"
              variant="text"
              :style="{ width: `${width}%` }"
            />
            <div class="about-card__skeleton-row">
              <UiSkeleton
                v-for="(width, index) in chipWidths"
                :key="index"
                variant="rect"
                :width="`${width}rem`"
                height="1.25rem"
              />
            </div>
          </UiCard>
          <UiCard
            as="div"
            surface="auto"
            class="about-topic about-topic--secondary about-card__skeleton-column"
          >
            <UiSkeleton variant="title" />
            <UiSkeleton
              v-for="(width, index) in topicColumns[1]"
              :key="index"
              variant="text"
              :style="{ width: `${width}%` }"
            />
            <div class="about-card__skeleton-row">
              <UiSkeleton
                v-for="(width, index) in chipWidths"
                :key="index"
                variant="rect"
                :width="`${width}rem`"
                height="1.25rem"
              />
            </div>
          </UiCard>
        </div>
      </section>

      <section class="about-chapter about-chapter--participate">
        <div class="about-participate-grid">
          <UiCard as="div" surface="auto" class="about-participate__carrier">
            <div class="about-participate__body about-card__skeleton-block">
              <UiSkeleton variant="title" width="36%" />
              <UiSkeleton
                v-for="(width, index) in participateLines"
                :key="index"
                variant="text"
                :style="{ width: `${width}%` }"
              />
              <div class="about-card__skeleton-steps">
                <UiSkeleton
                  v-for="step in stepPlaceholders"
                  :key="step"
                  variant="rect"
                  height="4.75rem"
                />
              </div>
            </div>
          </UiCard>
          <UiCard as="div" surface="auto" class="about-actions about-participate__dock">
            <UiSkeleton variant="rect" class="about-card__skeleton-action" />
            <UiSkeleton variant="rect" class="about-card__skeleton-action" />
          </UiCard>
        </div>
      </section>
    </div>
  </div>
</template>
