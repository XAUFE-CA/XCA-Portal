import { isIP } from "node:net";
import {
  getRequestWebStream,
  type H3Event,
  removeResponseHeader,
  sendProxy,
  setResponseHeader,
  setResponseStatus,
} from "h3";

const METADATA: Record<string, string> = {
  "/.well-known/openid-configuration": "/api/v1/oidc/openid-configuration",
  "/.well-known/oauth-authorization-server": "/api/v1/oidc/oauth-authorization-server",
};
const PUBLIC_ENDPOINTS = [...Object.values(METADATA), "/api/v1/oidc/jwks"];
const CLIENT_ENDPOINTS = ["/api/v1/oidc/token", "/api/v1/oidc/userinfo", "/api/v1/oidc/revoke"];
const PUBLIC_HEADERS = ["accept", "content-type", "content-length", "origin"];
const CLIENT_HEADERS = [...PUBLIC_HEADERS, "authorization"];
const BROWSER_HEADERS = [
  ...PUBLIC_HEADERS,
  "cookie",
  "x-xca-auth-operation",
  "x-xca-expected-user",
];
const STEP_UP_HEADERS = [...PUBLIC_HEADERS, "cookie", "x-xca-expected-user"];
const TOTP_PREFIX = "/api/v1/auth/totp/";
const PASSKEY_PREFIX = "/api/v1/auth/passkeys/";
const MANAGEMENT_EMAIL = /^\/api\/v1\/auth\/(totp|passkeys|admin)\/email\/(code|verify)$/;
const ADMIN_OPTIONS =
  /^\/api\/v1\/(?:rbac|admin\/invitations|admin\/members\/[\da-fA-F]{8}(?:-[\da-fA-F]{4}){3}-[\da-fA-F]{12}|activities|gallery\/purge)\/step-up\/options$/;
const TOTP_WRITE = /^\/api\/v1\/auth\/totp\/(?:setup|confirm|disable)$/;
const PASSKEY_WRITE = /^\/api\/v1\/auth\/passkeys\/(?:registration\/(?:options|verify)|revoke)$/;
const OAUTH_PREFIX = "/api/v1/auth/oauth/";
const OAUTH_ROUTE =
  /^\/api\/v1\/auth\/oauth\/(github|qq)\/(start|callback|step-up\/(?:options|verify))$/;
const OAUTH_RETURN =
  /^\/(?:account\?section=security)?#(github|qq)=(?:[A-Za-z0-9_-]{43}|denied|invalid|unavailable)$/;
const PULSE_DISPLAY_HEADERS = [...BROWSER_HEADERS, "x-xca-pulse-display"];
const PULSE_DISPLAY_ROUTE = /^\/api\/v1\/activities\/[^/]+\/pulse\/display$/;
const RESPONSE_HEADERS: Record<string, true> = {
  allow: true,
  "content-disposition": true,
  "content-security-policy": true,
  "content-type": true,
  location: true,
  pragma: true,
  "retry-after": true,
  "www-authenticate": true,
  "x-content-type-options": true,
  "x-frame-options": true,
  "x-xca-passkey-operation-outcome": true,
};

export function oidcMetadataTarget(path: string) {
  const name = path.split("?", 1)[0] ?? "";
  return Object.hasOwn(METADATA, name) ? METADATA[name] : undefined;
}

function requestHeaders(pathname: string, method?: string) {
  if (CLIENT_ENDPOINTS.includes(pathname)) return CLIENT_HEADERS;
  if (PUBLIC_ENDPOINTS.includes(pathname)) return PUBLIC_HEADERS;
  if (/^\/api\/v1\/auth\/(?:totp|passkeys|admin)\/email(?:\/|$)/.test(pathname))
    return method === "POST" && MANAGEMENT_EMAIL.test(pathname)
      ? STEP_UP_HEADERS
      : PUBLIC_HEADERS;
  if (pathname.startsWith(OAUTH_PREFIX)) {
    const route = OAUTH_ROUTE.exec(pathname);
    if (route) return route[2]?.startsWith("step-up/") ? STEP_UP_HEADERS : BROWSER_HEADERS;
    if (!["finish", "unbind", "bindings"].includes(pathname.slice(OAUTH_PREFIX.length)))
      return PUBLIC_HEADERS;
  }
  return method === "GET" && PULSE_DISPLAY_ROUTE.test(pathname)
    ? PULSE_DISPLAY_HEADERS
    : BROWSER_HEADERS;
}

// Resolves and validates a same-origin /api/v1/ upstream URL while blocking path traversal.
// 解析并校验同源 /api/v1/ 上游目标地址，阻断路径穿越与非预期目标。
export function resolveUpstreamTarget(backendApi: string, eventPath: string): URL | null {
  try {
    const upstream = new URL(backendApi);
    if (
      !["http:", "https:"].includes(upstream.protocol) ||
      upstream.username ||
      upstream.password ||
      upstream.pathname !== "/" ||
      upstream.search ||
      upstream.hash ||
      !eventPath.startsWith("/api/v1/")
    ) {
      return null;
    }
    const target = new URL(eventPath, upstream);
    // Go and the proxy must classify the same unescaped, canonical path.
    // Go 与代理必须按相同的未转义规范路径选择凭据。
    if (
      target.origin !== upstream.origin ||
      target.pathname !== eventPath.split("?", 1)[0] ||
      target.pathname.includes("%") ||
      target.pathname.includes("//") ||
      eventPath.includes("#")
    ) {
      return null;
    }
    return target;
  } catch {
    return null;
  }
}

export interface ForwardHeaderInput {
  method?: string;
  pathname: string;
  getHeader: (name: string) => string | undefined;
  peerAddress?: string;
  proxySecret?: string;
  trustEdgeOneIp: boolean;
}

// Builds allowlisted upstream headers, injecting the server-only proxy secret and trusted client IP.
// 构建白名单上游请求头，仅注入服务端私有的代理密钥与受信任边界校验后的客户端 IP。
export function buildForwardHeaders(input: ForwardHeaderInput): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const name of requestHeaders(input.pathname, input.method)) {
    const value = input.getHeader(name);
    if (!value) continue;
    if (
      name === "cookie" &&
      (input.pathname.startsWith(OAUTH_PREFIX) || /xca_(?:totp|passkey|admin)_verify/.test(value))
    ) {
      const route = OAUTH_ROUTE.exec(input.pathname);
      const write = input.method === "POST";
      const totp = write
        ? TOTP_WRITE.test(input.pathname)
        : input.method === "GET" && input.pathname === `${TOTP_PREFIX}status`;
      const scoped = value
        .split(";")
        .map((part) => part.trim())
        .filter((part) => {
          if (/^(?:__Host-)?xca_totp_verify(?:_dev)?=/.test(part)) return totp;
          if (/^(?:__Host-)?xca_passkey_verify(?:_dev)?=/.test(part))
            return write && PASSKEY_WRITE.test(input.pathname);
          if (/^(?:__Host-)?xca_admin_verify(?:_dev)?=/.test(part))
            return write && ADMIN_OPTIONS.test(input.pathname);
          if (!route) return true;
          const match = /^(?:__Host-)?xca_(github|qq)(?:_verify)?(?:_dev)?=/.exec(part);
          return !match || match[1] === route[1];
        })
        .join("; ");
      if (scoped) headers[name] = scoped;
      continue;
    }
    headers[name] = value;
  }
  const secret = String(input.proxySecret ?? "").trim();
  if (secret && !/[\r\n]/.test(secret)) {
    headers["x-xca-proxy-secret"] = secret;
  }
  const clientIp = input.trustEdgeOneIp
    ? input.getHeader("eo-connecting-ip")?.trim()
    : input.peerAddress?.trim();
  if (clientIp && isIP(clientIp)) {
    headers["x-forwarded-for"] = clientIp;
  }
  return headers;
}

interface ProxyConfig {
  backendApi: string;
  backendProxySecret: string;
  trustEdgeoneIp: string | boolean;
}

function protectResponse(event: H3Event) {
  setResponseHeader(event, "Cache-Control", "no-store");
  setResponseHeader(event, "Referrer-Policy", "no-referrer");
}

// Keep the original query only in the upstream target, not in H3 error and response hooks.
// 仅为上游保留原始查询，避免 H3 在处理错误和响应时记录退出提示。
function redactProxyQuery(event: H3Event) {
  const end = event.path.indexOf("?");
  if (end < 0) return;
  const pathname = event.path.slice(0, end);
  event._path = pathname;
  event.node.req.url = pathname;
  event.node.req.originalUrl = pathname;
  event.web = undefined;
}

// Verification may issue only the matching proof, never a replacement session.
// 验证成功只允许签发对应的证明，不得替换会话。
function filterAuthResponse(event: H3Event, target: URL, response: Response) {
  const route = OAUTH_ROUTE.exec(target.pathname);
  const { headers, status } = response;
  if (headers.has("location")) {
    const location = OAUTH_RETURN.exec(headers.get("location") ?? "");
    if (
      event.method !== "GET" ||
      status !== 303 ||
      route?.[2] !== "callback" ||
      location?.[1] !== route[1]
    )
      removeResponseHeader(event, "location");
  }
  if (!headers.has("set-cookie")) return;
  let name: string | undefined;
  if (event.method === "POST" && !target.search) {
    const email = MANAGEMENT_EMAIL.exec(target.pathname);
    if (email?.[2] === "verify" && status === 204)
      name = email[1] === "passkeys" ? "passkey_verify" : `${email[1]}_verify`;
    if (route?.[2] === "start" && status === 200) name = route[1];
    if (route?.[2] === "step-up/verify" && status === 204) name = `${route[1]}_verify`;
    if (
      (target.pathname === `${OAUTH_PREFIX}finish` && status === 200) ||
      (target.pathname === `${OAUTH_PREFIX}unbind` && status === 204)
    )
      name = "session";
  }
  const cookies = event.node.res.getHeader("set-cookie");
  if (
    !name ||
    !Array.isArray(cookies) ||
    cookies.length !== 1 ||
    !(
      cookies[0]?.startsWith(`__Host-xca_${name}=`) ||
      (target.protocol === "http:" && cookies[0]?.startsWith(`xca_${name}_dev=`))
    )
  )
    removeResponseHeader(event, "set-cookie");
}

export async function sendBackendProxy(
  event: H3Event,
  config: ProxyConfig,
  path = event.node.req.url ?? event.path,
) {
  redactProxyQuery(event);
  protectResponse(event);
  const unavailable = () => {
    setResponseStatus(event, 503, "Service Unavailable");
    return { error: { code: "service_unavailable" } };
  };
  if (process.env.XCA_DISABLE_BACKEND_PROXY === "1") {
    setResponseStatus(event, 404);
    return { error: { code: "not_found" } };
  }
  const target = resolveUpstreamTarget(config.backendApi, path);
  if (!target) return unavailable();
  // Do not silently strip an unsupported content coding before the media service checks the bytes.
  // 图片接口只接收未编码的正文，不能在转发时悄悄剥离编码声明。
  if (
    event.method === "PUT" &&
    target.pathname.startsWith("/api/v1/media/uploads/") &&
    event.headers.has("content-encoding")
  ) {
    setResponseStatus(event, 415);
    return { error: { code: "invalid_request" } };
  }

  const headers = buildForwardHeaders({
    method: event.method,
    pathname: target.pathname,
    getHeader: (name) => event.headers.get(name) ?? undefined,
    peerAddress: event.node.req.socket?.remoteAddress,
    proxySecret: config.backendProxySecret,
    trustEdgeOneIp: String(config.trustEdgeoneIp) === "true",
  });
  const allowlisted = requestHeaders(target.pathname, event.method);
  const browser = allowlisted.includes("cookie");
  try {
    const body = getRequestWebStream(event);
    // Unlike proxyRequest, sendProxy does not merge the incoming headers back into the request.
    // 使用 sendProxy，避免 proxyRequest 将已剔除的请求头合并回上游请求。
    return await sendProxy(event, target.href, {
      fetchOptions: {
        method: event.method,
        headers,
        body,
        duplex: body ? "half" : undefined,
        redirect: "manual",
        signal: AbortSignal.timeout(15_000),
      },
      onResponse(event, response) {
        for (const name of response.headers.keys()) {
          if (Object.hasOwn(RESPONSE_HEADERS, name) || (name === "set-cookie" && browser)) continue;
          removeResponseHeader(event, name);
        }
        if (
          target.pathname.startsWith(OAUTH_PREFIX) ||
          target.pathname.startsWith("/api/v1/auth/admin/") ||
          ADMIN_OPTIONS.test(target.pathname) ||
          (target.pathname.startsWith(PASSKEY_PREFIX) &&
            target.pathname !== `${PASSKEY_PREFIX}authentication/verify`) ||
          (target.pathname.startsWith(TOTP_PREFIX) && target.pathname !== `${TOTP_PREFIX}login`)
        )
          filterAuthResponse(event, target, response);
        protectResponse(event);
      },
    });
  } catch {
    if (event.node.res.headersSent) return event.node.res.destroy();
    removeResponseHeader(event, "location");
    removeResponseHeader(event, "set-cookie");
    return unavailable();
  }
}
