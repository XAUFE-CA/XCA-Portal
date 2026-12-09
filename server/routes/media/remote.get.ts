const BANNER = /^\/xca-banner-(?:light|dark)\.webp$/;

/**
 * Relay the two banner files for clipboard encoding. The asset host serves them to the
 * browser without CORS headers, so only the server can read their bytes; keeping the relay
 * allowlisted prevents it from becoming a general-purpose proxy. Only the headers the
 * clipboard path needs are copied, so the asset host's reporting headers never reach the page.
 * 为剪贴板编码转发两张横幅。资产主机向浏览器提供图片时不发送 CORS 头，只有服务端能读取其
 * 字节；转发地址限制为白名单，避免变成通用代理。只复制剪贴板路径需要的响应头，资产主机的
 * 上报头不会到达页面。
 */
export default defineEventHandler(async (event) => {
  let target: URL;
  try {
    const source = getQuery(event).src;
    if (typeof source !== "string") throw new Error("Missing source");
    target = new URL(source);
    const host = new URL(String(useRuntimeConfig(event).assetOrigin));
    if (
      target.protocol !== "https:" ||
      target.origin !== host.origin ||
      !BANNER.test(target.pathname) ||
      target.search ||
      target.hash
    )
      throw new Error("Source is not relayable");
  } catch {
    throw createError({ statusCode: 404, statusMessage: "Not Found" });
  }

  try {
    const response = await fetch(target, {
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok || !response.body) throw new Error("Banner request failed");
    setResponseHeaders(event, {
      "Cache-Control": "public, max-age=14400",
      "Content-Type": "image/webp",
      "X-Content-Type-Options": "nosniff",
    });
    return sendStream(event, response.body);
  } catch {
    if (event.node?.res?.headersSent) return;
    throw createError({ statusCode: 502, statusMessage: "Bad Gateway" });
  }
});
