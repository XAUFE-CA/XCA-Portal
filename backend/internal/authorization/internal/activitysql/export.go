package activitysql

import (
	"bytes"
	"context"
	"encoding/csv"
	"errors"
	"fmt"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/activity/domain"
	"github.com/jackc/pgx/v5"
)

var SanitizeCSVCell = domain.SanitizeCSVCell

func ExportCSV(ctx context.Context, tx pgx.Tx, actorID, activityID, kind string) (string, []byte, error) {
	var slug, title string
	if err := tx.QueryRow(ctx, `SELECT slug, title FROM activities WHERE id = $1`, activityID).Scan(&slug, &title); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return "", nil, domain.ErrNotFound
		}
		return "", nil, domain.ErrUnavailable
	}
	filename := fmt.Sprintf("xca-%s-%s.csv", slug, kind)
	// Only free text is masked; machine-readable values and usernames stay intact.
	// 仅遮盖自由文本中的姓名，不修改用户名、枚举或时间字段。
	var records [][]string
	var text publicText
	text.add(activityID)

	switch kind {
	case "registrations":
		records = append(records, []string{"login_name", "display_name", "status", "registered_at", "promoted_at", "cancelled_at", "note"})
		rows, err := tx.Query(ctx, `SELECT u.login_name, r.status, r.registered_at, r.promoted_at, r.cancelled_at, COALESCE(r.note, '')
			FROM activity_registrations r JOIN users u ON u.id = r.user_id
			WHERE r.activity_id = $1 ORDER BY r.registered_at ASC, r.id ASC`, activityID)
		if err != nil {
			return "", nil, domain.ErrUnavailable
		}
		for rows.Next() {
			var login, status, note string
			var regAt time.Time
			var promoAt, cancelAt *time.Time
			if err := rows.Scan(&login, &status, &regAt, &promoAt, &cancelAt, &note); err != nil {
				rows.Close()
				return "", nil, domain.ErrUnavailable
			}
			username := SanitizeCSVCell(login)
			record := []string{
				username, username, SanitizeCSVCell(status), regAt.UTC().Format(time.RFC3339),
				formatTimePtr(promoAt), formatTimePtr(cancelAt), SanitizeCSVCell(note),
			}
			records = append(records, record)
			if note != "" {
				text.Plain = append(text.Plain, &record[6])
			}
		}
		rows.Close()
		if rows.Err() != nil {
			return "", nil, domain.ErrUnavailable
		}

	case "attendance":
		records = append(records, []string{"checkpoint_title", "checkpoint_kind", "login_name", "display_name", "status", "verification_method", "is_late", "checked_in_at", "override_reason", "revoked_at", "revoke_reason"})
		rows, err := tx.Query(ctx, `SELECT cp.title, cp.kind, u.login_name,
			att.status, att.verification_method, att.is_late, att.checked_in_at,
			COALESCE(att.override_reason, ''), att.revoked_at, COALESCE(att.revoke_reason, '')
			FROM activity_attendance att
			JOIN activity_current_checkpoints cp ON cp.id = att.checkpoint_id
			JOIN users u ON u.id = att.user_id
			WHERE att.activity_id = $1 ORDER BY cp.sort_order ASC, att.checked_in_at ASC, att.id ASC`, activityID)
		if err != nil {
			return "", nil, domain.ErrUnavailable
		}
		for rows.Next() {
			var cpTitle, cpKind, login, status, method, overReason, revReason string
			var isLate bool
			var checkedAt time.Time
			var revokedAt *time.Time
			if err := rows.Scan(&cpTitle, &cpKind, &login, &status, &method, &isLate, &checkedAt, &overReason, &revokedAt, &revReason); err != nil {
				rows.Close()
				return "", nil, domain.ErrUnavailable
			}
			username := SanitizeCSVCell(login)
			record := []string{
				SanitizeCSVCell(cpTitle), SanitizeCSVCell(cpKind), username, username,
				SanitizeCSVCell(status), SanitizeCSVCell(method), fmt.Sprintf("%t", isLate),
				checkedAt.UTC().Format(time.RFC3339), SanitizeCSVCell(overReason),
				formatTimePtr(revokedAt), SanitizeCSVCell(revReason),
			}
			records = append(records, record)
			text.Plain = append(text.Plain, &record[0], &record[8], &record[10])
		}
		rows.Close()
		if rows.Err() != nil {
			return "", nil, domain.ErrUnavailable
		}

	case "summary":
		records = append(records, []string{"activity_slug", "activity_title", "checkpoint_title", "checkpoint_kind", "registered_count", "eligible_count", "checked_in_count", "pending_count", "late_count", "absent_count", "revoked_count", "attendance_rate"})
		rows, err := tx.Query(ctx, `SELECT cp.id::text, cp.title, cp.kind FROM activity_current_checkpoints cp
			WHERE cp.activity_id = $1 ORDER BY cp.sort_order ASC, cp.created_at ASC`, activityID)
		if err != nil {
			return "", nil, domain.ErrUnavailable
		}
		type cpRow struct{ id, title, kind string }
		var cps []cpRow
		for rows.Next() {
			var c cpRow
			if err := rows.Scan(&c.id, &c.title, &c.kind); err != nil {
				rows.Close()
				return "", nil, domain.ErrUnavailable
			}
			cps = append(cps, c)
		}
		rows.Close()
		if rows.Err() != nil {
			return "", nil, domain.ErrUnavailable
		}
		for _, c := range cps {
			st, err := LoadPulseStats(ctx, tx, activityID, c.id)
			if err != nil {
				return "", nil, err
			}
			record := []string{
				SanitizeCSVCell(slug), SanitizeCSVCell(title), SanitizeCSVCell(c.title), SanitizeCSVCell(c.kind),
				fmt.Sprintf("%d", st.RegisteredCount), formatIntPtr(st.EligibleCount),
				fmt.Sprintf("%d", st.CheckedInCount), formatIntPtr(st.PendingCount),
				fmt.Sprintf("%d", st.LateCount), formatIntPtr(st.AbsentCount),
				fmt.Sprintf("%d", st.RevokedCount), formatFloatPtr(st.AttendanceRate),
			}
			records = append(records, record)
			text.Plain = append(text.Plain, &record[1], &record[2])
		}
	default:
		return "", nil, domain.ErrInvalid
	}

	if len(text.Plain) > 0 {
		if err := text.mask(ctx, tx); err != nil {
			return "", nil, err
		}
	}
	var buf bytes.Buffer
	if err := csv.NewWriter(&buf).WriteAll(records); err != nil {
		return "", nil, domain.ErrUnavailable
	}
	if _, err := tx.Exec(ctx, `INSERT INTO activity_exports (activity_id, actor_id, kind, row_count) VALUES ($1, $2, $3, $4)`,
		activityID, actorID, kind, len(records)-1); err != nil {
		return "", nil, domain.ErrUnavailable
	}
	return filename, buf.Bytes(), nil
}

func formatTimePtr(t *time.Time) string {
	if t == nil {
		return ""
	}
	return t.UTC().Format(time.RFC3339)
}

func formatIntPtr(v *int) string {
	if v == nil {
		return ""
	}
	return fmt.Sprintf("%d", *v)
}

func formatFloatPtr(v *float64) string {
	if v == nil {
		return ""
	}
	return fmt.Sprintf("%.1f", *v)
}
