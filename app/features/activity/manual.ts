import type { MessageKey } from "~/i18n";
import type { ActivityCheckpoint, ActivityParticipantCandidate, ActivityStatus } from "./types";

export type ManualPickMode = "register" | "checkin" | "organizer";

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

export interface ManualCheckInTarget {
  activity_id: string;
  checkpoint_id: string;
  action: "manual";
  user_id: string;
  is_late: boolean;
  register: boolean;
}

export type ManualCheckInTargetResult =
  { ok: true; target: ManualCheckInTarget } | { ok: false; key: MessageKey };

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
