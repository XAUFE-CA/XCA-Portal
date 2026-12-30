//go:build integration

package migrations_test

import (
	"strings"
	"testing"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/authorization"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/testdb"
	"github.com/XAUFE-CA/XCA-Portal/backend/migrations"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func recoverGlobal(t *testing.T, pool *pgxpool.Pool, userID string) {
	t.Helper()
	assignment, err := authorization.New(pool).Operate(t.Context(), authorization.Operation{
		Action: "recover", UserID: userID, Operator: "recovery-operator", Reason: "approved offline recovery",
	})
	if err != nil || assignment.Role != authorization.AccessAdmin || !assignment.Effective {
		t.Fatalf("controlled repair did not establish effective access: %v", err)
	}
}

const legacyAccess = `INSERT INTO users(email,login_name,display_name,status) VALUES
	('legacy@example.invalid','legacy','Legacy','active'), ('disabled@example.invalid','disabled','Disabled','disabled');
	INSERT INTO role_assignments(user_id,role_id,scope,grant_source,grant_operator,grant_reason)
	SELECT id,'access_admin','global','cli','legacy-ops','legacy assignment' FROM users WHERE login_name IN ('legacy','disabled');`

const grantApproverContent = `INSERT INTO role_assignments(user_id,role_id,scope,grant_source,grant_operator,grant_reason)
	SELECT id,'content_admin','global','cli','ops','content access' FROM users WHERE login_name='approver';`

const grantApproverAccess = `INSERT INTO role_assignments(user_id,role_id,scope,grant_source,grant_operator,grant_reason)
	SELECT id,'access_admin','global','cli','ops','global access' FROM users WHERE login_name='approver';`

const legacyCompleteApprover = `INSERT INTO role_assignments(user_id,role_id,scope,grant_source,grant_operator,grant_reason)
	SELECT id,'activity_admin','global','cli','ops','activity access' FROM users WHERE login_name='approver';` + grantApproverAccess

const completeApprover = grantApproverContent + legacyCompleteApprover

func TestLegacyAccessRequiresCleanOfflineRepair(t *testing.T) {
	dsn := testdb.New(t)
	if err := migrations.MigrateTo(dsn, 11); err != nil {
		t.Fatal(err)
	}
	c := connect(t, dsn)
	execPreset(t, c, legacyAccess)
	pool, err := pgxpool.New(t.Context(), dsn)
	if err != nil {
		t.Fatal("cannot create isolated repair pool")
	}
	defer pool.Close()
	if err := migrations.CheckRoleSchema(t.Context(), pool); err == nil {
		t.Fatal("API would accept legacy access without the new guards")
	}
	if err := migrations.Up(dsn); err == nil || !strings.Contains(err.Error(), "xcactl rbac recover") || strings.Contains(err.Error(), dsn) {
		t.Fatalf("missing safe preflight recovery instructions: %v", err)
	}
	assertMigrationVersion(t, c, 11)
	requirePreset(t, c, "preflight changed authority or history", `SELECT count(*)=2 AND bool_and(revoked_at IS NULL)
		AND (SELECT count(*)=2 FROM audit_events) AND NOT EXISTS (SELECT FROM memberships)
		AND NOT (SELECT requires_active_member FROM roles WHERE id='access_admin') FROM role_assignments`)
	var userID string
	if err := c.QueryRow(t.Context(), `SELECT id::text FROM users WHERE login_name='legacy'`).Scan(&userID); err != nil {
		t.Fatal(err)
	}
	recoverGlobal(t, pool, userID)
	requirePreset(t, c, "repair omitted history or split its audit", `SELECT count(*)=6 AND count(DISTINCT correlation_id)=1
		AND count(*) FILTER (WHERE operation='role.recover' AND role_id='access_admin')=1
		AND count(*) FILTER (WHERE operation='role.revoked' AND role_id='access_admin')=1
		AND count(*) FILTER (WHERE operation='role.granted')=2
		AND count(*) FILTER (WHERE operation='membership.created' AND after_state='pending')=1
		AND count(*) FILTER (WHERE operation='membership.status_changed' AND after_state='active')=1
		FROM audit_events WHERE operator='recovery-operator' AND reason='approved offline recovery'`)
	if err := migrations.Up(dsn); err != nil {
		t.Fatal(err)
	}
	assertMigrationVersion(t, c, latestMigration)
	requirePreset(t, c, "upgrade changed the chosen administrator or re-enabled disabled access", `SELECT
		count(*) FILTER (WHERE u.login_name='legacy' AND a.revoked_at IS NULL)=4
		AND count(*) FILTER (WHERE u.login_name='legacy' AND a.role_id='content_admin' AND a.grant_operator='migration-v24')=1
		AND count(*) FILTER (WHERE u.login_name='legacy' AND a.revoke_operator='recovery-operator')=1
		AND count(*) FILTER (WHERE u.login_name='disabled' AND a.revoked_at IS NULL)=0
		AND count(*) FILTER (WHERE u.login_name='disabled' AND a.revoke_operator='migration-v12')=1
		FROM role_assignments a JOIN users u ON u.id=a.user_id`)
	if err := migrations.CheckRoleSchema(t.Context(), pool); err != nil {
		t.Fatal(err)
	}
}

func TestUpgradeRetainsCompleteGrantsAndDoesNotExpandInvitations(t *testing.T) {
	dsn := testdb.New(t)
	if err := migrations.MigrateTo(dsn, 11); err != nil {
		t.Fatal(err)
	}
	c := connect(t, dsn)
	execPreset(t, c, presetApprover+legacyCompleteApprover+legacyAccess+approveMember+memberPreset)
	execPreset(t, c, `CREATE TEMP TABLE retained_grants AS SELECT a.* FROM role_assignments a JOIN users u ON u.id=a.user_id
		WHERE u.login_name='approver'; CREATE TEMP TABLE retained_audit AS SELECT * FROM audit_events;
		CREATE TEMP TABLE retained_invitation AS SELECT * FROM invitations`)
	if err := migrations.MigrateTo(dsn, 23); err != nil {
		t.Fatal(err)
	}
	requirePreset(t, c, "migration changed complete grants or prior audits", `SELECT NOT EXISTS (
		SELECT * FROM retained_grants EXCEPT SELECT * FROM role_assignments)
		AND NOT EXISTS (SELECT * FROM retained_audit EXCEPT SELECT * FROM audit_events)
		AND (SELECT count(*)=3 FROM role_assignments WHERE revoked_at IS NULL)
		AND (SELECT count(*)=2 AND count(DISTINCT e.correlation_id)=1 FROM audit_events e JOIN role_assignments a ON a.id=e.role_assignment_id
			WHERE e.operation='role.revoked' AND e.operator='migration-v12' AND e.actor_source='cli'
			AND a.grant_operator='legacy-ops' AND a.revoked_at IS NOT NULL AND a.revoke_reason=e.reason)`)
	requirePreset(t, c, "migration changed the original invitation approval", `SELECT i.roles='{}' AND i.approval_access_id IS NULL
		AND i.approval_activity_id IS NULL AND (to_jsonb(i)-ARRAY['roles','approval_access_id','approval_activity_id'])=to_jsonb(old)
		FROM invitations i JOIN retained_invitation old USING (id)`)
	execPreset(t, c, consumePreset+approveMember+activatePreset+assignPreset)
	requirePreset(t, c, "legacy invitation inherited roles", `SELECT used_at IS NOT NULL AND NOT EXISTS
		(SELECT FROM role_assignments a WHERE a.user_id=i.user_id) FROM invitations i`)
	if err := migrations.MigrateTo(dsn, 11); err != nil {
		t.Fatal(err)
	}
	assertMigrationVersion(t, c, 11)
	requirePreset(t, c, "downgrade restored retired grants or lost approvals", `SELECT (SELECT count(*)=2 FROM role_assignments
		WHERE revoke_operator='migration-v12') AND i.approval_assignment_id=old.approval_assignment_id AND i.used_at IS NOT NULL
		FROM invitations i JOIN retained_invitation old USING (id)`)
}

func TestContentRoleUpgradeGrantsOnlyExistingGlobalAdministrators(t *testing.T) {
	dsn := testdb.New(t)
	if err := migrations.MigrateTo(dsn, 23); err != nil {
		t.Fatal(err)
	}
	c := connect(t, dsn)
	execPreset(t, c, presetApprover+legacyCompleteApprover+secondMember+grantSecondOrdinary+`
		INSERT INTO users(email,login_name,display_name) VALUES ('third@example.invalid','third','Third');
		INSERT INTO memberships(user_id,status,joined_at) SELECT id,'active',now() FROM users WHERE login_name='third';
		INSERT INTO role_assignments(user_id,role_id,scope,grant_source,grant_operator,grant_reason)
			SELECT id,'membership_admin','global','cli','ops','member access' FROM users WHERE login_name='third';
		CREATE TEMP TABLE original_assignments AS TABLE role_assignments;
		CREATE TEMP TABLE original_audit AS TABLE audit_events;`)
	for range 2 {
		if err := migrations.MigrateTo(dsn, 24); err != nil {
			t.Fatal(err)
		}
		assertMigrationVersion(t, c, 24)
		requirePreset(t, c, "upgrade changed existing grants or audit history", `SELECT
			NOT EXISTS (TABLE original_assignments EXCEPT TABLE role_assignments)
			AND NOT EXISTS (TABLE original_audit EXCEPT TABLE audit_events)
			AND (SELECT count(*)=7 FROM role_assignments)
			AND (SELECT count(*)=1 FROM (TABLE audit_events EXCEPT TABLE original_audit) added)`)
		requirePreset(t, c, "missing or misattributed content grant", `SELECT count(*)=1 AND bool_and(u.login_name='approver'
			AND a.revoked_at IS NULL AND a.grant_source='cli' AND a.grant_operator='migration-v24'
			AND e.target_user_id=u.id AND e.role_id=a.role_id AND e.operation='role.granted'
			AND e.actor_source='cli' AND e.operator=a.grant_operator AND e.reason=a.grant_reason)
			FROM role_assignments a JOIN users u ON u.id=a.user_id JOIN audit_events e ON e.role_assignment_id=a.id
			WHERE a.role_id='content_admin'`)
		requirePreset(t, c, "legacy ordinary grants acquired gallery permissions", `SELECT NOT EXISTS (
			SELECT FROM role_assignments a JOIN users u ON u.id=a.user_id JOIN role_permissions p USING(role_id)
			WHERE u.login_name IN ('second','third') AND p.permission_id IN ('gallery.review','gallery.purge','gallery.audit.read'))`)
	}
	assertPostgresCode(t, c, "23514", grantSecondAccess)
	assertPostgresCode(t, c, "23514", strings.Replace(revokeActivity, "activity_admin", "content_admin", 1))
	assertBlockedRollback(t, dsn, c, 24, galleryRollbackReason)
}

func TestContentRoleRollbackRetainsRevokedHistory(t *testing.T) {
	dsn := testdb.New(t)
	if err := migrations.MigrateTo(dsn, 24); err != nil {
		t.Fatal(err)
	}
	c := connect(t, dsn)
	execPreset(t, c, presetApprover)
	if err := migrations.Down(dsn); err != nil {
		t.Fatal(err)
	}
	assertMigrationVersion(t, c, 23)
	requirePreset(t, c, "rollback left the new catalog or removed review from v23", `SELECT
		NOT EXISTS (SELECT FROM roles WHERE id='content_admin')
		AND NOT EXISTS (SELECT FROM permissions WHERE id IN ('gallery.purge','gallery.audit.read'))
		AND NOT EXISTS (SELECT FROM information_schema.columns WHERE table_schema=current_schema()
			AND table_name='invitations' AND column_name='approval_content_id')
		AND (SELECT role_id='membership_admin' FROM role_permissions WHERE permission_id='gallery.review')`)
	if err := migrations.MigrateTo(dsn, 24); err != nil {
		t.Fatal(err)
	}
	execPreset(t, c, grantApproverContent)
	assertBlockedRollback(t, dsn, c, 24, galleryRollbackReason)
	execPreset(t, c, strings.Replace(revokeActivity, "activity_admin", "content_admin", 1))
	assertBlockedRollback(t, dsn, c, 24, galleryRollbackReason)
	requirePreset(t, c, "rollback lost the only content assignment or revocation audit", `SELECT
		a.revoked_at IS NOT NULL AND e.reason=a.revoke_reason AND e.operator=a.revoke_operator
		FROM role_assignments a JOIN audit_events e ON e.role_assignment_id=a.id
		WHERE a.role_id='content_admin' AND e.operation='role.revoked'`)
}

func TestPreSplitRoleHistoryStillRequiresV12(t *testing.T) {
	for _, tc := range []struct {
		name string
		sql  string
	}{
		{"invitation", approveMember + inviteRoles + `'member','{}',gen_random_uuid(),NULL,NULL,'{activity_admin,membership_admin}');`},
		{"web access", secondMember + grantSecondOrdinary + `INSERT INTO role_assignments(user_id,role_id,scope,grant_source,granted_by,grant_reason)
			SELECT u.id,'access_admin','global','web',actor.id,'approved full bundle' FROM users u CROSS JOIN users actor
			WHERE u.login_name='second' AND actor.login_name='approver'`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dsn := testdb.New(t)
			if err := migrations.MigrateTo(dsn, 23); err != nil {
				t.Fatal(err)
			}
			c := connect(t, dsn)
			execPreset(t, c, presetApprover+legacyCompleteApprover+tc.sql)
			refuseRoleDowngrade(t, dsn, c)
		})
	}
}

func refuseRoleDowngrade(t *testing.T, dsn string, c *pgx.Conn) {
	t.Helper()
	if err := migrations.MigrateTo(dsn, 12); err != nil {
		t.Fatal(err)
	}
	if err := migrations.Down(dsn); err == nil || !strings.Contains(err.Error(), "require migration 000012") || strings.Contains(err.Error(), dsn) {
		t.Fatalf("missing protected downgrade diagnostic: %v", err)
	}
	assertMigrationVersion(t, c, 12)
}

func TestFullStepUpCannotDowngradeToOTPOrLegacySchema(t *testing.T) {
	dsn := testdb.New(t)
	if err := migrations.Up(dsn); err != nil {
		t.Fatal(err)
	}
	c := connect(t, dsn)
	execPreset(t, c, presetApprover+`INSERT INTO sessions(user_id,session_digest,expires_at)
		SELECT id,decode(repeat('15',32),'hex'),clock_timestamp()+interval '1 hour' FROM users`)
	passkey := strings.Replace(insertStepUp, "$3,true,", "$3,false,", 1)
	target := strings.Repeat("a", 64)
	for _, purpose := range []string{"rbac_full_admin", "invitation_full_admin"} {
		assertPostgresCode(t, c, "23514", insertStepUp, "51", purpose, target)
		assertPostgresCode(t, c, "23514", passkey, "51", purpose, nil)
		assertPostgresCode(t, c, "23514", passkey, "51", purpose, strings.ToUpper(target))
		if _, err := c.Exec(t.Context(), passkey, "51", purpose, target); err != nil {
			t.Fatal(err)
		}
		refuseRoleDowngrade(t, dsn, c)
		requirePreset(t, c, "downgrade discarded an active proof", `SELECT NOT verified_by_otp AND expires_at>now() FROM passkey_step_up`)
		execPreset(t, c, `DELETE FROM passkey_step_up`)
	}
}
