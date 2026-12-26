import { member } from "./account-center";

export const rolePermissions = {
  access_admin: [
    "rbac.catalog.read",
    "rbac.assignment.read",
    "rbac.assignment.grant",
    "rbac.assignment.revoke",
    "audit.rbac.read",
  ],
  activity_admin: [
    "activity.manage",
    "activity.publish",
    "activity.registration.manage",
    "activity.attendance.manage",
    "activity.audit.read",
  ],
  content_admin: ["gallery.review", "gallery.purge", "gallery.audit.read"],
  membership_admin: [
    "membership.read",
    "membership.status.manage",
    "department.assignment.manage",
    "invitation.read",
    "invitation.create",
    "invitation.revoke",
    "audit.membership.read",
  ],
};

export const fullRoles = [
  "access_admin",
  "activity_admin",
  "content_admin",
  "membership_admin",
] as const;

export function roleSnapshot(...roles: (keyof typeof rolePermissions)[]) {
  return {
    user_id: member.account.id,
    roles: roles.map((role) => ({ role, scope: { type: "global" } })),
    permissions: roles.flatMap((role) => rolePermissions[role]),
  };
}
