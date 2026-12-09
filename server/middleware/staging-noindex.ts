export default defineEventHandler((event) => {
  // Emit X-Robots-Tag noindex on every response when Staging noindex mode is enabled.
  // 当通过 NUXT_SITE_NOINDEX=true 开启预览禁收录模式时，为所有响应添加 X-Robots-Tag。
  if (String(useRuntimeConfig(event).siteNoindex) === "true") {
    setResponseHeader(event, "X-Robots-Tag", "noindex, nofollow, noarchive");
  }
});
