import type { components } from "../../../backend/api/openapi.generated";
import { isUUID } from "../../utils/uuid";
import { record } from "../authorization/assignment-records";
import { setTimeRange } from "./audit";

type GalleryAuditEvent = components["schemas"]["GalleryAuditEvent"];
type GalleryAuditPage = components["schemas"]["GalleryAuditPage"];
export const galleryOperations = [
  "approved",
  "rejected",
  "withdrawn",
  "author_withdrawn",
  "superseded",
  "publication_withdrawn",
  "cancel_submission",
  "trash",
  "restore",
  "purge",
  "admin_purge",
  "auto_purge",
] as const satisfies readonly GalleryAuditEvent["operation"][];

export const blankGalleryFilters = {
  project_id: "",
  actor_id: "",
  operation: "",
  from: "",
  to: "",
};

function knownOperation(value: unknown): value is GalleryAuditEvent["operation"] {
  return galleryOperations.some((operation) => operation === value);
}

type SearchResult =
  | { query: string; error?: never }
  | { query?: never; error: "adminAudit.invalidId"; field: "project_id" | "actor_id" }
  | { query?: never; error: "adminAudit.invalidQuery" | "adminAudit.invalidTime" };

export function galleryAuditSearch(filters: typeof blankGalleryFilters): SearchResult {
  const params = new URLSearchParams();
  for (const field of ["project_id", "actor_id"] as const) {
    const id = filters[field].trim().toLowerCase();
    if (!id) continue;
    if (!isUUID(id)) return { error: "adminAudit.invalidId", field };
    params.set(field, id);
  }
  if (filters.operation) {
    if (!knownOperation(filters.operation)) return { error: "adminAudit.invalidQuery" };
    params.set("operation", filters.operation);
  }
  if (!setTimeRange(params, filters)) return { error: "adminAudit.invalidTime" };
  return { query: params.toString() };
}

function galleryEvent(value: unknown): value is GalleryAuditEvent {
  if (!record(value) || Object.keys(value).length !== 7) return false;
  const { id, project_id, root_id, actor_id, operation, reason, occurred_at } = value;
  return (
    isUUID(id) &&
    isUUID(project_id) &&
    isUUID(root_id) &&
    knownOperation(operation) &&
    (operation === "auto_purge" ? actor_id === null : isUUID(actor_id)) &&
    (reason === null || (typeof reason === "string" && /^.{0,500}$/su.test(reason))) &&
    typeof occurred_at === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(occurred_at) &&
    Number.isFinite(Date.parse(occurred_at))
  );
}

export function galleryAuditPage(raw: unknown): GalleryAuditPage | undefined {
  if (!record(raw) || Object.keys(raw).length !== 2) return;
  const { events, next_cursor } = raw;
  if (!Array.isArray(events) || events.length > 50 || !events.every(galleryEvent)) return;
  if (
    next_cursor !== null &&
    (!events.length ||
      typeof next_cursor !== "string" ||
      !/^[A-Za-z0-9_-]{1,100}$/.test(next_cursor))
  )
    return;
  return { events, next_cursor };
}
