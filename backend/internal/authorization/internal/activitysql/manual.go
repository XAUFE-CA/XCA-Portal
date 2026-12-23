package activitysql

import (
	"context"
	"errors"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/activity/domain"
	"github.com/jackc/pgx/v5"
)

func ManualCheckIn(ctx context.Context, tx pgx.Tx, actorID, activityID, checkpointID, targetUserID string, isLate, register bool, reason string) (domain.AttendanceRecord, error) {
	records, err := ManualCheckInBatch(ctx, tx, actorID, activityID, checkpointID, []string{targetUserID}, isLate, register, reason)
	if err != nil {
		return domain.AttendanceRecord{}, err
	}
	return records[0], nil
}

// ManualCheckInBatch runs after the authorization lease locks all target accounts and the activity.
// ManualCheckInBatch 在授权事务锁定所有目标账户和活动后执行。
func ManualCheckInBatch(ctx context.Context, tx pgx.Tx, actorID, activityID, checkpointID string, ids []string, isLate, register bool, reason string) ([]domain.AttendanceRecord, error) {
	var status, visibility, eligibility string
	var capacity *int
	var waitlist bool
	if err := tx.QueryRow(ctx, `SELECT status, visibility, eligibility, capacity, waitlist_enabled
		FROM activities WHERE id = $1`, activityID).Scan(&status, &visibility, &eligibility, &capacity, &waitlist); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, domain.ErrNotFound
		}
		return nil, domain.ErrUnavailable
	}
	if status == domain.StatusDraft {
		return nil, domain.ErrNotFound
	}
	if status != domain.StatusPublished && status != domain.StatusCompleted {
		return nil, domain.ErrConflict
	}
	base := domain.AttendanceRecord{
		ActivityID: activityID, CheckpointID: checkpointID, IsLate: isLate,
		Status: "valid", VerificationMethod: domain.MethodManual, OverrideReason: &reason,
	}
	var required bool
	if err := tx.QueryRow(ctx, `SELECT title, kind, require_registration FROM activity_current_checkpoints
		WHERE id = $1 AND activity_id = $2`, checkpointID, activityID).Scan(&base.CheckpointTitle, &base.CheckpointKind, &required); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, domain.ErrNotFound
		}
		return nil, domain.ErrUnavailable
	}
	joining, err := unregisteredParticipants(ctx, tx, activityID, ids, visibility, eligibility)
	if err != nil {
		return nil, err
	}
	if len(joining) > 0 {
		switch {
		case register && status != domain.StatusPublished:
			return nil, domain.ErrConflict
		case register:
			if err := checkRegistrationCapacity(ctx, tx, activityID, joining, capacity, waitlist); err != nil {
				return nil, err
			}
			if err := writeAdminRegistrations(ctx, tx, actorID, activityID, joining, domain.RegRegistered, reason); err != nil {
				return nil, err
			}
		case required:
			return nil, domain.ErrRegistrationRequired
		}
	}
	return insertManualAttendance(ctx, tx, actorID, ids, base)
}

func unregisteredParticipants(ctx context.Context, tx pgx.Tx, activityID string, ids []string, visibility, eligibility string) ([]string, error) {
	rows, err := tx.Query(ctx, `SELECT u.id::text, u.status = 'active', COALESCE(m.status = 'active', false), r.id IS NOT NULL
		FROM users u LEFT JOIN memberships m ON m.user_id = u.id
		LEFT JOIN activity_registrations r ON r.activity_id = $1 AND r.user_id = u.id AND r.status = 'registered'
		WHERE u.id = ANY($2::text[]::uuid[]) ORDER BY u.id`, activityID, ids)
	if err != nil {
		return nil, domain.ErrUnavailable
	}
	defer rows.Close()
	var joining []string
	seen := 0
	for rows.Next() {
		var uid string
		var viewer domain.Viewer
		var registered bool
		if err := rows.Scan(&uid, &viewer.Authenticated, &viewer.IsActiveMember, &registered); err != nil {
			return nil, domain.ErrUnavailable
		}
		if !domain.CanParticipate(visibility, eligibility, viewer) {
			return nil, domain.ErrNotEligible
		}
		if !registered {
			joining = append(joining, uid)
		}
		seen++
	}
	if rows.Err() != nil {
		return nil, domain.ErrUnavailable
	}
	if seen != len(ids) {
		return nil, domain.ErrNotFound
	}
	return joining, nil
}

func insertManualAttendance(ctx context.Context, tx pgx.Tx, actorID string, ids []string, base domain.AttendanceRecord) ([]domain.AttendanceRecord, error) {
	rows, err := tx.Query(ctx, `WITH inserted AS (
		INSERT INTO activity_attendance (
			activity_id, checkpoint_id, user_id, registration_id, status, verification_method,
			is_late, checked_in_at, recorded_by, override_reason, supersedes_id
		)
		SELECT $1, $2, uid, r.id, 'valid', 'manual', $4, clock_timestamp(), $5, $6,
			(SELECT a.id FROM activity_attendance a WHERE a.checkpoint_id = $2 AND a.user_id = uid AND a.status = 'revoked'
			 ORDER BY a.revoked_at DESC, a.id DESC LIMIT 1)
		FROM unnest($3::text[]::uuid[]) AS targets(uid)
		LEFT JOIN activity_registrations r ON r.activity_id = $1 AND r.user_id = uid AND r.status = 'registered'
		RETURNING id, user_id, checked_in_at, supersedes_id
	)
	SELECT i.id::text, i.user_id::text, i.checked_in_at, i.supersedes_id::text, u.login_name, COALESCE(p.real_name, '')
	FROM inserted i JOIN users u ON u.id = i.user_id LEFT JOIN account_profiles p ON p.user_id = i.user_id
	ORDER BY i.user_id`, base.ActivityID, base.CheckpointID, ids, base.IsLate, actorID, base.OverrideReason)
	var records []domain.AttendanceRecord
	if err == nil {
		records, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (domain.AttendanceRecord, error) {
			rec := base
			err := row.Scan(&rec.ID, &rec.UserID, &rec.CheckedInAt, &rec.SupersedesID, &rec.LoginName, &rec.RealName)
			return rec, err
		})
	}
	if IsPgCode(err, "23505") {
		return nil, domain.ErrAlreadyCheckedIn
	}
	if err != nil || len(records) != len(ids) {
		return nil, domain.ErrUnavailable
	}
	return records, nil
}
