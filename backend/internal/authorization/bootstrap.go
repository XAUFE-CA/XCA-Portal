package authorization

import (
	"context"
	"errors"
	"fmt"
	"slices"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/account"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/audit"
	"github.com/jackc/pgx/v5"
)

var ErrAccountInactive = errors.New("account_inactive")

// The runtime cannot read schema_migrations, so require matching schema and catalog fingerprints.
// 运行角色无权读取 schema_migrations，须同时核对数据库结构和角色目录。
func lockOperationalCatalog(ctx context.Context, tx pgx.Tx, action string) ([]Role, error) {
	if err := lockDirectory(ctx, tx); err != nil {
		return nil, err
	}
	var roles []Role
	var memberApproval, contentApproval, purges bool
	err := tx.QueryRow(ctx, `SELECT ARRAY(SELECT id FROM roles ORDER BY id COLLATE "C"),
		EXISTS (SELECT FROM pg_attribute WHERE attrelid='invitations'::regclass AND attname='approval_assignment_id' AND NOT attisdropped),
		EXISTS (SELECT FROM pg_attribute WHERE attrelid='invitations'::regclass AND attname='approval_content_id' AND NOT attisdropped),
		to_regclass('gallery.admin_purges') IS NOT NULL`).Scan(&roles, &memberApproval, &contentApproval, &purges)
	if err != nil || !memberApproval || contentApproval != purges {
		return nil, ErrUnavailable
	}
	expected := bundleRoles("full_admin")
	if !contentApproval {
		// Never apply the four-role last-admin check to a legacy three-role directory.
		// 不得在旧版三角色目录上按四项分配判断最后一位全局管理员。
		if action != "bootstrap" && action != "recover" {
			return nil, ErrConflict
		}
		expected = []Role{AccessAdmin, ActivityAdmin, MembershipAdmin}
	}
	if !slices.Equal(roles, expected) {
		return nil, ErrUnavailable
	}
	return roles, nil
}

// The directory and target account stay locked through membership, all grants and their audits.
// 从核验成员资格到授权与审计完成，始终持有目录锁和目标账户锁。
func establishFullAdmin(ctx context.Context, tx pgx.Tx, op Operation, reason string, roles []Role) (Assignment, error) {
	var history, effective bool
	err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM role_assignments WHERE role_id='access_admin'),
		EXISTS (SELECT FROM role_assignments a`+assignmentContextSQL+`
			WHERE `+activeAssignmentSQL+` AND a.role_id=ANY($1::text[])
			GROUP BY a.user_id HAVING count(*)=cardinality($1))`, roles).Scan(&history, &effective)
	if err != nil {
		return Assignment{}, ErrUnavailable
	}
	recovery := op.Action == "recover"
	if history != recovery || effective {
		return Assignment{}, ErrConflict
	}
	status, err := account.MembershipStatusInTx(ctx, tx, op.UserID)
	if err != nil {
		return Assignment{}, ErrUnavailable
	}
	if status != "" && status != "active" {
		return Assignment{}, fmt.Errorf("%w: membership_inactive (%s)", ErrConflict, status)
	}
	if err := audit.AttributeCLI(ctx, tx, op.Operator, reason); err != nil {
		return Assignment{}, ErrUnavailable
	}
	source := "cli_bootstrap"
	if recovery {
		// Retire an incomplete v11 grant before membership or ordinary grants could make it effective.
		// 先结束 v11 的不完整分配，避免建立成员资格或补授普通角色使旧分配生效。
		if _, err := tx.Exec(ctx, `UPDATE role_assignments SET revoked_at=clock_timestamp(),
			revoke_source='cli', revoke_reason=$2, revoke_operator=$3
			WHERE user_id=$1 AND role_id='access_admin' AND revoked_at IS NULL`, op.UserID, reason, op.Operator); err != nil {
			return Assignment{}, ErrUnavailable
		}
		source = "cli_recover"
	}
	if status == "" {
		if err := account.ActivateNewMemberInTx(ctx, tx, op.UserID); err != nil {
			return Assignment{}, ErrUnavailable
		}
	}
	if _, err := insertMissingRoles(ctx, tx, op.UserID, roles[1:], nil, &op.Operator, "cli", reason); err != nil {
		return Assignment{}, err
	}
	entry, err := insertAssignment(ctx, tx, op.UserID, AccessAdmin, nil, &op.Operator, source, reason)
	if err != nil {
		return Assignment{}, err
	}
	// Report the actual grants, including on offline databases awaiting the v24 migration.
	// 按实际分配报告结果，兼容尚待升级至 v24 的停写数据库。
	err = tx.QueryRow(ctx, `SELECT ARRAY(SELECT a.role_id FROM role_assignments a`+assignmentContextSQL+`
		WHERE a.user_id=$1 AND a.role_id=ANY($2::text[]) AND `+activeAssignmentSQL+`
		ORDER BY a.role_id COLLATE "C" DESC)`, op.UserID, roles).Scan(&entry.AdminRoles)
	entry.Effective = len(entry.AdminRoles) == len(roles)
	if err != nil || !entry.Effective {
		return Assignment{}, ErrUnavailable
	}
	return entry, nil
}
