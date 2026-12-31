import { getAuthClient } from "../auth/session/client";
import {
  type AcceptedCode,
  type AuthFailure,
  acceptedFrom,
  failure,
  retryAfter,
  send,
} from "../auth/session/http";
import { forSubject } from "../authorization/subject-fetch";

export type ManagementScope = "passkeys" | "totp" | "admin";
type Proof = { flow_id: string; code: string };
type Result =
  | AuthFailure
  | { ok: false; code: "authentication_required" }
  | { ok: true; challenge?: AcceptedCode };

export async function managementEmail(
  scope: ManagementScope,
  userId: string,
  proof: Proof | undefined,
  signal: AbortSignal,
): Promise<Result> {
  const auth = getAuthClient();
  const result = await auth.coordinateSensitive(async (): Promise<Result> => {
    const session = await auth.getSession(signal);
    if (!session.ok) return session;
    if (session.value?.user_id !== userId) return { ok: false, code: "authentication_required" };
    const reply = await send(
      forSubject(fetch, userId),
      `/api/v1/auth/${scope}/email/${proof ? "verify" : "code"}`,
      proof ?? {},
      signal,
      15_000,
    );
    if (reply?.response.status === 401) return { ok: false, code: "authentication_required" };
    if (proof && reply?.response.status === 204) return { ok: true };
    if (!proof && reply?.response.status === 202) {
      const accepted = acceptedFrom(reply.body);
      if (accepted && Date.parse(accepted.expires_at) > Date.now()) {
        return {
          ok: true,
          challenge: { ...accepted, retryAfterSeconds: retryAfter(reply.response.headers) },
        };
      }
    }
    return failure(reply, proof ? "verify" : "request");
  }, signal);
  return result.ok ? result.value : result;
}
