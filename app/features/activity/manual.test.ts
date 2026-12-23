import { describe, expect, test } from "bun:test";
import { participantCandidatesUrl } from "./candidates";
import {
  buildManualCheckInTarget,
  buildManualCheckInTargets,
  candidateBlockReason,
  canManuallyRegister,
  manualRegistrationDelay,
  mergeSelectedCandidates,
  needsManualRegistration,
  selectableCandidates,
  summarizeRegistrationNeeds,
} from "./manual";
import type { ActivityParticipantCandidate } from "./types";

const candidate = (
  overrides: Partial<ActivityParticipantCandidate> = {},
): ActivityParticipantCandidate => ({
  user_id: "11111111-1111-4111-8111-111111111111",
  login_name: "lin",
  real_name: "林明",
  is_active_member: true,
  eligible: true,
  registration_status: null,
  checked_in: false,
  ...overrides,
});

describe("manual registration and check-in shared rules", () => {
  test("a full batch stays within the activity write budget even with instant responses", () => {
    let credits = 24;
    for (let index = 0; index < 50; index++) {
      const elapsed = index % 2 === 0 ? 0 : 10;
      const delay = manualRegistrationDelay(elapsed);
      expect(delay).toBeGreaterThanOrEqual(0);
      credits = Math.min(24, credits + ((elapsed + delay) * 6) / 1000) - 1;
      expect(credits).toBeGreaterThanOrEqual(0);
    }
    expect(manualRegistrationDelay(500)).toBe(0);
  });

  test("candidate search URL keeps scope, query, checkpoint and cursor filters", () => {
    const url = participantCandidatesUrl("act-1", {
      scope: "participant",
      q: "  林明  ",
      checkpointId: "cp-1",
      cursor: "cur-1",
      limit: 8,
    });
    expect(url).toBe(
      "/api/v1/admin/activities/act-1/participant-candidates?scope=participant&limit=8&q=%E6%9E%97%E6%98%8E&checkpoint_id=cp-1&cursor=cur-1",
    );
    expect(participantCandidatesUrl("act-2", { scope: "organizer" })).toBe(
      "/api/v1/admin/activities/act-2/participant-candidates?scope=organizer&limit=8",
    );
  });

  test("candidate block reasons prioritize exclusions and eligibility consistently", () => {
    const ids = new Set(["excluded-id"]);
    expect(candidateBlockReason(candidate({ user_id: "excluded-id" }), "register", ids)).toBe(
      "already_selected",
    );
    expect(candidateBlockReason(candidate({ eligible: false }), "checkin")).toBe("ineligible");
    expect(candidateBlockReason(candidate({ registration_status: "registered" }), "register")).toBe(
      "already_registered",
    );
    expect(
      candidateBlockReason(candidate({ registration_status: "registered" }), "checkin"),
    ).toBeUndefined();
    expect(candidateBlockReason(candidate({ checked_in: true }), "checkin")).toBe(
      "already_checked_in",
    );
    expect(candidateBlockReason(candidate(), "organizer")).toBeUndefined();
    expect(canManuallyRegister("published")).toBe(true);
    expect(canManuallyRegister("completed")).toBe(false);
    expect(canManuallyRegister("draft")).toBe(false);
  });
});

describe("manual check-in target binding", () => {
  test("registration need follows registration_status rather than row existence", () => {
    expect(needsManualRegistration(undefined)).toBe(false);
    expect(needsManualRegistration(candidate())).toBe(true);
    expect(needsManualRegistration(candidate({ registration_status: "cancelled" }))).toBe(true);
    expect(needsManualRegistration(candidate({ registration_status: "waitlisted" }))).toBe(true);
    expect(needsManualRegistration(candidate({ registration_status: "registered" }))).toBe(false);
  });

  test("manual check-in target binds checkpoint, user, isLate and effective register flag", () => {
    const cp = { id: "cp-1", require_registration: true };
    expect(
      buildManualCheckInTarget({
        activityId: "act-1",
        activityStatus: "published",
        checkpoint: cp,
        candidate: candidate(),
        isLate: false,
        register: true,
      }),
    ).toEqual({
      ok: true,
      target: {
        activity_id: "act-1",
        checkpoint_id: "cp-1",
        action: "manual",
        user_id: "11111111-1111-4111-8111-111111111111",
        is_late: false,
        register: true,
      },
    });
    // Required registration cannot be unchecked, and non-published activities cannot register.
    expect(
      buildManualCheckInTarget({
        activityId: "act-1",
        activityStatus: "published",
        checkpoint: cp,
        candidate: candidate(),
        isLate: false,
        register: false,
      }),
    ).toEqual({ ok: false, key: "activity.error.registration_required" });
    expect(
      buildManualCheckInTarget({
        activityId: "act-1",
        activityStatus: "completed",
        checkpoint: cp,
        candidate: candidate(),
        isLate: true,
        register: true,
      }),
    ).toEqual({ ok: false, key: "activity.manual.registerNotPublished" });
  });

  test("already-registered candidates force register=false and open nodes allow unregistered check-in", () => {
    const res = buildManualCheckInTarget({
      activityId: "act-1",
      activityStatus: "completed",
      checkpoint: { id: "cp-2", require_registration: false },
      candidate: candidate({ registration_status: "registered" }),
      isLate: false,
      register: true,
    });
    expect(res.ok && res.target.register).toBe(false);

    const openWalkIn = buildManualCheckInTarget({
      activityId: "act-1",
      activityStatus: "published",
      checkpoint: { id: "cp-2", require_registration: false },
      candidate: candidate(),
      isLate: false,
      register: false,
    });
    expect(openWalkIn).toMatchObject({ ok: true, target: { register: false } });

    expect(
      buildManualCheckInTarget({
        activityId: "act-1",
        activityStatus: "published",
        checkpoint: { id: "cp-2", require_registration: false },
        candidate: candidate({ checked_in: true }),
        isLate: false,
        register: false,
      }),
    ).toEqual({ ok: false, key: "activity.error.already_checked_in" });
    expect(
      buildManualCheckInTarget({
        activityId: "act-1",
        activityStatus: "published",
        checkpoint: undefined,
        candidate: candidate(),
        isLate: false,
        register: false,
      }),
    ).toEqual({ ok: false, key: "activity.manual.selectNode" });
  });
});

describe("manual multi-select and batch check-in", () => {
  test("multi-select helpers filter selectable rows, merge within limit and summarize registration", () => {
    const second = candidate({
      user_id: "22222222-2222-4222-8222-222222222222",
      login_name: "registered-wu",
      registration_status: "registered",
    });
    const blocked = candidate({
      user_id: "33333333-3333-4333-8333-333333333333",
      login_name: "ineligible-xu",
      eligible: false,
    });
    expect(selectableCandidates([candidate(), second, blocked], "register")).toEqual([candidate()]);
    expect(selectableCandidates([candidate(), second, blocked], "checkin")).toEqual([
      candidate(),
      second,
    ]);
    expect(mergeSelectedCandidates([candidate()], [candidate(), second], 2)).toEqual({
      items: [candidate(), second],
      limitReached: false,
    });
    expect(mergeSelectedCandidates([candidate()], [second, blocked], 1)).toEqual({
      items: [candidate()],
      limitReached: true,
    });
    expect(summarizeRegistrationNeeds([candidate(), second])).toEqual({
      total: 2,
      unregisteredCount: 1,
      someUnregistered: true,
      allRegistered: false,
    });
  });

  test("multi-user check-in targets stay single for one user and bind sorted ids for batches", () => {
    const cp = { id: "cp-1", require_registration: true };
    const first = candidate({ user_id: "22222222-2222-4222-8222-222222222222" });
    const second = candidate({
      user_id: "11111111-1111-4111-8111-111111111111",
      registration_status: "registered",
    });
    expect(
      buildManualCheckInTargets({
        activityId: "act-1",
        activityStatus: "published",
        checkpoint: cp,
        candidates: [first],
        isLate: false,
        register: true,
      }),
    ).toMatchObject({ ok: true, target: { action: "manual", user_id: first.user_id } });

    expect(
      buildManualCheckInTargets({
        activityId: "act-1",
        activityStatus: "published",
        checkpoint: cp,
        candidates: [first, second, first],
        isLate: true,
        register: true,
      }),
    ).toEqual({
      ok: true,
      target: {
        activity_id: "act-1",
        checkpoint_id: "cp-1",
        action: "manual_batch",
        user_ids: [second.user_id, first.user_id],
        is_late: true,
        register: true,
      },
    });
  });
});
