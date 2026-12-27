<script setup lang="ts">
import { computed, useId } from "vue";

const props = defineProps<{ motif: string; edition: number }>();
const tile = useId();
const cut = computed(() => (props.edition >>> 8) % 3);
const keys = ["translate(116 46)", "translate(64 106)", "translate(168 106)"];
const caps = ["var(--spot)", "var(--paper)", "color-mix(in srgb, var(--ink) 84%, var(--paper))"];
</script>

<template>
  <svg
    viewBox="0 0 240 200"
    :preserveAspectRatio="
      ['competition', 'club_meeting', 'landscape'].includes(motif) ? 'none' : 'xMidYMid meet'
    "
    fill="none"
    stroke="currentColor"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <g v-if="motif === 'workshop'">
      <defs>
        <pattern :id="tile" width="52" height="30" patternUnits="userSpaceOnUse">
          <path d="M0 0 52 30M0 30 52 0" stroke-width="0.7" />
        </pattern>
      </defs>
      <path
        d="M0 60 104 0h52l84 48v108l-76 44h-60L0 140Z"
        :fill="`url(#${tile})`"
        opacity=".16"
        stroke="none"
      />
      <g v-for="(position, i) in keys" :key="position" :transform="position" stroke-width="2">
        <path d="m-51 38 51-29 51 29-51 30Z" fill="currentColor" opacity=".16" stroke="none" />
        <g :fill="caps[(i + cut) % 3]">
          <path d="m-43 0-6 24q-1 5 4 8l40 23q5 3 10 0l40-23q5-3 4-8L43 0Z" />
          <path
            d="m-43 0-6 24q-1 5 4 8l40 23q5 3 10 0l40-23q5-3 4-8L43 0Z"
            fill="currentColor"
            opacity=".15"
          />
          <path d="M0 24v32l45-25q5-3 4-7L43 0Z" fill="currentColor" opacity=".38" />
          <path d="M-40-5-7-24q7-4 14 0L40-5q7 5 0 10L7 24q-7 4-14 0L-40 5q-7-5 0-10Z" />
        </g>
        <path
          :stroke="(i + cut) % 3 === 1 ? 'currentColor' : 'var(--paper)'"
          stroke-width="4"
          stroke-linecap="round"
          transform="matrix(.93 -.32 .45 .7 0 0)"
          :d="
            i === 0
              ? 'M-13-9-4 0l-9 9M1 9h13'
              : i === 1
                ? 'M-8-7-16 0l8 7M4-12-4 12M8-7l8 7-8 7'
                : 'M13-10V4h-26m8-8-8 8 8 8'
          "
        />
      </g>
    </g>

    <g v-else-if="motif === 'tech_talk'" transform="translate(118 100)">
      <g :transform="`rotate(${cut * 17 - 25})`">
        <ellipse rx="115" ry="34" transform="rotate(-18)" stroke-width="1.5" />
        <circle r="72" fill="var(--paper)" stroke="var(--spot)" stroke-width="2" />
        <g stroke="var(--spot)" stroke-width="1.1">
          <ellipse v-for="r in [18, 35, 50, 62, 69]" :key="r" :rx="r" ry="72" />
          <path
            d="M0-72V72M-72 0H72M-70-17H70M-70 17H70M-64-33H64M-64 33H64M-54-48H54M-54 48H54M-40-60H40M-40 60H40"
          />
        </g>
        <g transform="rotate(-18)" stroke-width="1.5">
          <path d="M-115 0a115 34 0 0 0 230 0" stroke="var(--paper)" stroke-width="5" />
          <path d="M-115 0a115 34 0 0 0 230 0" />
          <circle
            cx="-92"
            cy="20"
            r="6"
            stroke="var(--paper)"
            fill="light-dark(var(--neoverse-color-amber-600), var(--neoverse-color-amber-300))"
          />
        </g>
      </g>
    </g>

    <g v-else-if="motif === 'competition'">
      <defs>
        <pattern :id="tile" width="38" height="100" patternUnits="userSpaceOnUse" :x="cut * 9">
          <path d="M0 0h19v50H0zM19 50h19v50H19z" fill="currentColor" stroke="none" />
        </pattern>
      </defs>
      <g transform="translate(60 0) skewX(-14)" stroke="none">
        <path d="M0 0h6v200H0zM12 0h15v200H12z" fill="var(--spot)" />
        <path d="M38 0h202v200H38z" :fill="`url(#${tile})`" />
      </g>
    </g>

    <g v-else-if="motif === 'club_meeting'" stroke="none">
      <g
        v-for="side in [1, -1]"
        :key="side"
        :transform="side === 1 ? '' : 'translate(240 0) scale(-1 1)'"
      >
        <path d="M0 200V0l35 64v136Z" fill="var(--spot)" opacity=".18" />
        <path d="M0 18 35 71v8L0 35Zm0 158 35 13v11H0Z" fill="currentColor" />
        <path d="M0 45 35 84v103l-35-17Z" fill="var(--spot)" />
        <path
          d="M0 172V91c0-33 14-22 14 17v70Zm17 7v-67c0-30 9-23 9 9v62Zm12 5v-57c0-27 5-20 5 6v54Z"
          fill="var(--paper)"
        />
        <path
          d="M0 172V91c0-23 7-27 10-10Q3 70 3 99v74Zm17 7v-67c0-21 4-24 6-14q-4-5-4 19v63Zm12 5v-57c0-17 2-21 3-16q-2 3-2 19v55Z"
          fill="currentColor"
        />
        <path d="M0 10 35 68M0 40l35 42M0 174l35 15" stroke="currentColor" stroke-width=".75" />
      </g>
    </g>

    <g
      v-else-if="motif === 'joint_event'"
      :transform="`translate(112 100) rotate(${cut * 14 - 44})`"
    >
      <g stroke-width="31">
        <circle cx="-38" r="54" />
        <circle cx="38" r="54" stroke="var(--spot)" />
        <path d="M-38-54A54 54 0 0 1 16 0" />
      </g>
      <g stroke="var(--paper)" stroke-width="1.5">
        <path
          v-for="r in [44, 49, 54, 59, 64]"
          :key="r"
          :d="`M-38 ${r}a${r} ${r} 0 0 1 0 ${-2 * r}a${r} ${r} 0 0 1 ${r} ${r}`"
        />
        <path
          v-for="r in [44, 49, 54, 59, 64]"
          :key="`right-${r}`"
          :d="`M38 ${-r}a${r} ${r} 0 0 1 0 ${2 * r}a${r} ${r} 0 0 1 ${-r} ${-r}`"
        />
      </g>
    </g>

    <g v-else stroke="none">
      <g :transform="`translate(${157 - cut * 24} ${58 + cut * 11})`">
        <circle r="36" fill="light-dark(var(--neoverse-color-amber-500), var(--spot))" />
        <circle cx="15" cy="-10" r="32" fill="light-dark(transparent, var(--paper))" />
      </g>
      <path d="M58 134 164 72l76 48v80H58Z" fill="var(--paper)" />
      <path d="M58 134 164 72l76 48v80H58Z" fill="currentColor" opacity=".22" />
      <path d="M0 200Q49 99 117 113T240 58v142Z" fill="var(--paper)" />
      <path
        d="M0 200Q49 99 117 113T240 58v142Z"
        fill="light-dark(var(--neoverse-color-amber-200), var(--neoverse-color-blue-900))"
      />
      <path
        d="M0 200Q42 155 116 151T240 98v102Z"
        fill="light-dark(currentColor, var(--neoverse-color-blue-700))"
      />
      <path
        v-for="i in 10"
        :key="i"
        :d="`M0 ${200 + i * 6}Q42 ${155 + i * 6} 116 ${151 + i * 6}T240 ${98 + i * 6}`"
        stroke="var(--paper)"
      />
      <path
        d="M37 70q6-3 11 4 2-7 11-7m-1-16q6-3 11 4 2-7 11-7"
        stroke="currentColor"
        stroke-width="2"
      />
    </g>
  </svg>
</template>
