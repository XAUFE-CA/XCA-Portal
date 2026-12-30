import type { components } from "../../../../backend/api/openapi.generated";
import { forSubject } from "../../authorization/subject-fetch";
import { send } from "./http";
import {
  type OAuthProvider,
  type OAuthResult,
  oauthBase,
  oauthFailure,
  opaqueHandle,
} from "./oauth";
import type { AuthClient } from "./types";

type Start = { provider: OAuthProvider } & (
  | { purpose: "login"; oidcRequest?: string }
  | { purpose: "bind"; userId: string }
);

const endpoints = {
  github: "https://github.com/login/oauth/authorize",
  qq: "https://graph.qq.com/oauth2.0/authorize",
};

export function authorizationURL(
  provider: OAuthProvider,
  value: unknown,
  origin: string,
  oidcRequest?: string,
): URL | undefined {
  if (
    typeof value !== "string" ||
    !value.startsWith(`${endpoints[provider]}?`) ||
    value.includes("#")
  )
    return;
  const url = new URL(value);
  const params = url.searchParams;
  if (!url.search || params.has("oidc_request")) return;
  if (
    provider === "qq" &&
    (params.size !== 4 ||
      params.get("response_type") !== "code" ||
      !/^[1-9][0-9]{0,19}$/.test(params.get("client_id") ?? "") ||
      !opaqueHandle.test(params.get("state") ?? "") ||
      params.get("redirect_uri") !== `${origin}${oauthBase}/qq/callback`)
  )
    return;
  if (oidcRequest) {
    if (url.href.includes(oidcRequest)) return;
    for (const [key, item] of url.searchParams) {
      if (key.includes(oidcRequest) || item.includes(oidcRequest)) return;
    }
  }
  return url;
}

export async function startOAuth(
  auth: AuthClient,
  input: Start,
  signal: AbortSignal,
): Promise<OAuthResult<URL>> {
  const oidc = input.purpose === "login" ? input.oidcRequest : undefined;
  if (oidc !== undefined && !opaqueHandle.test(oidc)) return { ok: false, code: "invalid_request" };
  const result = await auth.coordinateSensitive(async (): Promise<OAuthResult<URL>> => {
    const session = await auth.getSession(signal);
    if (!session.ok) return session;
    if (input.purpose === "login" && session.value)
      return { ok: false, code: "already_authenticated" };
    if (input.purpose === "bind" && input.userId !== session.value?.user_id)
      return { ok: false, code: "authentication_required" };
    const body: components["schemas"]["OAuthStartRequest"] = oidc
      ? { purpose: "login", oidc_request: oidc }
      : { purpose: input.purpose };
    const reply = await send(
      input.purpose === "bind" ? forSubject(fetch, input.userId) : fetch,
      `${oauthBase}/${input.provider}/start`,
      body,
      signal,
      15_000,
    );
    if (reply?.response.status !== 200) return oauthFailure(reply);
    const data = reply.body;
    const url = authorizationURL(
      input.provider,
      data && typeof data === "object" && "authorization_url" in data && data.authorization_url,
      window.location.origin,
      oidc,
    );
    return url ? { ok: true, value: url } : { ok: false, code: "service_unavailable" };
  }, signal);
  return result.ok ? result.value : result;
}
