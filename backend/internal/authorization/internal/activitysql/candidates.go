package activitysql

import (
	"context"
	"errors"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/activity/domain"
	"github.com/jackc/pgx/v5"
)

// ListParticipantCandidates searches active accounts and evaluates eligibility through the shared domain policy.
// ListParticipantCandidates 搜索有效账户，并复用领域层 CanParticipate 统一计算活动参与资格。
func ListParticipantCandidates(ctx context.Context, tx pgx.Tx, activityID string, f domain.ParticipantCandidateFilter) (domain.ParticipantCandidatePage, error) {
	out := domain.ParticipantCandidatePage{Candidates: []domain.ParticipantCandidate{}}
	var visibility, eligibility string
	if err := tx.QueryRow(ctx, `SELECT visibility, eligibility FROM activities WHERE id = $1`, activityID).Scan(&visibility, &eligibility); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return out, domain.ErrNotFound
		}
		return out, domain.ErrUnavailable
	}
	scope := f.Scope
	if scope == "" {
		scope = "participant"
	}
	rows, err := tx.Query(ctx, `SELECT u.id::text, u.login_name, COALESCE(p.real_name, ''),
		(m.user_id IS NOT NULL) AS is_active_member,
		(SELECT r.status FROM activity_registrations r WHERE r.activity_id = $1 AND r.user_id = u.id) AS reg_status,
		EXISTS (SELECT 1 FROM activity_attendance att
			WHERE att.activity_id = $1 AND att.checkpoint_id = NULLIF($4, '')::uuid
			  AND att.user_id = u.id AND att.status = 'valid') AS checked_in
		FROM users u
		LEFT JOIN account_profiles p ON p.user_id = u.id
		LEFT JOIN memberships m ON m.user_id = u.id AND m.status = 'active'
		WHERE u.status = 'active'
		  AND ($5 <> 'organizer' OR m.user_id IS NOT NULL)
		  AND ($2 = '' OR strpos(lower(u.login_name COLLATE "C"), lower($2 COLLATE "C")) > 0
			OR strpos(lower(COALESCE(p.real_name, '')), lower($2)) > 0
			OR strpos(lower(u.display_name), lower($2)) > 0)
		  AND ($3 = '' OR u.id > NULLIF($3, '')::uuid)
		ORDER BY u.id ASC LIMIT $6`, activityID, f.Q, f.Cursor, f.CheckpointID, scope, f.Limit+1)
	if err != nil {
		return out, domain.ErrUnavailable
	}
	defer rows.Close()
	for rows.Next() {
		if len(out.Candidates) == f.Limit {
			out.NextCursor = &out.Candidates[f.Limit-1].UserID
			break
		}
		var item domain.ParticipantCandidate
		if err := rows.Scan(&item.UserID, &item.LoginName, &item.RealName, &item.IsActiveMember, &item.RegistrationStatus, &item.CheckedIn); err != nil {
			return out, domain.ErrUnavailable
		}
		item.Eligible = domain.CanParticipate(visibility, eligibility, domain.Viewer{Authenticated: true, IsActiveMember: item.IsActiveMember})
		out.Candidates = append(out.Candidates, item)
	}
	if rows.Err() != nil {
		return out, domain.ErrUnavailable
	}
	return out, nil
}
