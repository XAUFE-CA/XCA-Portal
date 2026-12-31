import type { components, operations } from "./openapi.generated";

type Equal<Left, Right> =
  (<Value>() => Value extends Left ? 1 : 2) extends <Value>() => Value extends Right ? 1 : 2
    ? true
    : false;
type Assert<Value extends true> = Value;
type CoverBytes = { "image/jpeg": Blob; "image/png": Blob };
type StoredCoverBytes = { "image/webp": Blob; "image/jpeg": Blob; "image/png": Blob };

type PurgeOperation =
  | "listGalleryPurgeCandidates"
  | "purgeGalleryProject"
  | "getGalleryPurgeStepUpOptions"
  | "verifyGalleryPurgeStepUp";
type PurgeTarget = components["schemas"]["GalleryPurgeTarget"];
type DelegableRole = "activity_admin" | "content_admin" | "membership_admin";
type CandidateQuery = NonNullable<operations["listRBACCandidates"]["parameters"]["query"]>;
type Invitation = components["schemas"]["AdminInvitation"];
type OAuthChange = "finishOAuth" | "unbindOAuth";
type OAuthVerify = "verifyOAuthStepUp" | "verifyQQOAuthStepUp";
type OAuthStepUp = OAuthVerify | "getOAuthStepUpOptions" | "getQQOAuthStepUpOptions";
type ManagementCode = "requestTOTPEmailCode" | "requestPasskeyEmailCode" | "requestAdminEmailCode";
type ManagementVerify = "verifyTOTPEmailCode" | "verifyPasskeyEmailCode" | "verifyAdminEmailCode";

export type ContractAssertions = [
  Assert<Equal<components["schemas"]["RBACGrant"]["role"], DelegableRole>>,
  Assert<Equal<CandidateQuery["role"], DelegableRole | undefined>>,
  Assert<Equal<Invitation["roles"][number], DelegableRole | "access_admin">>,
  Assert<Equal<Extract<keyof Invitation, `approval_${string}` | "role_preset">, never>>,
  Assert<
    Equal<
      components["schemas"]["InvitationRolePreset"],
      "none" | DelegableRole | components["schemas"]["RBACBundle"]
    >
  >,
  Assert<
    Equal<components["schemas"]["Session"]["identity"], components["schemas"]["Identity"] | null>
  >,
  Assert<
    Equal<
      components["schemas"]["AuthenticatedSession"]["identity"],
      components["schemas"]["Identity"]
    >
  >,
  Assert<
    Equal<
      operations[
        | "requestEmailCode"
        | ManagementCode]["responses"][202]["content"]["application/json"],
      components["schemas"]["EmailCodeAccepted"]
    >
  >,
  Assert<Equal<components["schemas"]["TOTPStatus"]["email_verified"], boolean>>,
  Assert<
    Equal<
      operations[ManagementCode | ManagementVerify]["parameters"]["header"]["X-XCA-Expected-User"],
      string
    >
  >,
  Assert<
    Equal<
      operations["verifyTOTPEmailCode"]["requestBody"]["content"]["application/json"],
      { flow_id: string; code: string }
    >
  >,
  Assert<
    Equal<
      operations["verifyPasskeyEmailCode"]["requestBody"]["content"]["application/json"],
      { flow_id: string; code: string }
    >
  >,
  Assert<
    Equal<
      operations["verifyAdminEmailCode"]["requestBody"]["content"]["application/json"],
      { flow_id: string; code: string }
    >
  >,
  Assert<Equal<operations[ManagementVerify]["responses"][204]["content"], undefined>>,
  Assert<Equal<operations[ManagementVerify]["responses"][204]["headers"]["Set-Cookie"], string>>,
  Assert<Equal<operations[OAuthStepUp]["parameters"]["header"]["X-XCA-Expected-User"], string>>,
  Assert<
    Equal<
      operations[OAuthChange]["requestBody"]["content"]["application/json"]["provider"],
      "github" | "qq" | undefined
    >
  >,
  Assert<
    Equal<
      operations[OAuthVerify]["requestBody"]["content"]["application/json"],
      | { method: "email"; flow_id: string; code: string }
      | { method: "totp"; code: string }
      | {
          method: "passkey";
          flow_id: string;
          credential: components["schemas"]["PasskeyAssertionCredential"];
        }
    >
  >,
  Assert<Equal<operations[OAuthVerify]["responses"][204]["content"], undefined>>,
  Assert<Equal<operations["logout"]["responses"][204]["content"], undefined>>,
  Assert<
    Equal<
      components["schemas"]["VerifyError"]["error"]["code"],
      "invalid_request" | "invalid_or_expired_code"
    >
  >,
  Assert<Equal<components["schemas"]["RateLimitedError"]["error"]["code"], "rate_limited">>,
  Assert<Equal<components["schemas"]["UnavailableError"]["error"]["code"], "service_unavailable">>,
  Assert<Equal<operations["uploadCover"]["requestBody"]["content"], CoverBytes>>,
  Assert<Equal<operations["uploadActivityCover"]["requestBody"]["content"], CoverBytes>>,
  Assert<Equal<operations["getMediaImage"]["responses"][200]["content"], StoredCoverBytes>>,
  Assert<
    Equal<
      operations["uploadCover"]["responses"][201]["content"]["application/json"]["content_type"],
      "image/webp"
    >
  >,
  Assert<
    Equal<
      operations["uploadActivityCover"]["responses"][201]["content"]["application/json"]["content_type"],
      "image/webp"
    >
  >,
  Assert<Equal<components["schemas"]["MediaReceipt"]["content_type"], keyof StoredCoverBytes>>,
  Assert<Equal<components["schemas"]["MediaImage"]["content_type"], keyof StoredCoverBytes>>,
  Assert<
    Equal<
      components["schemas"]["GalleryProject"]["thumbnailImage"],
      components["schemas"]["MediaImage"] | undefined
    >
  >,
  Assert<
    Equal<
      components["schemas"]["ActivitySummary"]["cover_image"],
      components["schemas"]["MediaImage"] | undefined
    >
  >,
  Assert<Equal<operations["abandonMediaUpload"]["responses"][204]["content"], undefined>>,
  Assert<Equal<operations["uploadCover"]["parameters"]["header"]["X-XCA-Expected-User"], string>>,
  Assert<
    Equal<
      operations["submitGalleryProject"]["parameters"]["header"]["X-XCA-Expected-User"],
      string | undefined
    >
  >,
  Assert<Equal<components["schemas"]["GallerySubmission"]["thumbnailImageId"], string | undefined>>,
  Assert<Equal<components["schemas"]["GallerySubmission"]["revisionOf"], string | undefined>>,
  Assert<Equal<components["schemas"]["GalleryProject"]["revisionOf"], string | undefined>>,
  Assert<Equal<components["schemas"]["GalleryProject"]["publicationId"], string | undefined>>,
  Assert<Equal<components["schemas"]["GalleryProject"]["authorWithdrawn"], boolean | undefined>>,
  Assert<Equal<components["schemas"]["GalleryProject"]["replaced"], boolean | undefined>>,
  Assert<Equal<components["schemas"]["GalleryProject"]["purgeAt"], string | undefined>>,
  Assert<Equal<components["schemas"]["GalleryMine"]["canPurge"], boolean | undefined>>,
  Assert<
    Equal<operations["listGalleryAudit"]["parameters"]["header"]["X-XCA-Expected-User"], string>
  >,
  Assert<
    Equal<
      operations["listGalleryAudit"]["responses"][200]["content"]["application/json"],
      { events: components["schemas"]["GalleryAuditEvent"][]; next_cursor: string | null }
    >
  >,
  Assert<
    Equal<
      components["schemas"]["GalleryAuditEvent"],
      {
        id: string;
        project_id: string;
        root_id: string;
        actor_id: string | null;
        operation: components["schemas"]["GalleryAuditOperation"];
        reason: string | null;
        occurred_at: string;
      }
    >
  >,
  Assert<Equal<operations[PurgeOperation]["parameters"]["header"]["X-XCA-Expected-User"], string>>,
  Assert<
    Equal<
      operations["listGalleryPurgeCandidates"]["responses"][200]["content"]["application/json"],
      components["schemas"]["GalleryPurgeCandidate"][]
    >
  >,
  Assert<
    Equal<
      operations["getGalleryPurgeStepUpOptions"]["requestBody"]["content"]["application/json"],
      | { target: PurgeTarget; method: "passkey" }
      | { target: PurgeTarget; method: "totp"; code: string }
    >
  >,
  Assert<
    Equal<
      operations["purgeGalleryProject"]["requestBody"]["content"]["application/json"],
      { target: PurgeTarget; step_up_id: string }
    >
  >,
  Assert<Equal<operations["verifyGalleryPurgeStepUp"]["responses"][204]["content"], undefined>>,
  Assert<Equal<operations["purgeGalleryProject"]["responses"][204]["content"], undefined>>,
  Assert<
    Equal<
      components["schemas"]["GalleryMine"]["trash"],
      components["schemas"]["GalleryList"] | undefined
    >
  >,
  Assert<
    Equal<
      components["schemas"]["GalleryReview"]["decision"],
      | "approved"
      | "rejected"
      | "withdrawn"
      | "author_withdrawn"
      | "cancel_submission"
      | "trash"
      | "restore"
      | "purge"
    >
  >,
  Assert<Equal<components["schemas"]["GalleryReview"]["confirmationName"], string | undefined>>,
  Assert<Equal<operations["reviewGalleryProject"]["responses"][204]["content"], undefined>>,
  Assert<
    Equal<
      components["schemas"]["GalleryProject"]["previous"],
      | (components["schemas"]["GalleryContent"] & {
          thumbnailImage?: components["schemas"]["MediaImage"];
        })
      | undefined
    >
  >,
  Assert<
    Equal<
      components["schemas"]["ActivityUpdateInput"]["cover_change"],
      { action: "set"; image_id: string } | { action: "remove" } | undefined
    >
  >,
];
