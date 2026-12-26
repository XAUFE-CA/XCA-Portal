import type { components } from "../../../backend/api/openapi.generated";
import type { MessageKey } from "../../i18n";
import { SensitiveChange } from "../admin/member-change";
import { MemberFailure, type MemberResult } from "../admin/member-step-up";
import type { StepUpCredentials } from "../authorization/step-up";
import { forSubject } from "../authorization/subject-fetch";
import type { GallerySession } from "./gallery";

type Schema = components["schemas"];
export type PurgeCandidate = Schema["GalleryPurgeCandidate"];
type Target = Schema["GalleryPurgeTarget"];
const path = "/api/v1/gallery/purge";

export function purgeCandidates(session: GallerySession, signal: AbortSignal) {
  return $fetch<PurgeCandidate[]>(path, {
    headers: { "X-XCA-Expected-User": session.userId },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.any([session.signal, signal]),
    retry: 0,
    timeout: 12_000,
  });
}

export class GalleryPurge extends SensitiveChange<{ actor: string; target: Target }> {
  constructor(session: GallerySession, target: Target) {
    const actor = session.userId;
    super({ actor, target }, forSubject(fetch, actor), () => !session.signal.aborted);
  }

  protected run(credentials: StepUpCredentials) {
    if (credentials.method === "email_otp") throw new MemberFailure("invalidChange");
    const { target } = this.intent;
    return this.withProof({ path, target }, credentials, async (step_up_id) => {
      const body = { target, step_up_id } satisfies Schema["GalleryPurgeRequest"];
      await this.write("POST", path, body, 204);
      return "saved" as const;
    });
  }
}

export function purgeMessage(result: MemberResult): MessageKey {
  switch (result) {
    case "saved":
      return "vibe.purgeSuccess";
    case "conflict":
    case "notFound":
      return "vibe.purgeConflict";
    case "uncertain":
      return "vibe.purgeUnknown";
    case "sessionChanged":
      return "vibe.purgeSessionChanged";
    case "totpNotReady":
      return "vibe.purgeTotpNotReady";
    default:
      return `adminMembers.${result}`;
  }
}
