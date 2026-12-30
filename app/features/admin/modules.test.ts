import { expect, test } from "bun:test";
import type { Permission } from "../authorization/client";
import { adminModules, allowsModule, moduleAt } from "./modules";

const members: Permission[] = [
  "membership.read",
  "membership.status.manage",
  "department.assignment.manage",
  "invitation.read",
  "invitation.create",
  "invitation.revoke",
  "audit.membership.read",
];
const content: Permission[] = ["gallery.review", "gallery.purge", "gallery.audit.read"];
const access: Permission[] = [
  "rbac.catalog.read",
  "rbac.assignment.read",
  "rbac.assignment.grant",
  "rbac.assignment.revoke",
  "audit.rbac.read",
];

const activityGrants: Permission[] = [
  "activity.manage",
  "activity.publish",
  "activity.registration.manage",
  "activity.attendance.manage",
  "activity.audit.read",
];

test("navigation and member deep links follow the current effective grants, not previous access", () => {
  let grants: readonly Permission[] = members;
  const can = (p: Permission) => grants.includes(p);
  const visible = () =>
    adminModules.filter(({ path }) => allowsModule(moduleAt(path), can)).map(({ name }) => name);
  const member = moduleAt("/admin/members/e4b45068-a587-416e-aa3d-51bf987d6761");
  expect(visible()).toEqual(["overview", "members", "invitations", "audit"]);
  expect(allowsModule(member, can)).toBe(true);
  grants = [...members, ...activityGrants];
  expect(visible()).toEqual(["overview", "members", "invitations", "activities", "audit"]);
  expect(allowsModule(member, can)).toBe(true);
  grants = activityGrants;
  expect(visible()).toEqual(["activities"]);
  expect(allowsModule(member, can)).toBe(false);
  const reviews = moduleAt("/admin/gallery-reviews/");
  grants = ["gallery.review"];
  expect(visible()).toEqual(["galleryReviews"]);
  expect(allowsModule(reviews, can)).toBe(true);
  grants = ["gallery.purge"];
  expect(visible()).toEqual([]);
  grants = ["gallery.audit.read"];
  expect(visible()).toEqual(["galleryAudit"]);
  expect(allowsModule(reviews, can)).toBe(false);
  grants = content;
  expect(visible()).toEqual(["galleryReviews", "galleryAudit"]);
  expect(allowsModule(moduleAt("/admin/gallery-audit/"), can)).toBe(true);
  expect(allowsModule(member, can)).toBe(false);
  grants = [...members, ...content, ...activityGrants];
  expect(visible()).toEqual([
    "overview",
    "members",
    "invitations",
    "activities",
    "galleryReviews",
    "audit",
    "galleryAudit",
  ]);
  grants = [...grants, ...access];
  expect(visible()).toEqual([
    "overview",
    "members",
    "invitations",
    "activities",
    "galleryReviews",
    "roles",
    "audit",
    "galleryAudit",
  ]);
  grants = [];
  expect(visible()).toEqual([]);
});
