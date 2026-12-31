<script setup lang="ts">
import { UiCard, UiSkeleton, UiSurface } from "@neoverse-ui/vue";
import AboutChapterNumeral from "./AboutChapterNumeral.vue";
import AboutHeroSkeleton from "./AboutHeroSkeleton.vue";

const valuesLines = [82, 60] as const;
const topicColumns = [
  [90, 66],
  [84, 62],
] as const;
const participateLines = [80, 56] as const;
const chipWidths = [4.5, 5, 4.5] as const;
const stepPlaceholders = [0, 1, 2] as const;
</script>

<template>
  <!-- Mirror the four independent chapter compositions and widgets so lazy loading settles smoothly.
       骨架复刻四个独立章节的破框几何与微部件高度，确保懒加载切换正文时不发生明显重排。 -->
  <div class="about-card__content about-card__content--skeleton" aria-hidden="true" inert>
    <section class="about-chapter about-chapter--hero" data-about-chapter="hero">
      <div class="about-hero-grid">
        <AboutChapterNumeral class="about-chapter__numeral--hero" :digit="1" />
        <UiCard as="div" surface="auto" class="about-hero__carrier" data-about-depth="stage">
          <AboutHeroSkeleton />
        </UiCard>
      </div>
    </section>

    <section class="about-chapter about-chapter--values" data-about-chapter="values">
      <div class="about-values-grid">
        <AboutChapterNumeral class="about-chapter__numeral--values" :digit="2" />
        <UiCard as="div" surface="auto" class="about-values__carrier" data-about-depth="stage">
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
                v-for="index in 4"
                :key="index"
                variant="rect"
                width="4.75rem"
                class="skeleton-pill"
                height="var(--neoverse-space-6)"
              />
            </div>
          </div>
        </UiCard>
        <UiCard
          as="div"
          surface="auto"
          class="about-values__breakout"
          data-about-depth="foreground"
        >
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
          <UiSkeleton variant="rect" width="56%" height="56%" radius="var(--neoverse-radius-md)" />
        </UiSurface>
      </div>
    </section>

    <section class="about-chapter about-chapter--topics" data-about-chapter="topics">
      <div class="about-topics-grid">
        <AboutChapterNumeral class="about-chapter__numeral--topics" :digit="3" />
        <UiCard
          as="div"
          surface="auto"
          class="about-topic about-topic--primary about-card__skeleton-column"
          data-about-depth="stage"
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
              class="skeleton-pill"
              height="var(--neoverse-space-6)"
            />
          </div>
        </UiCard>
        <UiCard
          as="div"
          surface="auto"
          class="about-topic about-topic--secondary about-card__skeleton-column"
          data-about-depth="foreground"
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
              class="skeleton-pill"
              height="var(--neoverse-space-6)"
            />
          </div>
        </UiCard>
      </div>
    </section>

    <section class="about-chapter about-chapter--participate" data-about-chapter="participate">
      <div class="about-participate-grid">
        <AboutChapterNumeral class="about-chapter__numeral--participate" :digit="4" />
        <UiCard as="div" surface="auto" class="about-participate__carrier" data-about-depth="stage">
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
                radius="var(--neoverse-radius-control)"
              />
            </div>
          </div>
        </UiCard>
        <UiCard
          as="div"
          surface="auto"
          class="about-actions about-participate__dock"
          data-about-depth="foreground"
        >
          <UiSkeleton variant="rect" class="about-card__skeleton-action skeleton-button" />
          <UiSkeleton variant="rect" class="about-card__skeleton-action skeleton-button" />
        </UiCard>
      </div>
    </section>
  </div>
</template>
