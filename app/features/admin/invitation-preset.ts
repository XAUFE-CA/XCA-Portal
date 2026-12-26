import type { components } from "../../../backend/api/openapi.generated";
import type { Translator } from "../../i18n";
import type { Role } from "../authorization/client";
import {
  isRoleBundle,
  type RolePreset,
  roleBundles,
  rolePresets,
} from "../authorization/role-presets";
import { departments } from "./member-records";

type Schema = components["schemas"];
export interface InvitationPreset {
  account_type: Schema["InvitationAccountType"];
  department_slugs: Schema["InvitationDepartments"];
  role_preset: Schema["InvitationRolePreset"];
}
export type RecordedPreset = Pick<
  Schema["AdminInvitation"],
  "account_type" | "department_slugs" | "roles"
>;

const grants = {
  membership_admin: ["membership_admin"],
  activity_admin: ["activity_admin"],
  content_admin: ["content_admin"],
  ...roleBundles,
} as const satisfies Record<RolePreset, readonly Role[]>;

export function portalPreset(): InvitationPreset {
  return { account_type: "portal", department_slugs: [], role_preset: "none" };
}

const legacyOperations = ["activity_admin", "membership_admin"] as const;
const legacyFull = ["access_admin", ...legacyOperations] as const;

function matchesRoles(roles: unknown, expected: readonly Role[]) {
  return (
    Array.isArray(roles) &&
    expected.length === roles.length &&
    expected.every((role, i) => role === roles[i])
  );
}

export function isLegacyFull(roles: unknown) {
  return matchesRoles(roles, legacyFull);
}

function legacySnapshot(roles: unknown) {
  return matchesRoles(roles, legacyOperations) || isLegacyFull(roles);
}

// Only an exact, ordered role set can identify the reviewed preset.
// 只有角色及其顺序完全一致时，才能认定为核对过的预设。
export function rolePresetFor(roles: unknown): InvitationPreset["role_preset"] | undefined {
  if (!Array.isArray(roles)) return;
  if (!roles.length) return "none";
  return rolePresets.find((key) => matchesRoles(roles, grants[key]));
}

function validDepartments(slugs: unknown): slugs is InvitationPreset["department_slugs"] {
  return (
    Array.isArray(slugs) &&
    slugs.length <= departments.length &&
    slugs.every((slug, index) => departments.includes(slug) && slugs.indexOf(slug) === index)
  );
}

export function validPreset(
  type: unknown,
  slugs: unknown,
  role: unknown,
): slugs is InvitationPreset["department_slugs"] {
  return (
    validDepartments(slugs) &&
    (type === "member" || (type === "portal" && !slugs.length && role === "none")) &&
    (role === "none" || rolePresets.some((key) => key === role))
  );
}

// Legacy snapshots are valid for reads and revocation, never for confirming a new grant.
// 旧邀请的角色快照仅用于读取和撤销，不能用来确认新授权。
export function validRecordedPreset(
  type: unknown,
  slugs: unknown,
  roles: unknown,
): slugs is RecordedPreset["department_slugs"] {
  return (
    (type === "member" && legacySnapshot(roles) && validDepartments(slugs)) ||
    validPreset(type, slugs, rolePresetFor(roles))
  );
}

export function capturePreset({ account_type, department_slugs, role_preset }: InvitationPreset) {
  const slugs = [...department_slugs].sort();
  Object.freeze(slugs);
  return { account_type, department_slugs: slugs, role_preset };
}

export function grantsContent({ role_preset }: InvitationPreset) {
  return role_preset !== "none" && grants[role_preset].some((role) => role === "content_admin");
}

export function describeRoles(t: Translator, role: RolePreset | readonly Role[]) {
  const roles = typeof role === "string" ? grants[role] : role;
  return roles.map((id) => t(`accountPermissions.${id}`)).join(t("adminMembers.separator"));
}

export function describePreset(t: Translator, preset: InvitationPreset | RecordedPreset) {
  const type = t(`adminInvitations.type.${preset.account_type}`);
  if (preset.account_type === "portal") return type;
  const names = preset.department_slugs.map((slug) => t(`adminMembers.department.${slug}`));
  const member = `${type} · ${names.join(t("adminMembers.separator")) || t("adminMembers.noDepartments")}`;
  if ("roles" in preset && legacySnapshot(preset.roles)) {
    const roles = describeRoles(t, preset.roles);
    return `${member} · ${t("adminInvitations.originalRoles", { roles })}`;
  }
  const role = "roles" in preset ? rolePresetFor(preset.roles) : preset.role_preset;
  if (!role) return t("adminInvitations.invalid.preset");
  if (role === "none") return member;
  const name = t(`accountPermissions.${role}`);
  const label = isRoleBundle(role)
    ? t("adminInvitations.bundle", { name, roles: describeRoles(t, role) })
    : name;
  return `${member} · ${label}`;
}
