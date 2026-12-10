export default defineEventHandler((event) => {
  const path = getRequestURL(event).pathname;
  if (path !== "/auth/passkey" && !path.startsWith("/auth/passkey/")) return;
  setResponseHeader(event, "Cache-Control", "no-store");
  setResponseHeader(event, "X-Robots-Tag", "noindex, nofollow");
  // Reject requests before rendering unless the deployment opts in to the QA page.
  // 部署环境未显式开放验证入口时，在渲染前拒绝请求。
  if (String(useRuntimeConfig(event).passkeyQa) !== "true")
    throw createError({ statusCode: 404, statusMessage: "Not Found" });
});
