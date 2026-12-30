//go:build integration

package migrations_test

import (
	"strings"
	"testing"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/testdb"
	"github.com/XAUFE-CA/XCA-Portal/backend/migrations"
)

const githubOnlyIntent = `ALTER TABLE passkey_step_up DROP CONSTRAINT passkey_step_up_intent;
	ALTER TABLE passkey_step_up ADD CONSTRAINT passkey_step_up_intent CHECK (
		(purpose IN ('oidc_reauth', 'activity_checkin', 'rbac_full_admin', 'invitation_full_admin', 'gallery_purge')
			AND NOT verified_by_otp AND operation_target IS NOT NULL AND operation_target COLLATE "C" ~ '^[0-9a-f]{64}$') OR
		(purpose IN ('register', 'revoke') AND operation_target IS NULL AND NOT verified_by_otp) OR
		(purpose IN ('rbac_grant', 'rbac_revoke', 'membership_status', 'invitation_create', 'invitation_revoke',
			'activity_cancel', 'activity_archive', 'activity_organizer', 'activity_attendance_override', 'github_manage')
			AND operation_target IS NOT NULL AND operation_target COLLATE "C" ~ '^[0-9a-f]{64}$'
			AND (NOT verified_by_otp OR credential_id IS NULL)))`

// Restore the previous v25 constraints independently of the in-place upgrade code.
// 独立于原地升级代码还原旧版 v25 的约束。
const githubOnlyDraft = `ALTER TABLE sessions DROP CONSTRAINT sessions_oauth_binding_id_fkey,
	DROP CONSTRAINT sessions_authentication_method_check, DROP CONSTRAINT sessions_oauth_source, DROP CONSTRAINT sessions_oauth_login,
	ADD CONSTRAINT sessions_oauth_binding_id_fkey FOREIGN KEY (oauth_binding_id) REFERENCES oauth_bindings(id) ON DELETE SET NULL,
	ADD CONSTRAINT sessions_authentication_method_check CHECK (authentication_method IN ('email_otp','passkey','totp','oauth_github')),
	ADD CONSTRAINT sessions_oauth_source CHECK (oauth_binding_id IS NULL OR
		(authentication_method IS NOT NULL AND authentication_method='oauth_github')),
	ADD CONSTRAINT sessions_oauth_login CHECK (authentication_method<>'oauth_github' OR
		(otp_verified_at IS NULL AND (oauth_binding_id IS NOT NULL OR revoked_at IS NOT NULL)));
	ALTER TABLE oauth_bindings DROP COLUMN authentication_method, DROP CONSTRAINT oauth_bindings_identity,
		ADD CONSTRAINT oauth_bindings_provider_check CHECK (provider='github'),
		ADD CONSTRAINT oauth_bindings_namespace_check CHECK (namespace='github.com'),
		ADD CONSTRAINT oauth_bindings_subject_check CHECK (subject ~ '^[1-9][0-9]{0,19}$');
	ALTER TABLE oauth_flows DROP COLUMN provider,
		ADD CONSTRAINT oauth_flows_subject_check CHECK (subject ~ '^[1-9][0-9]{0,19}$'); ` + githubOnlyIntent

func TestOAuthUpgradeGitHubOnlyDraftInPlace(t *testing.T) {
	dsn := testdb.New(t)
	owner := connect(t, dsn)
	app, role, pool := mediaRuntime(t, dsn, owner)
	if err := migrations.Up(dsn); err != nil {
		t.Fatal(err)
	}
	execPreset(t, owner, githubOnlyDraft)
	execPreset(t, app, `INSERT INTO users(email,login_name,display_name) VALUES ('actor@example.invalid','actor','Actor'),
		('other@example.invalid','other','Other');
		INSERT INTO oauth_bindings(user_id,subject) SELECT id,'42' FROM users WHERE login_name='actor';
		INSERT INTO sessions(session_digest,user_id,expires_at,authentication_method,oauth_binding_id)
		SELECT sha256('github'),user_id,now()+interval '1 hour','oauth_github',id FROM oauth_bindings;
		INSERT INTO oauth_flows(state_digest,browser_digest,client_id,redirect_uri,expires_at,claimed,result_digest,binding_id)
		SELECT sha256('state'),sha256('browser'),'app','https://example.invalid/callback',now()+interval '3 minutes',true,sha256('result'),id
		FROM oauth_bindings;
		INSERT INTO auth_operations(id,kind,state) VALUES(gen_random_uuid(),'oauth_manage','completed');
		INSERT INTO oauth_operation_effects(operation_id,binding_id,actor_session_digest,effect)
		SELECT o.id,b.id,sha256('github'),'bind' FROM auth_operations o CROSS JOIN oauth_bindings b`)
	if _, err := app.Exec(t.Context(), insertStepUp, "01", "github_manage", strings.Repeat("c", 64)); err != nil {
		t.Fatal(err)
	}
	execPreset(t, owner, `CREATE TEMP TABLE original AS SELECT id,created_at,tableoid AS bindings_table,
		'oauth_flows'::regclass::oid AS flows_table FROM oauth_bindings`)
	if migrations.CheckOAuthSchema(t.Context(), pool) == nil || migrations.CheckTOTPSchema(t.Context(), pool) == nil {
		t.Fatal("API accepted the GitHub-only draft before migration")
	}
	assertBlockedRollback(t, dsn, owner, 25, "without the expected OAuth schema")
	const intact = `SELECT NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid='oauth_flows'::regclass AND attname='provider' AND NOT attisdropped)
		AND EXISTS (SELECT FROM pg_constraint WHERE conrelid='oauth_bindings'::regclass AND conname='oauth_bindings_provider_check')
		AND EXISTS (SELECT FROM oauth_bindings b JOIN original o ON b.id=o.id AND b.tableoid=o.bindings_table)`
	requirePreset(t, owner, "a read or rollback upgraded the GitHub draft", intact)
	execPreset(t, owner, `GRANT UPDATE(effect) ON oauth_operation_effects TO `+role)
	if err := migrations.Up(dsn); err == nil || !strings.Contains(err.Error(), "without the expected OAuth schema") {
		t.Fatalf("expected excessive draft permissions to block the upgrade: %v", err)
	}
	assertMigrationVersion(t, owner, 25)
	requirePreset(t, owner, "permission failure changed the draft", intact)
	execPreset(t, owner, `REVOKE UPDATE(effect) ON oauth_operation_effects FROM `+role)

	// The old foreign key accepted a different account; a failed conversion must roll back all DDL.
	// 旧外键允许跨账户引用，转换失败时必须回滚全部结构变更。
	execPreset(t, app, `INSERT INTO sessions(session_digest,user_id,expires_at,authentication_method,oauth_binding_id)
		SELECT sha256('mixed'),u.id,now()+interval '1 hour','oauth_github',b.id FROM users u CROSS JOIN oauth_bindings b WHERE u.login_name='other'`)
	if err := migrations.Up(dsn); err == nil {
		t.Fatal("upgrade accepted a session owned by a different account")
	}
	assertMigrationVersion(t, owner, 25)
	requirePreset(t, owner, "failed conversion partially upgraded the draft", intact)
	execPreset(t, app, `DELETE FROM sessions WHERE session_digest=sha256('mixed')`)

	results := make(chan error, 2)
	for range 2 {
		go func() { results <- migrations.Up(dsn) }()
	}
	for range 2 {
		if err := <-results; err != nil {
			t.Errorf("concurrent draft upgrade: %v", err)
		}
	}
	assertMigrationVersion(t, owner, 25)
	if err := migrations.CheckOAuthSchema(t.Context(), pool); err != nil {
		t.Fatal(err)
	}
	if err := migrations.CheckTOTPSchema(t.Context(), pool); err != nil {
		t.Fatal(err)
	}
	requirePreset(t, owner, "upgrade replaced a table, session, binding, flow, effect or proof", `SELECT b.tableoid=o.bindings_table
		AND f.tableoid=o.flows_table AND b.created_at=o.created_at AND b.subject='42' AND b.namespace='github.com'
		AND b.provider='github' AND f.provider='github' AND f.result_digest=sha256('result') AND s.revoked_at IS NULL
		AND s.authentication_method='oauth_github' AND e.effect='bind' AND p.purpose='github_manage'
		FROM original o JOIN oauth_bindings b ON b.id=o.id JOIN oauth_flows f ON f.binding_id=o.id
		JOIN sessions s ON s.oauth_binding_id=o.id JOIN oauth_operation_effects e ON e.binding_id=o.id AND e.actor_session_digest=s.session_digest
		JOIN passkey_step_up p ON p.session_id=s.id`)
	execPreset(t, app, `INSERT INTO oauth_bindings(user_id,provider,namespace,subject) SELECT user_id,'qq','123',repeat('Aa09',8) FROM oauth_bindings`)
	assertBlockedRollback(t, dsn, owner, 25, oauthRollbackReason)
}
