import { ACCOUNT_ROUTE, SITE, TERMINAL_LOGIN_LINK } from "./site";

const links = {
  login: { href: TERMINAL_LOGIN_LINK, label: "account.signin", icon: "profile" },
  account: { href: ACCOUNT_ROUTE, label: "account.personal", icon: "profile" },
  activities: { href: SITE.routes.activities, label: "nav.activities", icon: "activities" },
} as const;

// The echo is a fixed mnemonic, not the failing URL or a message from the server.
// 回显只使用固定的错误代号，不显示请求地址或服务端返回的消息。
const pages = {
  400: { signal: "EINVAL", action: "activities" },
  401: { signal: "EAUTH", action: "login" },
  403: { signal: "EACCES", action: "account" },
  404: { signal: "ENOENT", action: "activities" },
  405: { signal: "EMETHOD", action: "activities" },
  406: { signal: "EFORMAT", action: "activities" },
  407: { signal: "EPROXYAUTH", action: "reload" },
  408: { signal: "ETIMEDOUT", action: "reload" },
  409: { signal: "ECONFLICT", action: "reload" },
  410: { signal: "EGONE", action: "activities" },
  412: { signal: "ESTALE", action: "reload" },
  413: { signal: "E2BIG", action: "activities" },
  414: { signal: "ENAMETOOLONG", action: "activities" },
  415: { signal: "EMEDIATYPE", action: "activities" },
  416: { signal: "ERANGE", action: "reload" },
  421: { signal: "EMISDIRECTED", action: "reload" },
  422: { signal: "EUNPROCESSABLE", action: "activities" },
  423: { signal: "ELOCKED", action: "reload" },
  425: { signal: "ETOOEARLY", action: "reload" },
  426: { signal: "EUPGRADE", action: "reload" },
  428: { signal: "EPRECONDITION", action: "reload" },
  429: { signal: "ERATELIMIT", action: "reload" },
  431: { signal: "EHEADERS", action: "activities" },
  451: { signal: "ERESTRICTED", action: "activities" },
  500: { signal: "EINTERNAL", action: "reload" },
  501: { signal: "ENOSYS", action: "activities" },
  502: { signal: "EBADGATEWAY", action: "reload" },
  503: { signal: "EUNAVAILABLE", action: "reload" },
  504: { signal: "EGATEWAYTIMEOUT", action: "reload" },
  505: { signal: "EHTTPVERSION", action: "activities" },
  507: { signal: "ENOSPC", action: "reload" },
  508: { signal: "ELOOP", action: "activities" },
  511: { signal: "ENETAUTH", action: "reload" },
  request: { signal: "EREQUEST", action: "activities" },
  server: { signal: "ESERVER", action: "reload" },
} as const;

export function resolveErrorPage(code: number) {
  const status = Number.isInteger(code) && code >= 400 && code < 600 ? code : 500;
  const fallback = status >= 500 ? "server" : "request";
  const scene = Object.hasOwn(pages, status) ? (status as keyof typeof pages) : fallback;
  const { signal, action } = pages[scene];
  return { status, scene, signal, link: action === "reload" ? null : links[action] };
}
