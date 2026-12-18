package authorization

import (
	"context"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/account"
	"github.com/jackc/pgx/v5"
)

type MemberReader interface {
	Members(MemberFilter) (MemberPage, error)
	Member(userID string) (MemberDetail, error)
}

type MemberFilter struct {
	Status        string
	Department    string
	AccountStatus string
	Q             string
	Limit         int
	Cursor        string
}

type MemberSummary struct {
	UserID           string     `json:"user_id"`
	LoginName        string     `json:"login_name"`
	RealName         string     `json:"real_name"`
	AccountStatus    string     `json:"account_status"`
	MembershipStatus string     `json:"membership_status"`
	JoinedAt         *time.Time `json:"joined_at"`
	DepartmentSlugs  []string   `json:"department_slugs"`
	Version          int64      `json:"version"`
}

type MemberPage struct {
	Statuses        MembershipCounts `json:"statuses"`
	MatchedAccounts int64            `json:"matched_accounts"`
	Members         []MemberSummary  `json:"members"`
	NextCursor      *string          `json:"next_cursor"`
}

func validMemberFilter(f MemberFilter) bool {
	if f.Limit < 1 || f.Limit > 50 || (f.Department != "" && !account.ValidDepartmentSlug(f.Department)) {
		return false
	}
	switch f.Status {
	case "", "none", "pending", "active", "suspended", "left":
	default:
		return false
	}
	switch f.AccountStatus {
	case "", "active", "disabled":
	default:
		return false
	}
	if f.Cursor != "" {
		if _, ok := canonicalID(f.Cursor); !ok {
			return false
		}
	}
	return f.Q == "" || (len(f.Q) <= 64*utf8.UTFMax && utf8.ValidString(f.Q) && utf8.RuneCountInString(f.Q) <= 64 &&
		strings.TrimSpace(f.Q) != "" && strings.IndexFunc(f.Q, unicode.IsControl) == -1)
}

const membershipCountsSQL = `count(*) FILTER (WHERE m.user_id IS NULL), count(*) FILTER (WHERE m.status='pending'),
	count(*) FILTER (WHERE m.status='active'), count(*) FILTER (WHERE m.status='suspended'), count(*) FILTER (WHERE m.status='left')`

const memberSourceSQL = ` FROM users u LEFT JOIN memberships m ON m.user_id=u.id
	LEFT JOIN account_profiles p ON p.user_id=u.id`

const memberSummarySQL = `SELECT u.id::text, u.login_name, COALESCE(p.real_name, ''), u.status, COALESCE(m.status, 'none'),
	m.joined_at, ARRAY(SELECT d.slug FROM membership_departments md JOIN departments d ON d.slug=md.department_slug
		WHERE md.user_id=u.id AND md.ended_at IS NULL ORDER BY d.position), COALESCE(m.version, 0)` + memberSourceSQL

const memberFilterSQL = `($1='' OR COALESCE(m.status, 'none')=$1)
	AND ($2='' OR EXISTS (SELECT FROM membership_departments md
		WHERE md.user_id=u.id AND md.department_slug=$2 AND md.ended_at IS NULL))
	AND ($3='' OR u.status=$3)
	AND ($4='' OR strpos(lower(u.login_name COLLATE "C"),lower($4 COLLATE "C"))>0
		OR strpos(lower(u.display_name),lower($4))>0 OR strpos(lower(p.real_name),lower($4))>0
		OR u.id=NULLIF($5,'')::uuid)`

func scanMember(row scanner) (MemberSummary, error) {
	var m MemberSummary
	err := row.Scan(&m.UserID, &m.LoginName, &m.RealName, &m.AccountStatus, &m.MembershipStatus, &m.JoinedAt, &m.DepartmentSlugs, &m.Version)
	return m, err
}

func (d domainRead) Members(f MemberFilter) (MemberPage, error) {
	page := MemberPage{Members: []MemberSummary{}}
	err := d.lease.read(MembershipRead, func(ctx context.Context, tx pgx.Tx) error {
		if !validMemberFilter(f) {
			return ErrInvalid
		}
		searchID, validID := canonicalID(f.Q)
		if !validID {
			searchID = ""
		}
		s := &page.Statuses
		err := tx.QueryRow(ctx, `SELECT `+membershipCountsSQL+`, count(*) FILTER (WHERE `+memberFilterSQL+`)`+memberSourceSQL,
			f.Status, f.Department, f.AccountStatus, f.Q, searchID).
			Scan(&s.None, &s.Pending, &s.Active, &s.Suspended, &s.Left, &page.MatchedAccounts)
		if err != nil {
			return ErrUnavailable
		}
		rows, err := tx.Query(ctx, memberSummarySQL+` WHERE `+memberFilterSQL+`
			AND ($6='' OR u.id>NULLIF($6,'')::uuid)
			ORDER BY u.id LIMIT $7`, f.Status, f.Department, f.AccountStatus, f.Q, searchID, f.Cursor, f.Limit+1)
		if err != nil {
			return ErrUnavailable
		}
		defer rows.Close()
		for rows.Next() {
			if len(page.Members) == f.Limit {
				page.NextCursor = &page.Members[f.Limit-1].UserID
				continue
			}
			member, err := scanMember(rows)
			if err != nil {
				return ErrUnavailable
			}
			page.Members = append(page.Members, member)
		}
		if rows.Err() != nil {
			return ErrUnavailable
		}
		return nil
	})
	return committed(page, err)
}
