import type { components } from "../../../../backend/api/openapi.generated";
import { forSubject } from "../../authorization/subject-fetch";
import { type GitHubResult, githubBase, githubFailure, opaqueHandle } from "./github";
import { send } from "./http";
import type { AuthClient } from "./types";

type Start = { purpose: "login"; oidcRequest?: string } | { purpose: "bind"; userId: string };

export function authorizationURL(value: unknown, oidcRequest?: string): URL | undefined {
  if (typeof value !== "string") return;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return;
  }
  if (
    url.origin !== "https://github.com" ||
    url.pathname !== "/login/oauth/authorize" ||
    url.username ||
    url.password ||
    url.hash ||
    !url.search ||
    url.searchParams.has("oidc_request")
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

export async function startGitHub(
  auth: AuthClient,
  input: Start,
  signal: AbortSignal,
): Promise<GitHubResult<URL>> {
  const oidc = input.purpose === "login" ? input.oidcRequest : undefined;
  if (oidc !== undefined && !opaqueHandle.test(oidc)) return { ok: false, code: "invalid_request" };
  const result = await auth.coordinateSensitive(async (): Promise<GitHubResult<URL>> => {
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
      `${githubBase}/github/start`,
      body,
      signal,
      15_000,
    );
    if (reply?.response.status !== 200) return githubFailure(reply);
    const data = reply.body;
    const url = authorizationURL(
      data && typeof data === "object" && "authorization_url" in data && data.authorization_url,
      oidc,
    );
    return url ? { ok: true, value: url } : { ok: false, code: "service_unavailable" };
  }, signal);
  return result.ok ? result.value : result;
}
