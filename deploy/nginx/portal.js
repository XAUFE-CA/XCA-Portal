const githubStepUp = "/api/v1/auth/oauth/github/step-up";
const githubVerify = `${githubStepUp}/verify`;
const unbind = "/api/v1/auth/oauth/unbind";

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
    if (path === githubVerify || path === `${githubStepUp}/options`) return "stepup";
    if (path === githubStepUp || path.startsWith(`${githubStepUp}/`)) return "blocked";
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
  if (kind === "browser" || kind === "stepup") return r.headersIn.Cookie || "";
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

// A proof is not a session. Only unlinking a GitHub login can replace the portal session.
// 二次认证证明不是会话。只有解除本次登录使用的 GitHub 绑定时才可替换门户会话。
function managementCookie(r, value) {
  if (r.method !== "POST" || r.status !== 204 || r.variables.request_uri !== r.uri) return false;
  // njs returns Set-Cookie as an array; a duplicate key may already have been deleted.
  // njs 把 Set-Cookie 表示为数组，遍历到重复的键时该字段可能已被删除。
  if (!Array.isArray(value) || value.length !== 1) return false;
  const cookie = value[0];
  return (
    (r.uri === githubVerify && cookie.startsWith("__Host-xca_github_verify=")) ||
    (r.uri === unbind && cookie.startsWith("__Host-xca_session="))
  );
}

function response(r) {
  const headers = r.variables.xca_route === "page" ? page : api;
  const keys = Object.keys(r.headersOut);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const name = key.toLowerCase();
    if (headers.includes(name)) continue;
    if (name === "set-cookie" && managementCookie(r, r.headersOut[key])) continue;
    if (
      name === "set-cookie" &&
      /^\/api\/v1\/(auth\/(email\/verify|totp\/login|passkeys\/authentication\/verify|logout)|oidc\/(authorize|logout|decision|interaction))$/.test(
        r.uri,
      )
    )
      continue;
    if (
      name === "set-cookie" &&
      r.method === "POST" &&
      r.status === 200 &&
      (r.uri === "/api/v1/auth/oauth/github/start" || r.uri === "/api/v1/auth/oauth/finish")
    )
      continue;
    if (
      name === "location" &&
      r.method === "GET" &&
      r.status === 303 &&
      r.uri === "/api/v1/auth/oauth/github/callback" &&
      /^\/(?:account\?section=security)?#github=(?:[A-Za-z0-9_-]{43}|denied|invalid|unavailable)$/.test(
        r.headersOut[key],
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
