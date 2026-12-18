import type { components } from "../../../backend/api/openapi.generated";
import { isUUID } from "../../utils/uuid";
import { record } from "../authorization/assignment-records";

type Schemas = components["schemas"];
export type MemberSummary = Schemas["MemberSummary"];
export type MemberDetail = Schemas["MemberDetail"];
export type MemberPage = Schemas["MemberPage"];
export type Status = Schemas["MemberStatus"];
export type Department = Schemas["DepartmentSlug"];
export const membersPath = "/api/v1/admin/members";
export const departments = ["ai", "hardware", "networks", "events"] as const satisfies Department[];
const statuses = ["active", "suspended", "pending", "left"] as const satisfies Status[];
export const directoryStatuses = [...statuses, "none"] as const;
export const accountStatuses = ["active", "disabled"] as const;

function isOneOf<T extends string>(list: readonly T[], value: unknown): value is T {
  return list.some((item) => item === value);
}

function timestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function summary(value: unknown): value is MemberSummary {
  if (!record(value)) return false;
  const {
    user_id,
    login_name,
    real_name,
    account_status,
    membership_status,
    joined_at,
    department_slugs,
    version,
  } = value;
  return (
    isUUID(user_id) &&
    typeof login_name === "string" &&
    login_name.length > 0 &&
    typeof real_name === "string" &&
    /^[^\p{Cc}]{0,64}$/u.test(real_name) &&
    isOneOf(accountStatuses, account_status) &&
    isOneOf(directoryStatuses, membership_status) &&
    (joined_at === null || timestamp(joined_at)) &&
    Array.isArray(department_slugs) &&
    department_slugs.length <= departments.length &&
    department_slugs.every(
      (slug, i) => isOneOf(departments, slug) && department_slugs.indexOf(slug) === i,
    ) &&
    typeof version === "number" &&
    Number.isSafeInteger(version) &&
    (membership_status === "none" ? version === 0 : version > 0)
  );
}

function membershipCounts(value: unknown): value is MemberPage["statuses"] {
  return (
    record(value) &&
    Object.keys(value).length === directoryStatuses.length &&
    directoryStatuses.every((status) => {
      const count = value[status];
      return typeof count === "number" && Number.isSafeInteger(count) && count >= 0;
    })
  );
}

export function memberPage(raw: unknown): MemberPage | undefined {
  if (
    !record(raw) ||
    !Array.isArray(raw.members) ||
    raw.members.length > 50 ||
    !raw.members.every((row): row is MemberSummary => summary(row) && Object.keys(row).length === 8)
  )
    return;
  const { members, next_cursor, statuses, matched_accounts } = raw;
  if (
    !membershipCounts(statuses) ||
    typeof matched_accounts !== "number" ||
    !Number.isSafeInteger(matched_accounts) ||
    matched_accounts < members.length ||
    (next_cursor !== null && (!isUUID(next_cursor) || members.at(-1)?.user_id !== next_cursor))
  )
    return;
  return { members, next_cursor, statuses, matched_accounts };
}

function statusChange(row: unknown): row is Schemas["MemberStatusChange"] {
  return (
    record(row) &&
    Object.keys(row).length === 3 &&
    isOneOf(statuses, row.status) &&
    (row.previous_status === null || isOneOf(statuses, row.previous_status)) &&
    timestamp(row.changed_at)
  );
}

function departmentPeriod(row: unknown): row is Schemas["MemberDepartmentPeriod"] {
  return (
    record(row) &&
    Object.keys(row).length === 3 &&
    isOneOf(departments, row.department_slug) &&
    timestamp(row.assigned_at) &&
    (row.ended_at === null || timestamp(row.ended_at))
  );
}

export function memberDetail(raw: unknown, expectedId: string): MemberDetail | undefined {
  if (!record(raw) || Object.keys(raw).length !== 10) return;
  const { status_history, department_history } = raw;
  if (!summary(raw) || raw.user_id !== expectedId) return;
  if (
    !Array.isArray(status_history) ||
    status_history.length > 50 ||
    !status_history.every(statusChange) ||
    !Array.isArray(department_history) ||
    department_history.length > 50 ||
    !department_history.every(departmentPeriod)
  )
    return;
  return { ...raw, status_history, department_history };
}
