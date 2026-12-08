import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readBuildInfo } from "./scripts/build/build-info";
import { uiDependencyState } from "./scripts/deps/ui-dependencies";

const manifest = JSON.parse(
  readFileSync(fileURLToPath(new URL("./package.json", import.meta.url)), "utf8"),
) as { dependencies?: Record<string, string>; overrides?: Record<string, string> };
// Local file: dependencies are early-development only; published versions resolve normally.
// 本地 file: 依赖仅用于早期开发；发布版本按正常包解析。
const uiState = uiDependencyState(manifest);
if (uiState === "mixed") throw new Error("Neoverse-UI 依赖不能混用 file: 与发布版本。");
const localUi = uiState === "local";
const uiAliases = localUi
  ? [
      ...["vue", "tailwind"].map((name) => ({
        find: `@neoverse-ui/${name}/index.css`,
        replacement: fileURLToPath(
          new URL(`../Neoverse-UI/packages/${name}/dist/index.css`, import.meta.url),
        ),
      })),
      ...["vue", "motion", "overlay-runtime", "glass-runtime"].map((name) => ({
        find: new RegExp(`^@neoverse-ui/${name}$`),
        replacement: fileURLToPath(
          new URL(`../Neoverse-UI/packages/${name}/dist/index.js`, import.meta.url),
        ),
      })),
    ]
  : [];

// The footer quotation is the only display copy, so its two faces are requested with the
// characters those strings actually contain: Google Fonts then returns one small file per face.
// 页脚引语是唯一的展示文案，因此只按两份文案实际包含的字符请求字体，Google Fonts 为每款字各返回一个小文件。
const taglineText = ["app/i18n/locales/en.json", "app/i18n/locales/zh-CN.json"]
  .map(
    (path) =>
      (
        JSON.parse(readFileSync(fileURLToPath(new URL(`./${path}`, import.meta.url)), "utf8")) as {
          "footer.tagline": string;
        }
      )["footer.tagline"],
  )
  .join("")
  .replace(/\s/gu, "");
const taglineFontHref = `https://fonts.googleapis.com/css2?family=EB+Garamond:ital,wght@1,400&family=LXGW+WenKai+TC&display=swap&text=${encodeURIComponent(
  [...new Set(taglineText)].sort().join(""),
)}`;

const brandMark = readFileSync(new URL("./public/brand/ca-mark.svg", import.meta.url), "utf8");
const faviconBase = brandMark.replace(/viewBox="[^"]*"/, 'viewBox="176 178 928 928"');
const faviconSvg = faviconBase.replace(
  '<title id="ca-title">CA</title>',
  `<title id="ca-title">CA</title>
  <style>
    path { fill: #161616; }
    @media (prefers-color-scheme: dark) { path { fill: #e9e9e9; } }
  </style>`,
);
// A source rewrite would silently ship an unthemed favicon, so fail loudly instead.
// 源文件改写会静默输出未分主题的图标，因此此处直接失败。
if (faviconBase === brandMark) throw new Error("Favicon viewBox override did not apply");
if (faviconSvg === faviconBase) throw new Error("Favicon theme override did not apply");

export default defineNuxtConfig({
  compatibilityDate: "2025-07-15",
  // The footer links the exact commit that produced this build, not the runtime HEAD; an
  // absent commit is omitted so the footer hides that row instead of inventing one.
  // 页脚链接的是产出本次构建的提交，而不是运行时的 HEAD；无提交信息时省略该值，页脚隐藏该行。
  runtimeConfig: {
    backendApi: "http://127.0.0.1:8080",
    // Only this origin's banner files may be relayed for clipboard encoding.
    // 只有该源站的横幅文件可以转发给剪贴板编码。
    assetOrigin: "https://assets.shenshijun.space",
    passkeyQa: "false",
    public: { buildInfo: readBuildInfo() ?? undefined },
  },
  modules: ["@nuxt/content"],
  devServer: { port: 4100 },
  // Neoverse-UI CSS is already prefixed; Nuxt Autoprefixer misparses its @supports clause.
  // Neoverse-UI 样式已带前缀；Nuxt 的 Autoprefixer 会误解析其 @supports 子句。
  postcss: { plugins: { autoprefixer: false } },
  // Resolve local runtime builds outside node_modules so Vite caches keep dev pages current.
  // 在 node_modules 外解析本地运行时构建，使已打开的开发页面保持最新。
  vite: {
    resolve: {
      ...(localUi ? { alias: uiAliases } : {}),
      dedupe: ["vue"],
    },
    ...(localUi
      ? {
          optimizeDeps: {
            exclude: [
              "@neoverse-ui/vue",
              "@neoverse-ui/motion",
              "@neoverse-ui/overlay-runtime",
              "@neoverse-ui/glass-runtime",
            ],
          },
        }
      : {}),
  },
  // Nuxt 4.7.1 still sets the CSS sourcemap option Vite 8.4 deprecated; move it before Vite reads the config.
  // Nuxt 4.7.1 仍设置 Vite 8.4 已弃用的 CSS sourcemap 选项；在 Vite 读取配置前迁移它。
  hooks: {
    "vite:extendConfig"(config) {
      const vite = config as {
        css?: { devSourcemap?: boolean };
        dev?: { sourcemap?: boolean | { js?: boolean; css?: boolean } };
      };
      const css = vite.css;
      if (!css || css.devSourcemap === undefined) return;
      vite.dev ??= {};
      const dev = vite.dev;
      if (dev.sourcemap && typeof dev.sourcemap === "object") {
        dev.sourcemap.css = css.devSourcemap;
      } else {
        dev.sourcemap = { css: css.devSourcemap };
      }
      delete css.devSourcemap;
    },
  },
  css: [
    "@neoverse-ui/vue/index.css",
    "@neoverse-ui/tailwind/prose.css",
    "~/assets/css/fonts.css",
    "~/assets/css/main.css",
    "~/assets/css/terminal.css",
    "~/assets/css/terminal-intro.css",
    "~/assets/css/terminal-adaptive.css",
  ],
  devtools: { enabled: false },
  typescript: { strict: true },
  // Route changes run as a View Transition crossfade instead of a hard cut between pages.
  // 路由切换以 View Transition 交叉淡化完成，而不是页面之间硬切。
  experimental: { viewTransition: true },
  app: {
    head: {
      meta: [{ name: "color-scheme", content: "light dark" }],
      script: [{ src: "/intro-gate.js", tagPosition: "head" }],
      // Register cascade order before SSR styles, whose dev order can change across requests.
      // 在 SSR 样式之前声明层叠顺序，避免开发请求间的样式顺序变化影响页面。
      style: [
        {
          key: "xca-cascade-order",
          innerHTML: "@layer properties, theme, base, components, utilities, neoverse;",
          tagPriority: "critical",
        },
      ],
      link: [
        { rel: "preconnect", href: "https://fonts.googleapis.com" },
        { rel: "preconnect", href: "https://fonts.gstatic.com", crossorigin: "" },
        { rel: "stylesheet", href: taglineFontHref },
        {
          rel: "icon",
          type: "image/svg+xml",
          sizes: "any",
          href: `data:image/svg+xml,${encodeURIComponent(faviconSvg)}`,
        },
      ],
    },
  },
});
