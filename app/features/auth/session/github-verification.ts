import type { components } from "../../../../backend/api/openapi.generated";
import { forSubject } from "../../authorization/subject-fetch";
import {
  type GitHubChallenge,
  type GitHubProof,
  type GitHubResult,
  githubBase,
  githubChallenge,
  githubFailure,
} from "./github";
import { type Fetcher, type HttpResponse, send } from "./http";
import type { AuthClient } from "./types";

export class GitHubVerifier {
  constructor(
    private readonly auth: AuthClient,
    private readonly userId: string,
    private readonly fetcher: Fetcher = fetch,
  ) {}

  private async post<T>(
    path: "options" | "verify",
    body: components["schemas"]["OAuthStepUpOptionsRequest"] | GitHubProof,
    signal: AbortSignal,
    parse: (reply: HttpResponse) => GitHubResult<T>,
  ): Promise<GitHubResult<T>> {
    const result = await this.auth.coordinateSensitive(async (): Promise<GitHubResult<T>> => {
      const session = await this.auth.getSession(signal);
      if (!session.ok) return session;
      if (session.value?.user_id !== this.userId)
        return { ok: false, code: "authentication_required" };
      const reply = await send(
        forSubject(this.fetcher, this.userId),
        `${githubBase}/github/step-up/${path}`,
        body,
        signal,
        15_000,
      );
      signal.throwIfAborted();
      return parse(reply);
    }, signal);
    return result.ok ? result.value : result;
  }

  options(method: GitHubChallenge["method"], signal: AbortSignal) {
    return this.post("options", { method }, signal, (reply) => githubChallenge(method, reply));
  }

  verify(proof: GitHubProof, signal: AbortSignal) {
    return this.post<null>("verify", proof, signal, (reply) =>
      reply?.response.status === 204 ? { ok: true, value: null } : githubFailure(reply),
    );
  }
}
