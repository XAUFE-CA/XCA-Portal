<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{ status: number }>();

// Each column is one digit from 0 to 9. The sixth cell separates adjacent glyphs.
// 各列从左到右对应数字 0 到 9，每个字形的第六格留作间隔。
const rows = [
  "01110 00110 01110 11110 00011 11111 01110 11111 01110 01110",
  "11011 01110 11011 00011 00111 11000 11000 00011 11011 11011",
  "11011 00110 00011 00011 01111 11110 11000 00011 11011 11011",
  "11011 00110 00110 01110 11011 00011 11110 00110 01110 01111",
  "11011 00110 01100 00011 11111 00011 11011 01100 11011 00011",
  "11011 00110 11000 00011 00011 11011 11011 01100 11011 00011",
  "01110 01111 11111 11110 00011 01110 01110 01100 01110 01110",
];

const pixels = computed(() => {
  const digits = String(props.status);
  let path = "";
  let y = 41;
  for (const row of rows) {
    let x = 76;
    for (const digit of digits) {
      const start = Number(digit) * 6;
      for (let col = 0; col < 5; col++) {
        if (row[start + col] === "1") path += `M${x} ${y}h18v18h-18z`;
        x += 21;
      }
      x += 21;
    }
    y += 21;
  }
  return path;
});
</script>

<template>
  <svg class="error-code" viewBox="0 0 530 225" fill="none" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="xca-error-ink" x2="1" y2=".5">
        <stop
          stop-color="light-dark(var(--neoverse-color-cyan-700), var(--neoverse-color-mint-300))"
        />
        <stop offset=".55" stop-color="var(--neoverse-color-accent-primary)" />
        <stop
          offset="1"
          stop-color="light-dark(var(--neoverse-color-blue-700), var(--neoverse-color-blue-600))"
        />
      </linearGradient>
    </defs>
    <path
      d="M56 17H34v22M474 17h22v22M56 207H34v-22m440 22h22v-22"
      stroke="currentColor"
      stroke-width="2"
      opacity=".65"
    />
    <path :d="pixels" fill="url(#xca-error-ink)" />
    <path
      d="M439 175h30v10h-30z"
      fill="var(--neoverse-color-accent-secondary)"
      class="error-code__cursor"
    />
    <path
      fill="var(--neoverse-color-accent-primary)"
      opacity=".4"
      d="M36 106h8v8h-8zM469 91h15v15h-15zM489 124h6v6h-6zM56 136h13v13H56zM441 43h10v10h-10zM425 13h7v7h-7z"
    />
  </svg>
</template>

<style scoped>
.error-code {
  display: block;
  width: min(100%, clamp(22rem, 50vw, 35rem));
  color: light-dark(var(--neoverse-color-cyan-600), var(--neoverse-color-blue-400));
}
@media (prefers-reduced-motion: no-preference) {
  .error-code__cursor {
    animation: xca-cursor var(--neoverse-motion-duration-expressive)
      var(--neoverse-motion-easing-symmetric) 2 alternate;
  }
  @keyframes xca-cursor {
    to {
      opacity: 0.2;
    }
  }
}
</style>
