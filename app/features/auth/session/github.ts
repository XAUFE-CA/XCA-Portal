import type { components } from "../../../../backend/api/openapi.generated";
import { isUUID } from "../../../utils/uuid";
import { forSubject } from "../../authorization/subject-fetch";
import {
  type AcceptedCode,
  type AuthFailure,
  acceptedFrom,
  type Fetcher,
  failure,
  type HttpResponse,
  retryAfter,
  send,
  sessionFrom,
} from "./http";

type Schema = components["schemas"];
export type GitHubBindings = Schema["OAuthBindings"];
export type GitHubChange =
  | { purpose: "login"; handle: string }
  | { purpose: "bind"; handle: string; userId: string }
  | { purpose: "unbind"; bindingId: string; userId: string };
export type GitHubFailure =
  | AuthFailure
  | {
      ok: false;
      code:
        | "step_up_required"
        | "invalid_or_expired_step_up"
        | "authentication_required"
        | "oauth_conflict"
        | "invalid_or_expired_authentication";
      retryAfterSeconds?: number;
    };
export type GitHubResult<T> = { ok: true; value: T } | GitHubFailure;
export type GitHubCompletion = Schema["OAuthLoginResponse"] | null;

export const githubBase = "/api/v1/auth/oauth";
export const opaqueHandle = /^[A-Za-z0-9_-]{43}$/;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function githubFailure(reply: HttpResponse): GitHubFailure {
  if (reply && record(reply.body) && record(reply.body.error)) {
    const { status } = reply.response;
    const { code } = reply.body.error;
    if (
      (status === 401 && code === "authentication_required") ||
      (status === 403 && code === "step_up_required") ||
      (status === 400 && code === "invalid_or_expired_step_up") ||
      (status === 400 && code === "invalid_or_expired_code") ||
      (status === 404 && code === "invalid_request") ||
      (status === 409 && code === "oauth_conflict") ||
      (status === 400 && code === "invalid_or_expired_authentication")
    )
      return { ok: false, code };
  }
  return failure(reply, "request");
}

export function githubOperation(command: GitHubChange) {
  const unbind = command.purpose === "unbind";
  const body: Schema["OAuthUnbindRequest"] | Schema["OAuthFinishRequest"] = unbind
    ? { binding_id: command.bindingId }
    : { purpose: command.purpose, handle: command.handle };
  return {
    path: `${githubBase}/${unbind ? "unbind" : "finish"}`,
    body,
    expectedUser: command.purpose === "login" ? null : command.userId,
    read(reply: HttpResponse) {
      if (command.purpose !== "login") {
        return reply?.response.status === 204
          ? { ok: true as const, value: null }
          : githubFailure(reply);
      }
      const identity = sessionFrom(reply);
      if (!identity || !record(reply?.body)) return githubFailure(reply);
      const { oidc_request } = reply.body;
      if (
        oidc_request !== undefined &&
        (typeof oidc_request !== "string" || !opaqueHandle.test(oidc_request))
      )
        return { ok: false as const, code: "service_unavailable" as const };
      const value = oidc_request ? { identity, oidc_request } : { identity };
      return { ok: true as const, value, identity };
    },
  };
}

function timestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

export async function getGitHubBindings(
  userId: string,
  signal: AbortSignal,
  fetcher: Fetcher = fetch,
): Promise<GitHubResult<GitHubBindings>> {
  const reply = await send(
    forSubject(fetcher, userId),
    `${githubBase}/bindings`,
    undefined,
    signal,
    15_000,
  );
  if (reply?.response.status !== 200 || !record(reply.body)) return githubFailure(reply);
  const { user_id, enabled, binding, verification } = reply.body;
  if (user_id !== userId) return { ok: false, code: "authentication_required" };
  if (
    typeof enabled !== "boolean" ||
    !record(verification) ||
    typeof verification.passkey !== "boolean" ||
    typeof verification.totp !== "boolean"
  )
    return { ok: false, code: "service_unavailable" };
  const status = {
    user_id,
    enabled,
    verification: { passkey: verification.passkey, totp: verification.totp },
  };
  if (binding === null) return { ok: true, value: { ...status, binding } };
  if (!record(binding)) return { ok: false, code: "service_unavailable" };
  const { id, provider, created_at, last_used_at } = binding;
  if (
    !isUUID(id) ||
    provider !== "github" ||
    !timestamp(created_at) ||
    (last_used_at !== null && !timestamp(last_used_at))
  )
    return { ok: false, code: "service_unavailable" };
  return {
    ok: true,
    value: { ...status, binding: { id, provider, created_at, last_used_at } },
  };
}

export type GitHubChallenge =
  | ({ method: "email" } & AcceptedCode)
  | ({ method: "passkey" } & Schema["PasskeyAuthenticationOptions"]);
export type GitHubProof = Schema["OAuthStepUpVerifyRequest"];

export function githubChallenge(
  method: GitHubChallenge["method"],
  reply: HttpResponse,
): GitHubResult<GitHubChallenge> {
  if (method === "email" && reply?.response.status === 202) {
    const accepted = acceptedFrom(reply.body);
    if (accepted && Date.parse(accepted.expires_at) > Date.now())
      return {
        ok: true,
        value: { method, ...accepted, retryAfterSeconds: retryAfter(reply.response.headers) },
      };
  }
  if (method !== "passkey" || reply?.response.status !== 200 || !record(reply.body))
    return githubFailure(reply);
  const { flow_id, publicKey } = reply.body;
  if (typeof flow_id !== "string" || !opaqueHandle.test(flow_id) || !record(publicKey))
    return { ok: false, code: "service_unavailable" };
  const { challenge, rpId, userVerification, timeout } = publicKey;
  if (
    typeof challenge !== "string" ||
    !/^[A-Za-z0-9_-]+$/.test(challenge) ||
    typeof rpId !== "string" ||
    !rpId ||
    userVerification !== "required" ||
    (timeout !== undefined &&
      (typeof timeout !== "number" || !Number.isSafeInteger(timeout) || timeout <= 0))
  )
    return { ok: false, code: "service_unavailable" };
  return {
    ok: true,
    value: { method, flow_id, publicKey: { challenge, rpId, userVerification, timeout } },
  };
}
