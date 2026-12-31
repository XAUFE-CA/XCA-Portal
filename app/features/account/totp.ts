import type { components } from "../../../backend/api/openapi.generated";
import type { AuthClient } from "../auth/session/client";
import { send } from "../auth/session/http";
import { record } from "../authorization/assignment-records";
import { forSubject } from "../authorization/subject-fetch";

type Schema = components["schemas"];
export type TotpCommand =
  { action: "status" | "setup" } | { action: "confirm" | "disable"; code: string };
export type TotpResult =
  | ({ kind: "status" } & Schema["TOTPStatus"])
  | ({ kind: "setup" } & Schema["TOTPSetup"])
  | ({ kind: "recovery" } & Schema["TOTPConfirmation"])
  | { kind: "removed" }
  | { kind: "error"; code: TotpError };

type TotpError =
  | "authentication_required"
  | "recent_otp_required"
  | "invalid_or_expired_code"
  | "totp_conflict"
  | "rate_limited"
  | "write_coordination_unavailable"
  | "service_unavailable";

const unavailable: TotpResult = { kind: "error", code: "service_unavailable" };

function decode(action: TotpCommand["action"], status: number, body: unknown): TotpResult {
  if (status === 204 && action === "disable") return { kind: "removed" };
  if (!record(body)) return unavailable;
  if (status !== 200) {
    const code = record(body.error) && body.error.code;
    if (
      (status === 401 && code === "authentication_required") ||
      (status === 403 && code === "recent_otp_required") ||
      (status === 400 && code === "invalid_or_expired_code") ||
      (status === 409 && code === "totp_conflict") ||
      (status === 429 && code === "rate_limited")
    )
      return { kind: "error", code };
    return unavailable;
  }
  return decodeSuccess(action, body);
}

function decodeSuccess(action: TotpCommand["action"], body: Record<string, unknown>): TotpResult {
  if (action === "status") {
    const { enabled, bound, high_risk_ready, email_verified } = body;
    if (
      typeof enabled === "boolean" &&
      typeof bound === "boolean" &&
      typeof high_risk_ready === "boolean" &&
      typeof email_verified === "boolean"
    )
      return { kind: "status", enabled, bound, high_risk_ready, email_verified };
  } else if (action === "setup") {
    const { secret, uri } = body;
    if (
      typeof secret === "string" &&
      /^[A-Z2-7]+$/.test(secret) &&
      typeof uri === "string" &&
      uri.startsWith("otpauth://totp/")
    )
      return { kind: "setup", secret, uri };
  } else if (action === "confirm") {
    const codes = body.recovery_codes;
    if (
      Array.isArray(codes) &&
      codes.length &&
      codes.every((code) => typeof code === "string" && /^[0-9A-F]{20}$/.test(code))
    )
      return { kind: "recovery", recovery_codes: codes };
  }
  return unavailable;
}

export async function manageTotp(
  auth: AuthClient,
  userId: string,
  command: TotpCommand,
  signal: AbortSignal,
): Promise<TotpResult> {
  const request = async () => {
    const { action, ...fields } = command;
    const result = await send(
      forSubject(fetch, userId),
      `/api/v1/auth/totp/${action}`,
      action === "status" ? undefined : fields,
      signal,
      15_000,
    );
    return result ? decode(action, result.response.status, result.body) : unavailable;
  };
  if (command.action === "status") return request();
  const outcome = await auth.coordinateSensitive(async () => {
    const session = await auth.getSession(signal);
    if (signal.aborted || !session.ok || session.value?.user_id !== userId) return unavailable;
    return request();
  }, signal);
  if (outcome.ok) return outcome.value;
  return outcome.code === "write_coordination_unavailable"
    ? { kind: "error", code: outcome.code }
    : unavailable;
}
