import type { components } from "../../../backend/api/openapi.generated";

type Schema = components["schemas"];
export type RoleBundle = Schema["RBACBundle"];
export type DelegableRole = Schema["DelegableRBACRole"];
export type RolePreset = DelegableRole | RoleBundle;

const operations = ["activity_admin", "content_admin", "membership_admin"] as const;

export const roleBundles = {
  operations_admin: operations,
  full_admin: ["access_admin", ...operations],
} as const satisfies Record<RoleBundle, readonly Schema["RBACRole"][]>;

export const rolePresets = [
  "membership_admin",
  "activity_admin",
  "content_admin",
  "operations_admin",
  "full_admin",
] as const satisfies readonly RolePreset[];

export function isRoleBundle(value: unknown): value is RoleBundle {
  return typeof value === "string" && Object.hasOwn(roleBundles, value);
}

export function isDelegableRole(value: unknown): value is DelegableRole {
  return operations.some((role) => role === value);
}
