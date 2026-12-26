import { expect, test } from "bun:test";
import type { components } from "../../../backend/api/openapi.generated";
import { blankGalleryFilters, galleryAuditPage, galleryAuditSearch } from "./gallery-audit";

type GalleryAuditEvent = components["schemas"]["GalleryAuditEvent"];

const event = {
  id: "b9eadfc3-60c3-4545-a070-715b79d16c30",
  project_id: "407ffd79-4f0d-4335-b6f9-201d4a15e1df",
  root_id: "32866a2d-3a4d-4b7f-ac9d-9ace3484a1e6",
  actor_id: "a7cbf7f5-3262-40a9-8d7e-02581c2da12f",
  operation: "rejected",
  reason: "𠮷".repeat(500),
  occurred_at: "2026-10-01T08:00:00.123456+08:00",
} satisfies GalleryAuditEvent;

test("content audit accepts version or root IDs and emits only applied gallery filters", () => {
  for (const id of [event.project_id, event.root_id]) {
    const result = galleryAuditSearch({
      ...blankGalleryFilters,
      project_id: ` ${id.toUpperCase()} `,
      actor_id: ` ${event.actor_id} `,
      operation: "admin_purge",
      from: "2026-01-01T08:00:00+08:00",
      to: "2026-04-01T00:00:00Z",
    });
    expect(Object.fromEntries(new URLSearchParams(result.query))).toEqual({
      project_id: id,
      actor_id: event.actor_id,
      operation: "admin_purge",
      from: "2026-01-01T00:00:00.000Z",
      to: "2026-04-01T00:00:00.000Z",
    });
  }
  const open = galleryAuditSearch({ ...blankGalleryFilters, to: "2026-06-01T11:30:00Z" });
  expect(Object.fromEntries(new URLSearchParams(open.query))).toEqual({
    to: "2026-06-01T11:30:00.000Z",
  });
});

test("invalid filters cannot silently broaden a content audit query", () => {
  for (const field of ["project_id", "actor_id"] as const) {
    const result = galleryAuditSearch({ ...blankGalleryFilters, [field]: "not-a-uuid" });
    expect(result).toEqual({ error: "adminAudit.invalidId", field });
  }
  for (const operation of ["membership.created", "role.granted", "purge&cursor=abc"]) {
    expect(galleryAuditSearch({ ...blankGalleryFilters, operation }).error).toBe(
      "adminAudit.invalidQuery",
    );
  }
  const from = "2026-01-01T00:00:00Z";
  for (const to of ["2026-04-01T00:00:00.001Z", "2025-12-31T23:59:59Z", "invalid"]) {
    expect(galleryAuditSearch({ ...blankGalleryFilters, from, to }).error).toBe(
      "adminAudit.invalidTime",
    );
  }
});

test("system cleanup has no actor and an unavailable reason stays null", () => {
  const cleanup = {
    ...event,
    id: "92fba939-37a9-4479-98dc-d8ac375d2644",
    operation: "auto_purge",
    reason: null,
    actor_id: null,
  } satisfies GalleryAuditEvent;
  const page = { events: [event, cleanup], next_cursor: "AZ_-az09" };
  expect(galleryAuditPage(page)).toEqual(page);
  for (const row of [
    { ...event, actor_id: null },
    { ...cleanup, actor_id: event.actor_id },
    { ...event, operation: "role.revoked" },
    { ...event, project_id: "invalid" },
    { ...event, root_id: null },
    { ...event, occurred_at: "2026-10-01" },
    { ...event, reason: `${event.reason}x` },
    { ...event, description: "private project text" },
  ]) {
    expect(galleryAuditPage({ ...page, events: [row] })).toBeUndefined();
  }
});

test("a malformed audit page is not an empty result or a usable cursor", () => {
  const empty = { events: [], next_cursor: null };
  expect(galleryAuditPage(empty)).toEqual(empty);
  for (const raw of [
    { events: null, next_cursor: null },
    { events: [event] },
    { events: [event], next_cursor: "a&actor_id=b" },
    { events: [event], next_cursor: "a".repeat(101) },
    { events: [], next_cursor: "AQ" },
    { events: Array(51).fill(event), next_cursor: null },
    { ...empty, projects: [] },
  ]) {
    expect(galleryAuditPage(raw)).toBeUndefined();
  }
});
