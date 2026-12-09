export default defineEventHandler((event) => {
  // Serve environment-aware robots.txt so Staging disallows indexing without altering production.
  // 按运行环境输出 robots.txt，使预览环境禁止抓取且不影响正式环境。
  const noindex = String(useRuntimeConfig(event).siteNoindex) === "true";
  setResponseHeader(event, "Content-Type", "text/plain; charset=utf-8");
  setResponseHeader(event, "Cache-Control", noindex ? "no-store" : "public, max-age=3600");
  return noindex ? "User-Agent: *\nDisallow: /\n" : "User-Agent: *\nDisallow:\n";
});
