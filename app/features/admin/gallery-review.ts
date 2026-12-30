import type { components } from "../../../backend/api/openapi.generated";
import type { MessageKey } from "../../i18n";
import type { StepUpCredentials } from "../authorization/step-up";
import { SensitiveChange } from "./member-change";
import { MemberFailure, type MemberResult } from "./member-step-up";

type Schema = components["schemas"];
export type PurgeCandidate = Schema["GalleryPurgeCandidate"];
export type ReviewDecision = Extract<
  Schema["GalleryReview"]["decision"],
  "approved" | "rejected" | "withdrawn"
>;
export const galleryPaths = {
  pending: "/api/v1/gallery/reviews",
  approved: "/api/v1/gallery/projects",
  withdrawn: "/api/v1/gallery/purge",
} as const;

export class GalleryReview extends SensitiveChange<{
  actor: string;
  review: { projectId: string; decision: ReviewDecision; reason?: string };
}> {
  protected run() {
    return this.guarded(async () => {
      await this.write("POST", galleryPaths.pending, this.intent.review, 204);
      return "saved" as const;
    });
  }
}

export class GalleryPurge extends SensitiveChange<{
  actor: string;
  target: Schema["GalleryPurgeTarget"];
}> {
  protected run(credentials: StepUpCredentials) {
    if (credentials.method === "email_otp") throw new MemberFailure("invalidChange");
    const { target } = this.intent;
    const path = galleryPaths.withdrawn;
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
      return "galleryReview.purgeConflict";
    case "uncertain":
      return "galleryReview.purgeUnknown";
    case "totpNotReady":
      return "galleryReview.purgeTotpNotReady";
    default:
      return `adminMembers.${result}`;
  }
}
