//go:build integration

package migrations_test

import (
	"strings"
	"testing"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/testdb"
	"github.com/XAUFE-CA/XCA-Portal/backend/migrations"
)

const oauthRollbackReason = "OAuth bindings, flows, operations or sessions require migration 000025"

func TestGitHubOAuthUpgradeAndRollback(t *testing.T) {
	dsn := testdb.New(t)
	owner := connect(t, dsn)
	app, role, pool := mediaRuntime(t, dsn, owner)
	if err := migrations.MigrateTo(dsn, 24); err != nil {
		t.Fatal(err)
	}
	if err := migrations.CheckOAuthSchema(t.Context(), pool); err == nil {
		t.Fatal("API accepted a schema without OAuth bindings")
	}
	execPreset(t, app, `INSERT INTO users(email,login_name,display_name) VALUES ('first@example.invalid','first','First'),
		('second@example.invalid','second','Second');
		INSERT INTO sessions(session_digest,user_id,expires_at,authentication_method)
		SELECT sha256('totp'),id,now()+interval '1 hour','totp' FROM users WHERE login_name='first';
		INSERT INTO auth_operations(id,kind,state,session_digest) VALUES (gen_random_uuid(),'verify','completed',sha256('totp'))`)
	if err := migrations.Up(dsn); err != nil {
		t.Fatal(err)
	}
	assertMigrationVersion(t, owner, latestMigration)
	if err := migrations.CheckTOTPSchema(t.Context(), pool); err != nil {
		t.Fatal(err)
	}
	if err := migrations.CheckOAuthSchema(t.Context(), pool); err != nil {
		t.Fatal(err)
	}
	for _, grant := range []string{"DELETE ON oauth_flows", "UPDATE ON oauth_bindings", "INSERT ON oauth_operation_effects", "INSERT ON sessions",
		"SELECT ON passkey_step_up", "INSERT ON passkey_step_up", "UPDATE ON passkey_step_up", "DELETE ON passkey_step_up"} {
		execPreset(t, owner, `REVOKE `+grant+` FROM `+role)
		if err := migrations.CheckOAuthSchema(t.Context(), pool); err == nil {
			t.Fatalf("API accepted missing %s", grant)
		}
		execPreset(t, owner, `GRANT `+grant+` TO `+role)
	}
	for _, grant := range []string{"UPDATE(binding_id) ON oauth_operation_effects", "DELETE ON oauth_operation_effects", "UPDATE(oauth_binding_id) ON sessions"} {
		execPreset(t, owner, `GRANT `+grant+` TO `+role)
		if err := migrations.CheckOAuthSchema(t.Context(), pool); err == nil {
			t.Fatalf("API accepted excess %s", grant)
		}
		execPreset(t, owner, `REVOKE `+grant+` FROM `+role)
	}
	const bind = `INSERT INTO oauth_bindings(user_id,subject) SELECT id,'123' FROM users WHERE login_name='first'`
	execPreset(t, app, bind)
	assertBlockedRollback(t, dsn, owner, 25, oauthRollbackReason)
	assertPostgresCode(t, app, "23505", `INSERT INTO oauth_bindings(user_id,subject) SELECT id,'123' FROM users WHERE login_name='second'`)
	assertPostgresCode(t, app, "23505", `INSERT INTO oauth_bindings(user_id,subject) SELECT id,'456' FROM users WHERE login_name='first'`)
	for _, value := range []string{"provider='qq'", "namespace='other'", "subject='0'", "subject='0123'", "subject='1.1'", "subject=repeat('1',21)"} {
		assertPostgresCode(t, app, "23514", `UPDATE oauth_bindings SET `+value)
	}
	const login = `INSERT INTO sessions(session_digest,user_id,expires_at,authentication_method,oauth_binding_id,otp_verified_at)
		SELECT sha256('github'),user_id,now()+interval '1 hour',`
	for _, source := range []string{"'email_otp',id,NULL", "NULL,id,NULL", "'oauth_github',id,now()", "'oauth_github',NULL,NULL"} {
		assertPostgresCode(t, app, "23514", login+source+` FROM oauth_bindings`)
	}
	execPreset(t, app, login+`'oauth_github',id,NULL FROM oauth_bindings`)
	assertPostgresCode(t, app, "42501", `UPDATE sessions SET oauth_binding_id=NULL`)
	assertPostgresCode(t, app, "23514", `DELETE FROM oauth_bindings`)
	assertPostgresCode(t, app, "23514", `INSERT INTO auth_operations(id,kind,state,session_digest)
		VALUES(gen_random_uuid(),'oauth_manage','completed',sha256('github'))`)
	execPreset(t, app, `INSERT INTO auth_operations(id,kind,state) VALUES(gen_random_uuid(),'oauth_manage','completed')`)
	const effect = `INSERT INTO oauth_operation_effects(operation_id,binding_id,actor_session_digest,effect)
		SELECT o.id,b.id,`
	const fromBinding = ` FROM auth_operations o CROSS JOIN oauth_bindings b WHERE o.kind='oauth_manage'`
	assertPostgresCode(t, app, "23514", effect+`'short','unbind'`+fromBinding)
	assertPostgresCode(t, app, "23514", effect+`sha256('totp'),'other'`+fromBinding)
	execPreset(t, app, effect+`sha256('totp'),'unbind'`+fromBinding)
	execPreset(t, app, `UPDATE sessions SET revoked_at=clock_timestamp() WHERE oauth_binding_id IS NOT NULL;
		DELETE FROM oauth_bindings; `+bind)
	requirePreset(t, app, "rebinding reassigned an old session or its operation effect", `SELECT s.revoked_at IS NOT NULL
		AND s.oauth_binding_id IS NULL AND s.otp_verified_at IS NULL AND b.id<>e.binding_id AND e.effect='unbind'
		FROM sessions s CROSS JOIN oauth_bindings b CROSS JOIN oauth_operation_effects e WHERE s.authentication_method='oauth_github'`)
	assertPostgresCode(t, app, "42501", `UPDATE oauth_operation_effects SET effect='bind'`)
	assertPostgresCode(t, app, "42501", `DELETE FROM oauth_operation_effects`)
	execPreset(t, app, `DELETE FROM oauth_bindings; DELETE FROM auth_operations WHERE kind='oauth_manage'`)
	requirePreset(t, app, "orphaned OAuth effect", `SELECT NOT EXISTS (SELECT FROM oauth_operation_effects)`)
	assertBlockedRollback(t, dsn, owner, 25, oauthRollbackReason)
	execPreset(t, app, `DELETE FROM sessions WHERE authentication_method='oauth_github';
		INSERT INTO auth_operations(id,kind,state) VALUES(gen_random_uuid(),'oauth_manage','abandoned')`)
	assertBlockedRollback(t, dsn, owner, 25, oauthRollbackReason)
	execPreset(t, app, `DELETE FROM auth_operations WHERE kind='oauth_manage'`)
	if err := migrations.Down(dsn); err != nil {
		t.Fatal(err)
	}
	assertMigrationVersion(t, owner, 24)
	if err := migrations.CheckTOTPSchema(t.Context(), pool); err != nil {
		t.Fatal(err)
	}
	requirePreset(t, app, "rollback lost an unrelated session or operation", `SELECT authentication_method='totp' AND revoked_at IS NULL
		AND kind='verify' AND state='completed' FROM sessions JOIN auth_operations USING(session_digest)`)
	assertPostgresCode(t, app, "23514", `UPDATE sessions SET authentication_method='oauth_github'`)
	assertPostgresCode(t, app, "23514", `INSERT INTO auth_operations(id,kind,state) VALUES(gen_random_uuid(),'oauth_manage','completed')`)
	if err := migrations.Up(dsn); err != nil {
		t.Fatal(err)
	}
	if err := migrations.CheckOAuthSchema(t.Context(), pool); err != nil {
		t.Fatal(err)
	}
}

func TestGitHubStepUpUpgradeAndRollback(t *testing.T) {
	dsn := testdb.New(t)
	owner := connect(t, dsn)
	app, _, pool := mediaRuntime(t, dsn, owner)
	if err := migrations.MigrateTo(dsn, 24); err != nil {
		t.Fatal(err)
	}
	execPreset(t, app, `INSERT INTO users(email,login_name,display_name) VALUES ('actor@example.invalid','actor','Actor');
		INSERT INTO sessions(session_digest,user_id,expires_at,authentication_method)
		SELECT sha256('actor'),id,now()+interval '1 hour','totp' FROM users;
		INSERT INTO totp_credentials(user_id,sealed_secret,confirmed_at,last_step) SELECT id,decode(repeat('02',48),'hex'),now(),1 FROM users;
		INSERT INTO passkey_credentials(user_id,rp_id,credential_id,public_key,sign_count,backup_eligible,backup_state,uv_initialized)
		SELECT id,'localhost','a','b',0,false,false,true FROM users`)
	const purpose = "github_manage"
	target := strings.Repeat("a", 64)
	assertPostgresCode(t, app, "23514", insertStepUp, "01", purpose, target)
	if _, err := app.Exec(t.Context(), insertStepUp, "02", "rbac_grant", target); err != nil {
		t.Fatal(err)
	}
	if err := migrations.Up(dsn); err != nil {
		t.Fatal(err)
	}
	assertMigrationVersion(t, owner, latestMigration)
	if err := migrations.CheckOAuthSchema(t.Context(), pool); err != nil {
		t.Fatal(err)
	}
	for _, invalid := range []any{nil, target[:63], target + "a", strings.ToUpper(target)} {
		assertPostgresCode(t, app, "23514", insertStepUp, "01", purpose, invalid)
	}
	if _, err := app.Exec(t.Context(), insertStepUp, "01", purpose, target); err != nil {
		t.Fatal(err)
	}
	const change = `UPDATE passkey_step_up SET `
	const proof = ` WHERE purpose='github_manage'`
	const passkey = `credential_id=(SELECT id FROM passkey_credentials)`
	const totp = `totp_id=(SELECT id FROM totp_credentials)`
	assertPostgresCode(t, app, "23514", change+passkey+proof)
	assertPostgresCode(t, app, "23514", change+totp+proof)
	execPreset(t, app, change+`verified_by_otp=false,`+passkey+proof)
	assertPostgresCode(t, app, "23514", change+totp+proof)
	execPreset(t, app, change+`credential_id=NULL,`+totp+proof)
	execPreset(t, app, `INSERT INTO oauth_bindings(user_id,subject) SELECT id,'123' FROM users;
		INSERT INTO sessions(session_digest,user_id,expires_at,authentication_method,oauth_binding_id)
		SELECT sha256('github'),user_id,now()+interval '1 hour','oauth_github',id FROM oauth_bindings`)
	assertBlockedRollback(t, dsn, owner, 25, oauthRollbackReason)
	requirePreset(t, app, "rejected rollback altered a proof, binding or session", `SELECT
		EXISTS (SELECT FROM sessions s JOIN oauth_bindings b ON s.oauth_binding_id=b.id
			WHERE b.subject='123' AND s.session_digest=sha256('github') AND s.revoked_at IS NULL AND s.otp_verified_at IS NULL)
		AND operation_target=repeat('a',64) AND totp_id IS NOT NULL FROM passkey_step_up`+proof)
	execPreset(t, app, `DELETE FROM sessions WHERE authentication_method='oauth_github'; DELETE FROM oauth_bindings`)
	if err := migrations.Down(dsn); err != nil {
		t.Fatal(err)
	}
	assertMigrationVersion(t, owner, 24)
	assertPostgresCode(t, app, "23514", insertStepUp, "01", purpose, target)
	requirePreset(t, app, "rollback altered another proof, session or credential", `SELECT
		(SELECT count(*)=1 AND bool_and(purpose='rbac_grant' AND flow_id=decode(repeat('02',32),'hex')
			AND verified_by_otp AND operation_target=repeat('a',64)) FROM passkey_step_up)
		AND EXISTS (SELECT FROM sessions s JOIN totp_credentials t ON t.user_id=s.user_id
			JOIN passkey_credentials p ON p.user_id=s.user_id WHERE s.session_digest=sha256('actor')
			AND s.authentication_method='totp' AND s.revoked_at IS NULL AND t.last_step=1 AND p.revoked_at IS NULL)`)
	if err := migrations.Up(dsn); err != nil {
		t.Fatal(err)
	}
	execPreset(t, owner, `ALTER TABLE passkey_step_up ADD CHECK (purpose <> 'github_manage') NOT VALID`)
	if err := migrations.CheckOAuthSchema(t.Context(), pool); err == nil {
		t.Fatal("API accepted a conflicting GitHub proof constraint")
	}
}

func TestGitHubOAuthFlowsSeparateBindingAndLoginResults(t *testing.T) {
	dsn := testdb.New(t)
	owner := connect(t, dsn)
	app, _, _ := mediaRuntime(t, dsn, owner)
	if err := migrations.MigrateTo(dsn, 25); err != nil {
		t.Fatal(err)
	}
	execPreset(t, app, `INSERT INTO users(email,login_name,display_name) VALUES ('actor@example.invalid','actor','Actor'),
		('other@example.invalid','other','Other');
		INSERT INTO sessions(session_digest,user_id,expires_at,authentication_method,otp_verified_at)
		SELECT sha256('actor'),id,now()+interval '1 hour','email_otp',now() FROM users WHERE login_name='actor';
		INSERT INTO oauth_flows(state_digest,browser_digest,client_id,redirect_uri,expires_at)
		VALUES (sha256('login'),sha256('browser'),'client','https://example.invalid/callback',now()+interval '5 minutes')`)
	assertBlockedRollback(t, dsn, owner, 25, oauthRollbackReason)
	for _, change := range []string{
		"state_digest='short'", "browser_digest='short'", "expires_at=created_at", "expires_at=created_at+interval '301 seconds'",
		"binding_id=gen_random_uuid()", "result_digest=sha256('result'),binding_id=gen_random_uuid()",
		"claimed=true,result_digest='short',binding_id=gen_random_uuid()", "claimed=true,result_digest=sha256('result'),subject='42'",
	} {
		assertPostgresCode(t, app, "23514", `UPDATE oauth_flows SET `+change)
	}
	assertPostgresCode(t, app, "23503", `UPDATE oauth_flows SET session_id=(SELECT id FROM sessions)`)
	assertPostgresCode(t, app, "23503", `UPDATE oauth_flows SET session_id=(SELECT id FROM sessions),user_id=(SELECT id FROM users WHERE login_name='other')`)
	execPreset(t, app, `UPDATE oauth_flows SET claimed=true;
		UPDATE oauth_flows SET result_digest=sha256('login-result'),binding_id=gen_random_uuid()`)
	const start = `INSERT INTO oauth_flows(state_digest,browser_digest,client_id,redirect_uri,expires_at,user_id,session_id)
		SELECT sha256('bind'),sha256($1::bytea),'client','https://example.invalid/callback',now()+interval '3 minutes',user_id,id FROM sessions`
	assertPostgresCode(t, app, "23505", start, []byte("browser"))
	if _, err := app.Exec(t.Context(), start, []byte("second-browser")); err != nil {
		t.Fatal(err)
	}
	const finish = `UPDATE oauth_flows SET claimed=true,result_digest=sha256('bind-result'),`
	const bindFlow = ` WHERE user_id IS NOT NULL`
	for _, change := range []string{"subject='01'", "binding_id=gen_random_uuid()", "subject='123',binding_id=gen_random_uuid()"} {
		assertPostgresCode(t, app, "23514", finish+change+bindFlow)
	}
	execPreset(t, app, finish+`subject='123'`+bindFlow)
	assertPostgresCode(t, app, "23505", `UPDATE oauth_flows SET result_digest=sha256('login-result')`+bindFlow)
	execPreset(t, app, `DELETE FROM sessions`)
	requirePreset(t, app, "session deletion did not isolate binding flows", `SELECT count(*)=1 AND bool_and(binding_id IS NOT NULL
		AND subject IS NULL AND result_digest=sha256('login-result')) FROM oauth_flows`)
}
