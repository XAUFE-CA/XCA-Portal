import type { MessageKey } from "~/i18n";
import type { ActivityCheckpoint, ActivityParticipantCandidate, ActivityStatus } from "./types";

export type ManualPickMode = "register" | "checkin" | "organizer";

export const MAX_MANUAL_BATCH = 50;

// Space writes within the Go activity handler's six requests per second per source.
// 按 Go 活动接口每个来源每秒 6 次的限额安排写入间隔。
export function manualRegistrationDelay(elapsedMs: number): number {
  return Math.max(0, Math.ceil(1000 / 6 - elapsedMs));
}

export type CandidateBlockReason =
  "already_registered" | "already_checked_in" | "already_selected" | "ineligible";

// Evaluate one shared availability rule set across console and admin manual action dialogs.
// 在现场控制台与后台活动管理之间复用同一套候选人可选判定规则。
export function candidateBlockReason(
  candidate: Pick<
    ActivityParticipantCandidate,
    "user_id" | "eligible" | "registration_status" | "checked_in"
  >,
  mode: ManualPickMode,
  excludeIds: ReadonlySet<string> = new Set(),
): CandidateBlockReason | undefined {
  if (excludeIds.has(candidate.user_id)) return "already_selected";
  if (!candidate.eligible) return "ineligible";
  if (mode === "register" && candidate.registration_status === "registered") {
    return "already_registered";
  }
  if (mode === "checkin" && candidate.checked_in) return "already_checked_in";
  return undefined;
}

export function blockReasonMessageKey(reason: CandidateBlockReason): MessageKey {
  switch (reason) {
    case "already_registered":
      return "activity.manual.alreadyRegistered";
    case "already_checked_in":
      return "activity.manual.alreadyCheckedIn";
    case "already_selected":
      return "activity.manual.alreadySelected";
    case "ineligible":
      return "activity.manual.ineligible";
  }
}

export function canManuallyRegister(activityStatus: ActivityStatus): boolean {
  return activityStatus === "published";
}

export function needsManualRegistration(
  candidate: Pick<ActivityParticipantCandidate, "registration_status"> | undefined,
): boolean {
  return !!candidate && candidate.registration_status !== "registered";
}

export function isRegistrationRequiredForCheckIn(
  checkpoint: Pick<ActivityCheckpoint, "require_registration"> | undefined,
): boolean {
  return checkpoint?.require_registration === true;
}

export function selectableCandidates<
  T extends Pick<
    ActivityParticipantCandidate,
    "user_id" | "eligible" | "registration_status" | "checked_in"
  >,
>(
  candidates: readonly T[],
  mode: ManualPickMode,
  excludeIds: ReadonlySet<string> = new Set(),
): T[] {
  return candidates.filter((item) => !candidateBlockReason(item, mode, excludeIds));
}

export function mergeSelectedCandidates<T extends Pick<ActivityParticipantCandidate, "user_id">>(
  current: readonly T[],
  incoming: readonly T[],
  max = MAX_MANUAL_BATCH,
): { items: T[]; limitReached: boolean } {
  const next = [...current];
  const ids = new Set(current.map((item) => item.user_id));
  let limitReached = false;
  for (const item of incoming) {
    if (ids.has(item.user_id)) continue;
    if (next.length >= max) {
      limitReached = true;
      break;
    }
    ids.add(item.user_id);
    next.push(item);
  }
  return { items: next, limitReached };
}

export function summarizeRegistrationNeeds(
  candidates: readonly Pick<ActivityParticipantCandidate, "registration_status">[],
) {
  const unregisteredCount = candidates.filter((item) => needsManualRegistration(item)).length;
  return {
    total: candidates.length,
    unregisteredCount,
    someUnregistered: unregisteredCount > 0,
    allRegistered: candidates.length > 0 && unregisteredCount === 0,
  };
}

export interface ManualCheckInTarget {
  activity_id: string;
  checkpoint_id: string;
  action: "manual";
  user_id: string;
  is_late: boolean;
  register: boolean;
}

export interface ManualCheckInBatchTarget {
  activity_id: string;
  checkpoint_id: string;
  action: "manual_batch";
  user_ids: string[];
  is_late: boolean;
  register: boolean;
}

export type ManualCheckInAnyTarget = ManualCheckInTarget | ManualCheckInBatchTarget;

export type ManualCheckInTargetResult =
  { ok: true; target: ManualCheckInTarget } | { ok: false; key: MessageKey };

export type ManualCheckInAnyTargetResult =
  { ok: true; target: ManualCheckInAnyTarget } | { ok: false; key: MessageKey };

// Build the exact step-up target shared by console and admin check-in dialogs so proofs bind identical parameters.
// 构建现场控制台与后台补签弹窗共用的二次认证目标，确保证明绑定的参数完全一致。
export function buildManualCheckInTarget(input: {
  activityId: string;
  activityStatus: ActivityStatus;
  checkpoint: Pick<ActivityCheckpoint, "id" | "require_registration"> | undefined;
  candidate:
    | Pick<
        ActivityParticipantCandidate,
        "user_id" | "eligible" | "registration_status" | "checked_in"
      >
    | undefined;
  isLate: boolean;
  register: boolean;
}): ManualCheckInTargetResult {
  if (!input.checkpoint) return { ok: false, key: "activity.manual.selectNode" };
  if (!input.candidate) return { ok: false, key: "activity.manual.selectFirst" };
  if (input.candidate.checked_in) {
    return { ok: false, key: "activity.error.already_checked_in" };
  }
  if (!input.candidate.eligible) {
    return { ok: false, key: "activity.admin.participantIneligible" };
  }
  const needsReg = needsManualRegistration(input.candidate);
  if (needsReg && isRegistrationRequiredForCheckIn(input.checkpoint) && !input.register) {
    return { ok: false, key: "activity.error.registration_required" };
  }
  const register = needsReg && input.register;
  if (register && !canManuallyRegister(input.activityStatus)) {
    return { ok: false, key: "activity.manual.registerNotPublished" };
  }
  return {
    ok: true,
    target: {
      activity_id: input.activityId,
      checkpoint_id: input.checkpoint.id,
      action: "manual",
      user_id: input.candidate.user_id,
      is_late: input.isLate,
      register,
    },
  };
}

// Keep single-user check-in on the legacy target while binding multi-user check-in to sorted unique IDs.
// 单人补签沿用原目标结构，多人补签将排序去重后的账户列表绑定至同一次二次认证证明。
export function buildManualCheckInTargets(input: {
  activityId: string;
  activityStatus: ActivityStatus;
  checkpoint: Pick<ActivityCheckpoint, "id" | "require_registration"> | undefined;
  candidates: readonly Pick<
    ActivityParticipantCandidate,
    "user_id" | "eligible" | "registration_status" | "checked_in"
  >[];
  isLate: boolean;
  register: boolean;
}): ManualCheckInAnyTargetResult {
  if (!input.checkpoint) return { ok: false, key: "activity.manual.selectNode" };
  const unique = Array.from(new Map(input.candidates.map((item) => [item.user_id, item])).values());
  if (!unique.length) return { ok: false, key: "activity.manual.selectFirst" };
  if (unique.length > MAX_MANUAL_BATCH) {
    return { ok: false, key: "activity.manual.batchLimit" };
  }
  if (unique.length === 1) {
    return buildManualCheckInTarget({ ...input, candidate: unique[0] });
  }
  if (unique.some((item) => item.checked_in)) {
    return { ok: false, key: "activity.error.already_checked_in" };
  }
  if (unique.some((item) => !item.eligible)) {
    return { ok: false, key: "activity.admin.participantIneligible" };
  }
  const { someUnregistered } = summarizeRegistrationNeeds(unique);
  if (someUnregistered && isRegistrationRequiredForCheckIn(input.checkpoint) && !input.register) {
    return { ok: false, key: "activity.error.registration_required" };
  }
  const register = someUnregistered && input.register;
  if (register && !canManuallyRegister(input.activityStatus)) {
    return { ok: false, key: "activity.manual.registerNotPublished" };
  }
  return {
    ok: true,
    target: {
      activity_id: input.activityId,
      checkpoint_id: input.checkpoint.id,
      action: "manual_batch",
      user_ids: unique.map((item) => item.user_id.toLowerCase()).sort(),
      is_late: input.isLate,
      register,
    },
  };
}
