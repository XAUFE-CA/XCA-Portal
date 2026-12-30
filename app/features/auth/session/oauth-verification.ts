import type { components } from "../../../../backend/api/openapi.generated";
import { forSubject } from "../../authorization/subject-fetch";
import { type Fetcher, type HttpResponse, send } from "./http";
import {
  type OAuthChallenge,
  type OAuthProof,
  type OAuthProvider,
  type OAuthResult,
  oauthBase,
  oauthChallenge,
  oauthFailure,
} from "./oauth";
import type { AuthClient } from "./types";

export class OAuthVerifier {
  constructor(
    private readonly auth: AuthClient,
    private readonly userId: string,
    private readonly provider: OAuthProvider,
    private readonly fetcher: Fetcher = fetch,
  ) {}

  private async post<T>(
    path: "options" | "verify",
    body: components["schemas"]["OAuthStepUpOptionsRequest"] | OAuthProof,
    signal: AbortSignal,
    parse: (reply: HttpResponse) => OAuthResult<T>,
  ): Promise<OAuthResult<T>> {
    const result = await this.auth.coordinateSensitive(async (): Promise<OAuthResult<T>> => {
      const session = await this.auth.getSession(signal);
      if (!session.ok) return session;
      if (session.value?.user_id !== this.userId)
        return { ok: false, code: "authentication_required" };
      const reply = await send(
        forSubject(this.fetcher, this.userId),
        `${oauthBase}/${this.provider}/step-up/${path}`,
        body,
        signal,
        15_000,
      );
      signal.throwIfAborted();
      return parse(reply);
    }, signal);
    return result.ok ? result.value : result;
  }

  options(method: OAuthChallenge["method"], signal: AbortSignal) {
    return this.post("options", { method }, signal, (reply) => oauthChallenge(method, reply));
  }

  verify(proof: OAuthProof, signal: AbortSignal) {
    return this.post<null>("verify", proof, signal, (reply) =>
      reply?.response.status === 204 ? { ok: true, value: null } : oauthFailure(reply),
    );
  }
}
