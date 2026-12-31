const totpWrite = /^\/api\/v1\/auth\/totp\/(?:setup|confirm|disable)$/;
const passkeyWrite = /^\/api\/v1\/auth\/passkeys\/(?:registration\/(?:options|verify)|revoke)$/;
const managementEmail = /^\/api\/v1\/auth\/(?:totp|passkeys|admin)\/email\/(?:code|verify)$/;
const adminOptions =
  /^\/api\/v1\/(?:rbac|admin\/invitations|admin\/members\/[\da-fA-F]{8}(?:-[\da-fA-F]{4}){3}-[\da-fA-F]{12}|activities|gallery\/purge)\/step-up\/options$/;
const oauthRoute =
  /^\/api\/v1\/auth\/oauth\/(github|qq)\/(start|callback|step-up\/(?:options|verify))$/;
const oauthReturn =
  /^\/(?:account\?section=security)?#(github|qq)=(?:[A-Za-z0-9_-]{43}|denied|invalid|unavailable)$/;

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
    if (/^\/api\/v1\/auth\/(?:totp|passkeys|admin)\/email(?:\/|$)/.test(path)) {
      if (!managementEmail.test(path)) return "blocked";
      return r.method === "POST" ? "stepup" : "method";
    }
    if (/^\/api\/v1\/auth\/oauth\/(github|qq)\/step-up(?:\/|$)/.test(path))
      return oauthRoute.test(path) ? "stepup" : "blocked";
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
  if (kind === "browser" || kind === "stepup") {
    const incoming = r.headersIn.Cookie || "";
    const route = oauthRoute.exec(r.uri);
    if (!route && !/xca_(?:totp|passkey|admin)_verify/.test(incoming)) return incoming;
    const write = r.method === "POST";
    const totp = write
      ? totpWrite.test(r.uri)
      : r.method === "GET" && r.uri === "/api/v1/auth/totp/status";
    return incoming
      .split(";")
      .map((part) => part.trim())
      .filter((part) => {
        if (part.startsWith("__Host-xca_totp_verify=")) return totp;
        if (part.startsWith("__Host-xca_passkey_verify=")) return write && passkeyWrite.test(r.uri);
        if (part.startsWith("__Host-xca_admin_verify=")) return write && adminOptions.test(r.uri);
        if (/^xca_(?:totp|passkey|admin)_verify_dev=/.test(part)) return false;
        if (!route) return true;
        const match = /^__Host-xca_(github|qq)(?:_verify)?=/.exec(part);
        return !match || match[1] === route[1];
      })
      .join("; ");
  }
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

// A provider-specific flow or verification proof must never replace a portal session.
// 登录流程凭据和二次认证证明不得替换门户会话。
function authCookie(r, value) {
  if (r.method !== "POST" || r.variables.request_uri !== r.uri) return false;
  if (!Array.isArray(value) || value.length !== 1) return false;
  const cookie = value[0];
  if (r.uri === "/api/v1/auth/admin/email/verify")
    return r.status === 204 && cookie.startsWith("__Host-xca_admin_verify=");
  if (r.uri === "/api/v1/auth/passkeys/email/verify")
    return r.status === 204 && cookie.startsWith("__Host-xca_passkey_verify=");
  if (r.uri === "/api/v1/auth/totp/email/verify")
    return r.status === 204 && cookie.startsWith("__Host-xca_totp_verify=");
  if (r.uri === "/api/v1/auth/oauth/finish" || r.uri === "/api/v1/auth/oauth/unbind") {
    return (
      r.status === (r.uri.endsWith("/finish") ? 200 : 204) &&
      cookie.startsWith("__Host-xca_session=")
    );
  }
  const route = oauthRoute.exec(r.uri);
  if (!route) return false;
  if (route[2] === "start" && r.status === 200) return cookie.startsWith(`__Host-xca_${route[1]}=`);
  return (
    route[2] === "step-up/verify" &&
    r.status === 204 &&
    cookie.startsWith(`__Host-xca_${route[1]}_verify=`)
  );
}

function response(r) {
  const headers = r.variables.xca_route === "page" ? page : api;
  const keys = Object.keys(r.headersOut);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const name = key.toLowerCase();
    if (headers.includes(name)) continue;
    if (name === "set-cookie" && authCookie(r, r.headersOut[key])) continue;
    if (
      name === "set-cookie" &&
      /^\/api\/v1\/(auth\/(email\/verify|totp\/login|passkeys\/authentication\/verify|logout)|oidc\/(authorize|logout|decision|interaction))$/.test(
        r.uri,
      )
    )
      continue;
    if (name === "location" && r.method === "GET" && r.status === 303) {
      const route = oauthRoute.exec(r.uri);
      const location = oauthReturn.exec(r.headersOut[key]);
      if (route && route[2] === "callback" && location && location[1] === route[1]) continue;
    }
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
