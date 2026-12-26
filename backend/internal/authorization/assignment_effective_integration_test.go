//go:build integration

package authorization_test

import (
	"slices"
	"testing"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/account"
	az "github.com/XAUFE-CA/XCA-Portal/backend/internal/authorization"
)

func TestAssignmentEffectivenessIsSeparateFromRevocation(t *testing.T) {
	f := setup(t)
	reader, token := f.user(t, "directory-reader", false)
	target, targetToken := f.user(t, "role-holder", false)
	_, err := f.op("bootstrap", reader, "", "")
	check(t, err, nil)
	// Recreate a legacy open assignment, then enforce the current guard on every tested write.
	// 模拟历史遗留的未撤销分配，随后对所有受测写入启用当前约束。
	_, err = f.db.Exec(f.ctx, `ALTER TABLE role_assignments DISABLE TRIGGER rbac_guard_assignment`)
	check(t, err, nil)
	accessID := f.legacyAccess(t, target)
	_, err = f.db.Exec(f.ctx, `ALTER TABLE role_assignments ENABLE TRIGGER rbac_guard_assignment`)
	check(t, err, nil)
	var memberID string
	check(t, f.db.QueryRow(f.ctx, `INSERT INTO role_assignments(user_id,role_id,scope,grant_source,grant_operator,grant_reason)
		VALUES ($1,'membership_admin','global','cli','fixture','existing grant') RETURNING id::text`, target).Scan(&memberID), nil)
	filter := az.Filter{UserID: target, ActiveOnly: true, Limit: 10}
	assertOpen := func(wantAccess, wantMember bool) {
		t.Helper()
		page, err := f.service.Assignments(f.ctx, token, filter)
		check(t, err, nil)
		if len(page.Assignments) != 2 {
			t.Fatalf("active_only omitted unrevoked facts: %+v", page)
		}
		want := map[string]bool{accessID: wantAccess, memberID: wantMember}
		for _, a := range page.Assignments {
			effective, found := want[a.ID]
			if !found || a.Effective != effective || a.RevokedAt != nil || a.RevokeSource != nil {
				t.Fatalf("expected unrevoked assignment with effective=%v, got %+v", effective, a)
			}
			delete(want, a.ID)
		}
	}
	assertOpen(false, false)
	webRevoke := az.Intent{Purpose: "rbac_revoke", AssignmentID: memberID}
	check(t, f.service.CheckIntent(f.ctx, token, webRevoke), az.ErrConflict)
	members := account.New(f.db)
	check(t, members.SetMembershipStatus(f.ctx, target, "pending"), nil)
	assertOpen(false, false)
	state, err := f.service.MyPermissions(f.ctx, targetToken)
	check(t, err, nil)
	if len(state.Roles) != 0 || len(state.Permissions) != 0 {
		t.Fatalf("authorization disagrees with the pending member's assignment results: %+v", state)
	}
	check(t, members.SetMembershipStatus(f.ctx, target, "active"), nil)
	assertOpen(false, true)
	state, err = f.service.MyPermissions(f.ctx, targetToken)
	check(t, err, nil)
	if len(state.Roles) != 1 || !slices.Contains(state.Permissions, az.MembershipManage) || slices.Contains(state.Permissions, az.AssignmentRead) {
		t.Fatalf("incomplete legacy grant enabled role management: %+v", state)
	}
	_, err = f.service.Catalog(f.ctx, targetToken)
	check(t, err, az.ErrForbidden)
	for _, role := range []az.Role{az.ActivityAdmin, az.ContentAdmin} {
		_, err = f.op("grant", target, "", role)
		check(t, err, az.ErrConflict)
	}
	_, err = f.bundle(target, "operations_admin")
	check(t, err, az.ErrConflict)
	_, err = f.bundle(target, "full_admin")
	check(t, err, az.ErrConflict)
	assertOpen(false, true)
	check(t, f.service.CheckIntent(f.ctx, token, webRevoke), nil)
	_, err = f.db.Exec(f.ctx, `UPDATE users SET status='disabled' WHERE id=$1`, target)
	check(t, err, nil)
	check(t, f.service.CheckIntent(f.ctx, token, webRevoke), az.ErrConflict)
	_, err = f.service.MyPermissions(f.ctx, targetToken)
	check(t, err, az.ErrUnauthenticated)
	_, err = f.op("revoke", "", memberID, "")
	check(t, err, az.ErrConflict)
	page, err := f.service.Assignments(f.ctx, token, filter)
	check(t, err, nil)
	if len(page.Assignments) != 0 {
		t.Fatalf("active_only included a revoked assignment: %+v", page)
	}
	filter.ActiveOnly = false
	page, err = f.service.Assignments(f.ctx, token, filter)
	check(t, err, nil)
	if len(page.Assignments) != 2 {
		t.Fatalf("missing assignment history: %+v", page)
	}
	for _, ended := range page.Assignments {
		if ended.Effective || ended.RevokedAt == nil || ended.RevokeSource == nil || *ended.RevokeSource != "account_lifecycle" {
			t.Fatalf("account disable did not retire the assignment: %+v", ended)
		}
		if ended.ID == memberID && ended.GrantReason != "existing grant" {
			t.Fatalf("revocation changed the original reason: %+v", ended)
		}
	}
}
