<script setup lang="ts">
import SiteIcon from "~/components/site/SiteIcon.vue";
import { type AdminModule, adminModuleIcon } from "~/features/admin/modules";

defineProps<{ module: AdminModule }>();
</script>

<template>
  <svg class="admin-circuit" viewBox="0 0 440 96" aria-hidden="true" focusable="false" fill="none">
    <defs>
      <linearGradient id="board-edge" x2="1" y2="0.65">
        <stop stop-color="var(--neoverse-color-cyan-300)" />
        <stop offset="0.48" stop-color="currentColor" />
        <stop offset="1" stop-color="var(--neoverse-color-violet-500)" />
      </linearGradient>
      <g id="board-traces" stroke="currentColor">
        <path
          d="M8 41h80l32 17h78M76 12h37l43 22h41M32 72h37l30-15h15M97 86h43l31-16h24M94 40l22-11"
        />
        <circle cx="6" cy="41" r="2" />
        <circle cx="73" cy="12" r="2.5" />
        <circle cx="29" cy="72" r="3" />
        <circle cx="94" cy="86" r="2.5" />
        <circle cx="119" cy="28" r="3" />
        <circle cx="153" cy="58" r="2.5" />
      </g>
      <path id="board-plate" d="M214 4q6-3 12 0l48 24q8 4 0 8l-48 24q-6 3-12 0l-48-24q-8-4 0-8Z" />
    </defs>
    <g class="admin-circuit__traces">
      <use href="#board-traces" />
      <use href="#board-traces" transform="translate(440 96) rotate(180)" />
    </g>
    <g fill="url(#board-edge)" stroke="url(#board-edge)">
      <use href="#board-plate" y="32" fill-opacity="var(--neoverse-effect-alpha-subtle)" />
      <use href="#board-plate" y="20" fill-opacity="var(--neoverse-effect-alpha-medium)" />
      <use href="#board-plate" y="11" />
      <use href="#board-plate" fill="var(--neoverse-color-surface-canvas)" />
      <use href="#board-plate" fill-opacity="var(--neoverse-effect-alpha-subtle)" />
    </g>
    <!-- Project the icon's axes along the plate's 2:1 edges about its center.
         以顶面中心为原点，沿两条 2:1 斜边投影图标的坐标轴。 -->
    <g class="admin-circuit__glyph" transform="matrix(1.6 .8 -1.6 .8 220 32)">
      <SiteIcon :name="adminModuleIcon(module)" x="-12" y="-12" />
    </g>
  </svg>
</template>

<style scoped>
.admin-circuit {
  inline-size: min(44%, var(--neoverse-layout-container-sm));
  block-size: var(--neoverse-space-24);
  margin-block: calc(-1 * var(--neoverse-space-4));
  color: var(--neoverse-color-accent-primary);
  pointer-events: none;
}
[data-admin-module="invitations"] .admin-circuit,
[data-admin-module="roles"] .admin-circuit {
  color: var(--neoverse-color-accent-tertiary);
}
[data-admin-module="activities"] .admin-circuit,
[data-admin-module="galleryAudit"] .admin-circuit {
  color: var(--neoverse-color-accent-secondary);
}
[data-admin-module="audit"] .admin-circuit {
  color: light-dark(var(--neoverse-color-cyan-600), var(--neoverse-color-cyan-400));
}
.admin-circuit__traces {
  opacity: var(--neoverse-effect-alpha-strong);
}
.admin-circuit__glyph {
  color: color-mix(in srgb, currentColor 55%, var(--neoverse-color-text-primary));
}
@media (prefers-reduced-motion: no-preference) {
  .admin-circuit {
    transition: color var(--neoverse-motion-duration-standard)
      var(--neoverse-motion-easing-standard);
  }
}
@container admin (width < 40rem) {
  .admin-circuit {
    display: none;
  }
}
</style>
