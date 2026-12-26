import type { components } from "../../../backend/api/openapi.generated";

export type StepUpMethod = components["schemas"]["RBACStepUpRequest"]["method"];
export type StepUpCredentials =
  { method: "passkey" | "email_otp" } | { method: "totp"; code: string };

export function validTotpCode(code: unknown): code is string {
  return typeof code === "string" && /^[0-9]{6}$/.test(code);
}

export function stepUpCredentials(
  method: StepUpMethod,
  code?: string,
): StepUpCredentials | undefined {
  if (method === "passkey" || method === "email_otp") return { method };
  if (method === "totp" && validTotpCode(code)) return { method, code };
}
