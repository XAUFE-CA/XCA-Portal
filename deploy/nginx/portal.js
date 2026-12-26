// njs: classify the original path before Nginx chooses a normalized location.
// 按原始路径分配凭据，禁止规范化后改变路由。
function policy(r) {
  const raw = r.variables.request_uri || "";
  const path = raw.split("?", 1)[0];
  if (
    path !== r.uri ||
    !path.startsWith("/") ||
    /[%\\;]|\/\/|\/\.{1,2}(\/|$)/.test(path) ||
    raw.includes("#")
  ) {
    return "invalid";
  }
  if (r.rawHeadersIn.filter((pair) => pair[0].toLowerCase() === "eo-connecting-ip").length !== 1) {
    return "invalid";
  }
  if (/^\/\.well-known\/(openid-configuration|oauth-authorization-server)$/.test(path)) {
    return r.method === "GET" || r.method === "HEAD" ? "public" : "method";
  }
  if (/^\/api\/v1\/.+/.test(path)) {
    if (/^\/api\/v1\/oidc\/(token|userinfo|revoke)$/.test(path)) return "client";
    if (/^\/api\/v1\/oidc\/(jwks|openid-configuration|oauth-authorization-server)$/.test(path))
      return "public";
    if (
      r.method === "PUT" &&
      path.startsWith("/api/v1/media/uploads/") &&
      r.rawHeadersIn.some((pair) => pair[0].toLowerCase() === "content-encoding")
    )
      return "encoded";
    return "browser";
  }
  if (path.startsWith("/api/documents/")) return "page";
  if (/^\/(api|healthz|readyz|\.well-known|_internal)(\/|$)/i.test(path)) return "blocked";
  return "page";
}

function cookie(r) {
  const kind = r.variables.xca_route;
  if (kind === "browser") return r.headersIn.Cookie || "";
  if (kind !== "page") return "";
  return (r.headersIn.Cookie || "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => /^xca-(locale=(zh-CN|en)|theme=(light|dark|system))$/.test(part))
    .join("; ");
}

function cache(r) {
  if (
    r.status !== 200 ||
    (r.method !== "GET" && r.method !== "HEAD") ||
    r.variables.upstream_http_set_cookie ||
    !r.variables.upstream_status ||
    /private|no-store/i.test(r.variables.upstream_http_cache_control || "")
  )
    return "no-store";
  const type = r.headersOut["Content-Type"] || "";
  if (
    /^\/_nuxt\/(?:[\w.-]+\.)?[\w-]{8}\.(js|css|woff2)$/.test(r.uri) &&
    !/manifest|metadata/i.test(r.uri) &&
    (r.uri.endsWith(".woff2")
      ? /^font\/woff2(?:;|$)/i.test(type)
      : /^(?:text\/css|(?:text|application)\/javascript)\b/i.test(type))
  ) {
    return "public, max-age=31536000, immutable";
  }
  if (
    /^\/(?:favicon\.ico|(?:brand|intro|vibe-thumbnails)\/[\w./-]+\.(?:svg|webp|png))$/.test(
      r.uri,
    ) &&
    /^image\//i.test(type)
  ) {
    return "public, max-age=300, s-maxage=3600, must-revalidate";
  }
  if (/^\/(?:intro-gate\.js|fonts\/[\w./-]+\.woff2?)$/.test(r.uri) && !/text\/html/i.test(type)) {
    return "public, max-age=0, must-revalidate";
  }
  return "no-store";
}

const shared = ["content-length", "content-type", "content-security-policy", "vary", "allow"];
const api = shared.concat([
  "content-disposition",
  "pragma",
  "retry-after",
  "www-authenticate",
  "x-xca-passkey-operation-outcome",
]);
const page = shared.concat([
  "etag",
  "last-modified",
  "content-encoding",
  "permissions-policy",
  "x-robots-tag",
  "cross-origin-opener-policy",
  "cross-origin-resource-policy",
]);

function response(r) {
  const headers = r.variables.xca_route === "page" ? page : api;
  const keys = Object.keys(r.headersOut);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const name = key.toLowerCase();
    if (headers.includes(name)) continue;
    if (
      name === "set-cookie" &&
      /^\/api\/v1\/(auth\/(email\/verify|totp\/login|passkeys\/authentication\/verify|logout)|oidc\/(authorize|logout|decision|interaction))$/.test(
        r.uri,
      )
    )
      continue;
    if (
      name === "location" &&
      r.status >= 300 &&
      r.status < 400 &&
      /^\/api\/v1\/oidc\/(authorize|logout)$/.test(r.uri)
    )
      continue;
    delete r.headersOut[key];
  }
}

export default { policy, cookie, cache, response };
