import type { components } from "../../../../backend/api/openapi.generated";
import type { GitHubChange, GitHubCompletion, GitHubResult } from "./github";
import type { AcceptedCode, AuthIdentity, AuthResult, Fetcher, PasskeyAuthResult } from "./http";

export type AuthSnapshot = {
  status: "unknown" | "checking" | "guest" | "authenticated" | "error";
  identity: AuthIdentity | null;
  needsReconciliation: boolean;
  profileRevision?: number;
};

export interface AuthClient {
  canCoordinateWrites(): Promise<boolean>;
  refreshIdentityAfterProfileUpdate(signal?: AbortSignal): Promise<void>;
  getSnapshot(): AuthSnapshot;
  notifyPasskeyInventory?(): void;
  codeRetryAfter(email: string): number;
  subscribe(listener: (snapshot: AuthSnapshot) => void): () => void;
  start(): () => void;
  getSession(signal?: AbortSignal): Promise<AuthResult<AuthIdentity | null>>;
  revalidateSession(): Promise<AuthResult<AuthIdentity | null>>;
  getSessionForDisplay?(signal?: AbortSignal): Promise<AuthResult<AuthIdentity | null>>;
  requestCode(
    input: components["schemas"]["EmailCodeRequest"],
    signal?: AbortSignal,
  ): Promise<AuthResult<AcceptedCode>>;
  verifyCode(
    input: components["schemas"]["EmailVerifyRequest"],
    signal?: AbortSignal,
  ): Promise<AuthResult<AuthIdentity>>;
  verifyTotp(
    input: components["schemas"]["TOTPLoginRequest"],
    signal?: AbortSignal,
  ): Promise<AuthResult<AuthIdentity>>;
  verifyPasskey(
    input: components["schemas"]["PasskeyAuthenticationRequest"],
    signal?: AbortSignal,
  ): Promise<PasskeyAuthResult<AuthIdentity>>;
  finishGitHub(command: GitHubChange, signal: AbortSignal): Promise<GitHubResult<GitHubCompletion>>;
  coordinateSensitive<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<AuthResult<T>>;
  notifySessionChange(): void;
  logout(signal?: AbortSignal, expectedUser?: string): Promise<AuthResult<null>>;
}

export interface AuthClientOptions {
  fetch?: Fetcher;
  timeoutMs?: number;
  window?: Pick<Window, "addEventListener" | "removeEventListener">;
  document?: Pick<Document, "addEventListener" | "removeEventListener" | "visibilityState">;
  createChannel?: () => BroadcastChannel;
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
}
