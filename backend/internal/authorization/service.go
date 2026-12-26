package authorization

import (
	"context"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/session"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Service struct {
	pool    *pgxpool.Pool
	consume ProofConsumer
}

func New(pool *pgxpool.Pool) *Service { return &Service{pool: pool} }

func NewWithProof(pool *pgxpool.Pool, consume ProofConsumer) *Service {
	return &Service{pool: pool, consume: consume}
}

const assignmentContextSQL = `
	JOIN users u ON u.id = a.user_id
	LEFT JOIN memberships m ON m.user_id = a.user_id AND m.status = 'active'`

const activeAssignmentSQL = `a.revoked_at IS NULL AND a.scope = 'global' AND u.status = 'active' AND m.user_id IS NOT NULL`
const ordinaryRolesSQL = `('activity_admin', 'content_admin', 'membership_admin')`

// The access row itself can come from INSERT RETURNING, so count only its unique open prerequisites.
// 角色管理分配本身可能来自 INSERT RETURNING，因此只统计各自唯一且未撤销的前置分配。
const accessPrerequisitesSQL = `(SELECT count(*) = 3 FROM role_assignments required
	WHERE required.user_id = a.user_id AND required.role_id IN ` + ordinaryRolesSQL + `
		AND required.scope = 'global' AND required.revoked_at IS NULL)`

const assignmentEffectiveSQL = `(` + activeAssignmentSQL + ` AND (a.role_id IN ` + ordinaryRolesSQL + `
	OR (a.role_id = 'access_admin' AND ` + accessPrerequisitesSQL + `)))`

// Adding an ordinary grant must not revive an incomplete access assignment.
// 补授普通角色不得使不完整的角色管理员分配重新生效。
const eligibleGrantTargetSQL = `NOT EXISTS (SELECT FROM role_assignments a
	WHERE a.user_id = u.id AND a.role_id = 'access_admin' AND a.revoked_at IS NULL AND NOT ` + accessPrerequisitesSQL + `)`

const effectiveFullAdmins = ` FROM role_assignments a` + assignmentContextSQL + `
	WHERE a.role_id = 'access_admin' AND ` + assignmentEffectiveSQL

const effectiveEntitlements = `
	FROM role_assignments a` + assignmentContextSQL + `
	JOIN roles r ON r.id = a.role_id
	JOIN role_permissions p ON p.role_id = r.id JOIN permissions k ON k.id = p.permission_id
	WHERE a.user_id = $1 AND ` + assignmentEffectiveSQL

func effective(ctx context.Context, tx pgx.Tx, user string) (Effective, error) {
	result := Effective{UserID: user, Roles: []EffectiveRole{}, Permissions: []Permission{}}
	rows, err := tx.Query(ctx, `SELECT a.role_id, a.scope, p.permission_id`+effectiveEntitlements+` ORDER BY a.role_id COLLATE "C", p.permission_id`, user)
	if err != nil {
		return result, ErrUnavailable
	}
	defer rows.Close()
	permissions := make(map[Permission]bool)
	var lastRole Role
	for rows.Next() {
		var entry EffectiveRole
		var permission Permission
		if err := rows.Scan(&entry.Role, &entry.Scope.Type, &permission); err != nil {
			return result, ErrUnavailable
		}
		if !supported(permission) {
			continue
		}
		if lastRole != entry.Role {
			result.Roles = append(result.Roles, entry)
			lastRole = entry.Role
		}
		if !permissions[permission] {
			result.Permissions = append(result.Permissions, permission)
			permissions[permission] = true
		}
	}
	if rows.Err() != nil {
		return result, ErrUnavailable
	}
	return result, nil
}

func require(ctx context.Context, tx pgx.Tx, actor *session.Principal, permission Permission, scope Scope) error {
	if !supported(permission) || scope != Global() {
		return ErrForbidden
	}
	var allowed bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1`+effectiveEntitlements+` AND p.permission_id=$2)`, actor.UserID, permission).Scan(&allowed); err != nil {
		return ErrUnavailable
	}
	if !allowed {
		return ErrForbidden
	}
	return nil
}

func (s *Service) MyPermissions(ctx context.Context, token string) (Effective, error) {
	var result Effective
	err := s.withRead(ctx, token, func(tx pgx.Tx, actor *session.Principal) error {
		var err error
		result, err = effective(ctx, tx, actor.UserID)
		return err
	})
	return committed(result, err)
}
