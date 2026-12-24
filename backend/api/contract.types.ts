import type { components, operations } from "./openapi.generated";

type Equal<Left, Right> =
  (<Value>() => Value extends Left ? 1 : 2) extends <Value>() => Value extends Right ? 1 : 2
    ? true
    : false;
type Assert<Value extends true> = Value;
type CoverBytes = { "image/jpeg": Blob; "image/png": Blob };
type StoredCoverBytes = { "image/webp": Blob; "image/jpeg": Blob; "image/png": Blob };

export type ContractAssertions = [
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
      operations["requestEmailCode"]["responses"][202]["content"]["application/json"],
      components["schemas"]["EmailCodeAccepted"]
    >
  >,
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
  Assert<
    Equal<
      components["schemas"]["ActivityUpdateInput"]["cover_change"],
      { action: "set"; image_id: string } | { action: "remove" } | undefined
    >
  >,
];
