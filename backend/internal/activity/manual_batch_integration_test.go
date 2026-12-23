//go:build integration

package activity_test

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"testing"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/activity"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/passkey"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/authorization"
)

func setupManualBatch(t *testing.T, size, capacity int) (*fixture, string, activity.StepUpIntent) {
	t.Helper()
	f := setupFixture(t)
	_, token := f.createUser(t, "batch-admin", true, authorization.ActivityAdmin)
	act, err := f.service.Create(f.ctx, token, sampleDraft("batch-check-in", &capacity, true))
	if err != nil {
		t.Fatal(err)
	}
	act, err = f.service.Publish(f.ctx, token, act.ID, act.Version)
	if err != nil {
		t.Fatal(err)
	}
	ids := make([]string, size)
	for i := range ids {
		ids[i], _ = f.createUser(t, fmt.Sprintf("batch-member-%d", i), true, "")
	}
	slices.Sort(ids)
	register := true
	return f, token, activity.StepUpIntent{
		Purpose: "activity_attendance_override", Action: "manual_batch", ActivityID: act.ID,
		CheckpointID: act.Checkpoints[0].ID, UserIDs: ids, Reason: "Door check",
		IsLate: new(bool), Register: &register,
	}
}

func (f *fixture) checkBatch(ctx context.Context, token string, in activity.StepUpIntent, proof string) ([]activity.AttendanceRecord, error) {
	return f.service.ManualCheckInBatch(ctx, token, in.ActivityID, in.CheckpointID, in.UserIDs, *in.IsLate, *in.Register, in.Reason, proof)
}

func (f *fixture) assertBatchState(t *testing.T, token string, in activity.StepUpIntent, count int) {
	t.Helper()
	regs, err := f.service.ListRegistrations(f.ctx, token, in.ActivityID, activity.RegRegistered)
	if err != nil || len(regs) != count {
		t.Fatalf("registered = %d, want %d, err = %v", len(regs), count, err)
	}
	for _, r := range regs {
		if r.AttendanceCount != 1 {
			t.Fatalf("attendance count = %d, want 1", r.AttendanceCount)
		}
	}
	for _, op := range []string{"activity.registration.adjusted", "activity.attendance.manual_recorded"} {
		page, err := f.service.ListAudit(f.ctx, token, activity.AuditFilter{ActivityID: in.ActivityID, Operation: op, Limit: 100})
		if err != nil || len(page.Events) != count {
			t.Fatalf("%s events = %d, want %d, err = %v", op, len(page.Events), count, err)
		}
		for _, event := range page.Events {
			if event.Reason == nil || *event.Reason != in.Reason {
				t.Errorf("unexpected reason for %s", op)
			}
		}
	}
}

func TestManualBatchAtLimit(t *testing.T) {
	f, token, in := setupManualBatch(t, 50, 50)
	proof := f.otpProof(t, token, in)
	slices.Reverse(in.UserIDs)
	ctx, cancel := context.WithTimeout(f.ctx, 2*time.Second)
	defer cancel()
	start := time.Now()
	records, err := f.checkBatch(ctx, token, in, proof)
	t.Logf("50 registrations and check-ins: %s", time.Since(start))
	if err != nil || len(records) != 50 {
		t.Fatalf("records = %d, err = %v", len(records), err)
	}
	for i, rec := range records {
		if rec.UserID != in.UserIDs[49-i] || rec.CheckpointID != in.CheckpointID || rec.ID == "" || rec.CheckedInAt.IsZero() || rec.LoginName == "" {
			t.Fatalf("invalid record at index %d", i)
		}
	}
	f.assertBatchState(t, token, in, 50)
}

func TestManualBatchCapacityAndEligibility(t *testing.T) {
	f, token, in := setupManualBatch(t, 2, 1)
	proof := f.otpProof(t, token, in)
	if _, err := f.checkBatch(f.ctx, token, in, proof); !errors.Is(err, activity.ErrCapacityFull) {
		t.Fatalf("capacity: %v", err)
	}
	f.assertBatchState(t, token, in, 0)
	guest, _ := f.createUser(t, "batch-guest", false, "")
	in.UserIDs[1] = guest
	proof = f.otpProof(t, token, in)
	if _, err := f.checkBatch(f.ctx, token, in, proof); !errors.Is(err, activity.ErrNotEligible) {
		t.Fatalf("eligibility: %v", err)
	}
	f.assertBatchState(t, token, in, 0)
}

func TestManualBatchProofAndConcurrentSubmission(t *testing.T) {
	f, token, in := setupManualBatch(t, 2, 2)
	single := in
	single.Action, single.UserID, single.UserIDs = "manual", in.UserIDs[0], nil
	if _, err := f.checkBatch(f.ctx, token, in, f.otpProof(t, token, single)); !errors.Is(err, passkey.ErrPasskeyInvalidStepUp) {
		t.Fatalf("batch check-in with single proof: %v", err)
	}
	proof := f.otpProof(t, token, in)
	if _, err := f.service.ManualCheckIn(f.ctx, token, in.ActivityID, in.CheckpointID, in.UserIDs[0], false, true, in.Reason, proof); !errors.Is(err, passkey.ErrPasskeyInvalidStepUp) {
		t.Fatalf("single check-in with batch proof: %v", err)
	}
	changed := in
	changed.UserIDs = in.UserIDs[:1]
	if _, err := f.checkBatch(f.ctx, token, changed, proof); !errors.Is(err, passkey.ErrPasskeyInvalidStepUp) {
		t.Fatalf("changed batch: %v", err)
	}
	in.UserIDs = append(in.UserIDs, in.UserIDs[0])
	results := make(chan error, 2)
	for range 2 {
		go func() {
			_, err := f.checkBatch(f.ctx, token, in, proof)
			results <- err
		}()
	}
	first, second := <-results, <-results
	if first != nil {
		first, second = second, first
	}
	if first != nil || !errors.Is(second, passkey.ErrPasskeyInvalidStepUp) {
		t.Fatalf("concurrent submissions: %v, %v", first, second)
	}
	f.assertBatchState(t, token, in, 2)
}

func TestManualBatchAuditFailureRollsBackAllWrites(t *testing.T) {
	f, token, in := setupManualBatch(t, 2, 2)
	proof := f.otpProof(t, token, in)
	// Fail only the attendance audit after both registrations have been recorded in this transaction.
	// 在事务写入两条报名后，仅让签到审计失败。
	if _, err := f.pool.Exec(f.ctx, `ALTER TABLE activity_audit_events ADD CONSTRAINT reject_manual_audit
		CHECK (operation <> 'activity.attendance.manual_recorded')`); err != nil {
		t.Fatal(err)
	}
	if records, err := f.checkBatch(f.ctx, token, in, proof); !errors.Is(err, activity.ErrUnavailable) || len(records) != 0 {
		t.Fatalf("audit failure: %v, records = %d", err, len(records))
	}
	f.assertBatchState(t, token, in, 0)
	if _, err := f.pool.Exec(f.ctx, `ALTER TABLE activity_audit_events DROP CONSTRAINT reject_manual_audit`); err != nil {
		t.Fatal(err)
	}
	if _, err := f.checkBatch(f.ctx, token, in, proof); err != nil {
		t.Fatalf("proof lost on failed audit: %v", err)
	}
	f.assertBatchState(t, token, in, 2)
}

func TestManualBatchDuplicateRollsBackRegistrationAuditAndProof(t *testing.T) {
	f, token, in := setupManualBatch(t, 2, 2)
	_, other := f.createUser(t, "other-host", true, authorization.ActivityAdmin)
	single := in
	single.Action, single.UserID, single.UserIDs = "manual", in.UserIDs[1], nil
	record, err := f.service.ManualCheckIn(f.ctx, other, in.ActivityID, in.CheckpointID, single.UserID, false, true, in.Reason, f.otpProof(t, other, single))
	if err != nil {
		t.Fatal(err)
	}
	proof := f.otpProof(t, token, in)
	if records, err := f.checkBatch(f.ctx, token, in, proof); !errors.Is(err, activity.ErrAlreadyCheckedIn) || len(records) != 0 {
		t.Fatalf("duplicate attendance: %v, records = %d", err, len(records))
	}
	f.assertBatchState(t, token, in, 1)
	revoke := activity.StepUpIntent{Purpose: in.Purpose, Action: "revoke", ActivityID: in.ActivityID, AttendanceID: record.ID, Reason: "Correction"}
	if _, err := f.service.RevokeAttendance(f.ctx, other, in.ActivityID, record.ID, revoke.Reason, f.otpProof(t, other, revoke)); err != nil {
		t.Fatal(err)
	}
	records, err := f.checkBatch(f.ctx, token, in, proof)
	if err != nil || len(records) != 2 || records[1].SupersedesID == nil || *records[1].SupersedesID != record.ID {
		t.Fatalf("proof or superseded record lost after rollback: %v", err)
	}
}

func TestManualBatchReservesEarlierWaitlistSeats(t *testing.T) {
	f, token, in := setupManualBatch(t, 3, 2)
	for _, uid := range in.UserIDs {
		if _, err := f.service.AdjustRegistration(f.ctx, token, in.ActivityID, uid, activity.RegWaitlisted, "Queue"); err != nil {
			t.Fatal(err)
		}
	}
	firstTwo := in.UserIDs[:2]
	in.UserIDs = in.UserIDs[1:]
	if _, err := f.checkBatch(f.ctx, token, in, f.otpProof(t, token, in)); !errors.Is(err, activity.ErrConflict) {
		t.Fatalf("skipping first eligible participant: %v", err)
	}
	in.UserIDs = firstTwo
	if records, err := f.checkBatch(f.ctx, token, in, f.otpProof(t, token, in)); err != nil || len(records) != 2 {
		t.Fatalf("first two waitlisted participants: %v", err)
	}
	remaining, err := f.service.ListRegistrations(f.ctx, token, in.ActivityID, activity.RegWaitlisted)
	if err != nil || len(remaining) != 1 || slices.Contains(firstTwo, remaining[0].UserID) {
		t.Fatalf("unexpected remaining queue: %v", err)
	}
}
