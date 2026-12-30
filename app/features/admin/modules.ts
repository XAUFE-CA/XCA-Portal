import type { Permission } from "../authorization/client";

export const adminModules = [
  { name: "overview", path: "/admin" },
  { name: "members", path: "/admin/members" },
  { name: "invitations", path: "/admin/invitations" },
  { name: "activities", path: "/admin/activities" },
  { name: "galleryReviews", path: "/admin/gallery-reviews" },
  { name: "roles", path: "/admin/roles" },
  { name: "audit", path: "/admin/audit" },
  { name: "galleryAudit", path: "/admin/gallery-audit" },
] as const;
export type AdminModule = (typeof adminModules)[number]["name"];

export function adminModuleIcon(name: AdminModule) {
  return name === "overview" ? "metrics" : name;
}

export function moduleAt(path: string): AdminModule | undefined {
  const base = path.replace(/\/$/, "");
  return adminModules.find(
    (item) => base === item.path || (item.name === "members" && base.startsWith(`${item.path}/`)),
  )?.name;
}

export function allowsModule(
  name: AdminModule | undefined,
  can: (permission: Permission) => boolean,
): boolean {
  switch (name) {
    case "members":
      return can("membership.read");
    case "invitations":
      return can("invitation.read");
    case "activities":
      return (
        can("activity.manage") ||
        can("activity.publish") ||
        can("activity.registration.manage") ||
        can("activity.attendance.manage")
      );
    case "roles":
      return can("rbac.catalog.read") || can("rbac.assignment.read");
    case "audit":
      return can("audit.membership.read") || can("audit.rbac.read");
    case "galleryReviews":
      return can("gallery.review");
    case "galleryAudit":
      return can("gallery.audit.read");
    case "overview":
      return can("membership.read") || can("rbac.assignment.read");
    default:
      return false;
  }
}
