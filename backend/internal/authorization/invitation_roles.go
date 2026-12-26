package authorization

import (
	"context"
	"errors"
	"slices"
	"strings"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/invitation"
	"github.com/jackc/pgx/v5"
)

// Only issuance accepts a preset name; activation uses the immutable expanded IDs.
// 只有签发时接收预设名称，激活只使用不可变的角色标识集合。
type InvitationRolePreset string

func (p *InvitationRolePreset) UnmarshalText(text []byte) error {
	if len(text) == 0 {
		return ErrInvalid
	}
	*p = InvitationRolePreset(text)
	return nil
}

func (p InvitationRolePreset) expand() ([]string, error) {
	if p == "" || p == "none" {
		return []string{}, nil
	}
	if IsWebDelegable(Role(p)) {
		return []string{string(p)}, nil
	}
	bundle := bundleRoles(string(p))
	if len(bundle) == 0 {
		return nil, ErrInvalid
	}
	roles := make([]string, len(bundle))
	for i, role := range bundle {
		roles[i] = string(role)
	}
	return roles, nil
}

type invitationApproval struct {
	membership, access, activity, content string
}

func (approval invitationApproval) bind(binding string) string {
	return invitationDigest(binding, approval.membership, approval.access, approval.activity, approval.content)
}

// Bind both issuance and revocation to the four active grants under the actor lock on writes.
// 签发和撤销都绑定四项有效分配，写入时持有操作者账户锁。
func (approval *invitationApproval) loadGlobal(ctx context.Context, tx pgx.Tx, actor string, write bool) error {
	query := `SELECT a.id::text, b.id::text, c.id::text, g.id::text FROM role_assignments a` + assignmentContextSQL + `
		JOIN role_assignments b ON b.user_id=a.user_id AND b.role_id='activity_admin'
			AND b.scope='global' AND b.revoked_at IS NULL
		JOIN role_assignments c ON c.user_id=a.user_id AND c.role_id='content_admin'
			AND c.scope='global' AND c.revoked_at IS NULL
		JOIN role_assignments g ON g.user_id=a.user_id AND g.role_id='membership_admin'
			AND g.scope='global' AND g.revoked_at IS NULL
		JOIN role_permissions p ON p.role_id=a.role_id AND p.permission_id='rbac.assignment.grant'
		WHERE a.user_id=$1 AND a.role_id='access_admin' AND ` + activeAssignmentSQL
	if write {
		query += ` FOR SHARE OF a, b, c, g, p`
	}
	err := tx.QueryRow(ctx, query, actor).Scan(&approval.access, &approval.activity, &approval.content, &approval.membership)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrForbidden
	}
	if err != nil {
		return ErrUnavailable
	}
	return nil
}

func (d *invitationDecision) bindRevocation(ctx context.Context, tx pgx.Tx, actor string, write bool) error {
	var active bool
	var preset invitation.Preset
	err := tx.QueryRow(ctx, `SELECT active_slot AND expires_at > statement_timestamp(), account_type, department_slugs, roles
		FROM invitations WHERE id=$1`, d.id).Scan(&active, &preset.AccountType, &preset.DepartmentSlugs, &preset.Roles)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		if write {
			return ErrStepUp
		}
		return invitation.ErrNotFound
	case err != nil:
		return ErrUnavailable
	case !active && !write:
		return invitation.ErrNotRevocable
	}
	// On writes, check the proof before reporting a consumed or expired invitation.
	// 写入时先核验证明，再由持有行锁的撤销操作报告邀请已使用或过期。
	d.input.Preset = preset
	if len(preset.Roles) != 0 {
		var grants invitationApproval
		if err := grants.loadGlobal(ctx, tx, actor, write); err != nil {
			return err
		}
		d.binding = grants.bind(d.binding)
		if slices.Contains(preset.Roles, string(AccessAdmin)) {
			d.purpose = invitationFullAdminPurpose
		}
	}
	d.binding = invitationDigest(d.binding, string(preset.AccountType), strings.Join(preset.DepartmentSlugs, ","), strings.Join(preset.Roles, ","))
	return nil
}
