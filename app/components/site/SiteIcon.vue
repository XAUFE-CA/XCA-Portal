<script setup lang="ts">
import type { IconInput } from "morphicons";
import { MorphIcon } from "morphicons/vue";

// Outline shapes come from Heroicons (MIT); the menu pair keeps one component so the spring
// redraws its lines in place. Inclusion and harmony stay portal-authored concepts.
// 线框图形取自 Heroicons（MIT）；菜单成对图标保持同一组件，由弹簧原位重绘线条。
// 包容与和谐保持门户自有的概念路径。
const icons = {
  home: "M3 11l9-8 9 8M5 9.25V20h5v-6h4v6h5V9.25",
  about: "M20.5 12a8.5 8.5 0 1 1-17 0 8.5 8.5 0 0 1 17 0ZM12 11.5v4m0-7h.01",
  reload: "M20 10a8 8 0 1 0-1 6m1-12v6h-6",
  overview: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  profile: "M16 7.5a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 7 0 0 1 16 0",
  organization: "M3 9l9-6 9 6H3Zm3 3v6m4-6v6m4-6v6m4-6v6M3 21h18",
  security: "M12 2l8 4v5q0 7-8 11-8-4-8-11V6l8-4ZM9 12l2 2 4-5",
  applications: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 18l2.5 2.5L22 14",
  activities:
    "M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 0 1 2.25-2.25h13.5A2.25 2.25 0 0 1 21 7.5v11.25m-18 0A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75m-18 0v-7.5A2.25 2.25 0 0 1 5.25 9h13.5A2.25 2.25 0 0 1 21 11.25v7.5",
  location:
    "M19.5 10c0 5.5-7.5 12-7.5 12S4.5 15.5 4.5 10a7.5 7.5 0 1 1 15 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  metrics: "M4 20V11m8 9V4m8 16v-6",
  invitations: "M3 5h18v14H3z M3 6l9 7 9-7",
  members: "M14 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM3 20q0-6 7-6t7 6M17 5q5 3 0 6m2 3q3 2 3 6",
  roles: "M15 9a6 6 0 1 1-6-6 6 6 0 0 1 6 6Zm-2 4 8 8m-2-2 2-2m-6-2 2-2",
  audit: "M5 3h14v18H5ZM9 8h6m-6 4h6m-6 4h4",
  submissions: "M6 3h15v14H6zM6 14l5-5 4 4 2-2 4 4M16 7h.01M3 7v13h14",
  galleryReviews: "M10 20H3V4h18v8M3 16l5-5 4 4 3-3M14 18l2.5 2.5L22 15M14 8h.01",
  galleryAudit: "M5 3h14v18H5ZM9 8h6m-6 6 2 2 4-4",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2",
  ticket: "M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4V5Zm12 0v2m0 4v2m0 4v2",
  scan: "M3 8V5q0-2 2-2h3m8 0h3q2 0 2 2v3m0 8v3q0 2-2 2h-3m-8 0H5q-2 0-2-2v-3M3 12h18",
  filter:
    "M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm6 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z",
  chevron: "m9 5 7 7-7 7",
  arrow: "M4 12h16m-7-7 7 7-7 7",
  check: "m4 12 5 5L20 6",
  pulse: "M2 12h5l3-8 4 16 3-8h5",
  menu: "M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5",
  close: "M6 18 18 6M6 6l12 12",
  system:
    "M9 17.25v1.007a3 3 0 0 1-.879 2.122L7.5 21h9l-.621-.621A3 3 0 0 1 15 18.257V17.25m6-12V15a2.25 2.25 0 0 1-2.25 2.25H5.25A2.25 2.25 0 0 1 3 15V5.25m18 0A2.25 2.25 0 0 0 18.75 3H5.25A2.25 2.25 0 0 0 3 5.25m18 0V12a2.25 2.25 0 0 1-2.25 2.25H5.25A2.25 2.25 0 0 1 3 12V5.25",
  light:
    "M12 3v2.25m6.364.386-1.591 1.591M21 12h-2.25m-.386 6.364-1.591-1.591M12 18.75V21m-4.773-4.227-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0Z",
  dark: "M21.752 15.002A9.72 9.72 0 0 1 18 15.75c-5.385 0-9.75-4.365-9.75-9.75 0-1.33.266-2.597.748-3.752A9.753 9.753 0 0 0 3 11.25C3 16.635 7.365 21 12.75 21a9.753 9.753 0 0 0 9.002-5.998Z",
  sincerity:
    "M9 12.75 11.25 15 15 9.75m-3-7.036A11.959 11.959 0 0 1 3.598 6 11.99 11.99 0 0 0 3 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285Z",
  inclusion: [
    ["path", { d: "M9 7a5 5 0 1 1 0 10 5 5 0 0 1 0-10Z" }],
    ["path", { d: "M15 7a5 5 0 1 1 0 10 5 5 0 0 1 0-10Z" }],
  ],
  harmony: [
    ["path", { d: "M12 3v18M5 6h14M8 21h8" }],
    ["path", { d: "M5 6 2 13a3 3 0 0 0 6 0L5 6Z" }],
    ["path", { d: "M19 6l3 7a3 3 0 0 1-6 0l3-7Z" }],
  ],
  passion:
    "M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12Z",
} satisfies Record<string, IconInput>;

defineProps<{ name: keyof typeof icons }>();
</script>

<template>
  <MorphIcon
    :icon="icons[name]"
    :data-icon="name"
    spring="smooth"
    reduced-motion="user"
    :stroke-width="1.5"
    focusable="false"
  />
</template>
