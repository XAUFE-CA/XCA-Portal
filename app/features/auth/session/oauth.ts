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
export type OAuthProvider = Schema["OAuthProvider"];
export type OAuthBindings = Schema["OAuthBindings"];
export type OAuthChange = { provider: OAuthProvider } & (
  | { purpose: "login"; handle: string }
  | { purpose: "bind"; handle: string; userId: string }
  | { purpose: "unbind"; bindingId: string; userId: string }
);
export type OAuthFailure =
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
export type OAuthResult<T> = { ok: true; value: T } | OAuthFailure;
export type OAuthCompletion = Schema["OAuthLoginResponse"] | null;

export const oauthBase = "/api/v1/auth/oauth";
export const opaqueHandle = /^[A-Za-z0-9_-]{43}$/;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function oauthFailure(reply: HttpResponse): OAuthFailure {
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

export function oauthOperation(command: OAuthChange) {
  const unbind = command.purpose === "unbind";
  const body: Schema["OAuthUnbindRequest"] | Schema["OAuthFinishRequest"] = unbind
    ? { binding_id: command.bindingId }
    : { purpose: command.purpose, handle: command.handle };
  if (command.provider !== "github") body.provider = command.provider;
  return {
    path: `${oauthBase}/${unbind ? "unbind" : "finish"}`,
    body,
    expectedUser: command.purpose === "login" ? null : command.userId,
    read(reply: HttpResponse) {
      if (command.purpose !== "login") {
        return reply?.response.status === 204
          ? { ok: true as const, value: null }
          : oauthFailure(reply);
      }
      const identity = sessionFrom(reply);
      if (!identity || !record(reply?.body)) return oauthFailure(reply);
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

function providerStatus(value: unknown, expected: OAuthProvider): OAuthBindings["qq"] {
  if (!record(value) || typeof value.enabled !== "boolean") return;
  const { enabled, binding } = value;
  if (binding === null) return { enabled, binding };
  if (!record(binding)) return;
  const { id, provider, created_at, last_used_at } = binding;
  if (
    !isUUID(id) ||
    provider !== expected ||
    !timestamp(created_at) ||
    (last_used_at !== null && !timestamp(last_used_at))
  )
    return;
  return { enabled, binding: { id, provider: expected, created_at, last_used_at } };
}

export async function getOAuthBindings(
  userId: string,
  signal: AbortSignal,
  fetcher: Fetcher = fetch,
): Promise<OAuthResult<OAuthBindings>> {
  const reply = await send(
    forSubject(fetcher, userId),
    `${oauthBase}/bindings`,
    undefined,
    signal,
    15_000,
  );
  if (reply?.response.status !== 200 || !record(reply.body)) return oauthFailure(reply);
  const { user_id, verification } = reply.body;
  if (user_id !== userId) return { ok: false, code: "authentication_required" };
  const github = providerStatus(reply.body, "github");
  const qq = providerStatus(reply.body.qq, "qq");
  if (
    !github ||
    (reply.body.qq !== undefined && !qq) ||
    (qq?.binding && qq.binding.id === github.binding?.id) ||
    !record(verification) ||
    typeof verification.passkey !== "boolean" ||
    typeof verification.totp !== "boolean"
  )
    return { ok: false, code: "service_unavailable" };
  return {
    ok: true,
    value: {
      user_id,
      ...github,
      ...(qq && { qq }),
      verification: { passkey: verification.passkey, totp: verification.totp },
    },
  };
}

export type OAuthChallenge =
  | ({ method: "email" } & AcceptedCode)
  | ({ method: "passkey" } & Schema["PasskeyAuthenticationOptions"]);
export type OAuthProof = Schema["OAuthStepUpVerifyRequest"];

export function oauthChallenge(
  method: OAuthChallenge["method"],
  reply: HttpResponse,
): OAuthResult<OAuthChallenge> {
  if (method === "email" && reply?.response.status === 202) {
    const accepted = acceptedFrom(reply.body);
    if (accepted && Date.parse(accepted.expires_at) > Date.now())
      return {
        ok: true,
        value: { method, ...accepted, retryAfterSeconds: retryAfter(reply.response.headers) },
      };
  }
  if (method !== "passkey" || reply?.response.status !== 200 || !record(reply.body))
    return oauthFailure(reply);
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
