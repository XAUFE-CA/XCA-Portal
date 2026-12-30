//go:build integration

package migrations_test

import (
	"strings"
	"testing"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/testdb"
	"github.com/XAUFE-CA/XCA-Portal/backend/migrations"
)

func TestQQOAuthIdentityAndSessionIsolation(t *testing.T) {
	dsn := testdb.New(t)
	owner := connect(t, dsn)
	app, role, pool := mediaRuntime(t, dsn, owner)
	if err := migrations.Up(dsn); err != nil {
		t.Fatal(err)
	}
	execPreset(t, app, `INSERT INTO users(email,login_name,display_name) VALUES ('first@example.invalid','first','First'),
		('second@example.invalid','second','Second');
		INSERT INTO oauth_bindings(user_id,subject) SELECT id,'123' FROM users WHERE login_name='first';
		INSERT INTO oauth_bindings(user_id,provider,namespace,subject)
		SELECT id,'qq','1234567890',repeat('aB09',8) FROM users WHERE login_name='first'`)
	const other = `INSERT INTO oauth_bindings(user_id,provider,namespace,subject) SELECT id,'qq',`
	const second = ` FROM users WHERE login_name='second'`
	assertPostgresCode(t, app, "23505", other+`'1234567890',repeat('aB09',8)`+second)
	assertPostgresCode(t, app, "23505", other+`'987',repeat('0',32) FROM users WHERE login_name='first'`)
	execPreset(t, app, other+`'987',repeat('aB09',8)`+second+`;
		UPDATE oauth_bindings SET namespace='1234567890',subject=repeat('Ab09',8) WHERE namespace='987';
		DELETE FROM oauth_bindings WHERE subject=repeat('Ab09',8)`)
	requirePreset(t, app, "QQ subject changed case or replaced the GitHub identity", `SELECT count(*)=2 AND
		bool_or(provider='github' AND namespace='github.com' AND subject='123') AND
		bool_or(provider='qq' AND namespace='1234567890' AND subject=repeat('aB09',8)) FROM oauth_bindings`)

	const login = `INSERT INTO sessions(session_digest,user_id,expires_at,authentication_method,oauth_binding_id,otp_verified_at)
		SELECT sha256('qq'),`
	const source = ` FROM oauth_bindings WHERE provider='qq'`
	assertPostgresCode(t, app, "23503", login+`user_id,now()+interval '1 hour','oauth_github',id,NULL`+source)
	assertPostgresCode(t, app, "23503", login+`(SELECT id FROM users WHERE login_name='second'),now()+interval '1 hour','oauth_qq',id,NULL`+source)
	assertPostgresCode(t, app, "23503", login+`user_id,now()+interval '1 hour','oauth_qq',id,NULL FROM oauth_bindings WHERE provider='github'`)
	for _, invalid := range []string{"id,now()", "NULL,NULL"} {
		assertPostgresCode(t, app, "23514", login+`user_id,now()+interval '1 hour','oauth_qq',`+invalid+source)
	}
	execPreset(t, app, login+`user_id,now()+interval '1 hour','oauth_qq',id,NULL`+source)
	assertPostgresCode(t, app, "23514", `DELETE FROM oauth_bindings WHERE provider='qq'`)
	assertPostgresCode(t, app, "23503", `UPDATE sessions SET authentication_method='oauth_github'`)
	assertPostgresCode(t, app, "42501", `UPDATE sessions SET oauth_binding_id=(SELECT id FROM oauth_bindings WHERE provider='github')`)
	execPreset(t, owner, `GRANT UPDATE(provider) ON oauth_flows TO PUBLIC`)
	if err := migrations.CheckOAuthSchema(t.Context(), pool); err == nil {
		t.Fatal("API accepted public flow provider updates")
	}
	execPreset(t, owner, `REVOKE UPDATE(provider) ON oauth_flows FROM PUBLIC; REVOKE UPDATE ON oauth_flows FROM `+role)
	if err := migrations.CheckOAuthSchema(t.Context(), pool); err == nil {
		t.Fatal("API accepted missing flow update permission")
	}
	execPreset(t, owner, `GRANT UPDATE ON oauth_flows TO `+role)
	if err := migrations.CheckOAuthSchema(t.Context(), pool); err != nil {
		t.Fatal(err)
	}

	execPreset(t, app, `UPDATE sessions SET revoked_at=now(); DELETE FROM oauth_bindings`)
	assertBlockedRollback(t, dsn, owner, 25, oauthRollbackReason)
	requirePreset(t, app, "revocation lost the QQ account or method", `SELECT s.oauth_binding_id IS NULL
		AND s.authentication_method='oauth_qq' AND s.revoked_at IS NOT NULL AND u.login_name='first'
		FROM sessions s JOIN users u ON u.id=s.user_id`)
	execPreset(t, app, `DELETE FROM sessions`)
	if err := migrations.Down(dsn); err != nil {
		t.Fatal(err)
	}
	assertMigrationVersion(t, owner, 24)
	assertPostgresCode(t, app, "23514", `INSERT INTO sessions(session_digest,user_id,expires_at,authentication_method)
		SELECT sha256('qq'),id,now()+interval '1 hour','oauth_qq' FROM users WHERE login_name='first'`)
}

func TestQQOAuthFlowAndIdentifierConstraints(t *testing.T) {
	dsn := testdb.New(t)
	owner := connect(t, dsn)
	app, _, _ := mediaRuntime(t, dsn, owner)
	if err := migrations.Up(dsn); err != nil {
		t.Fatal(err)
	}
	execPreset(t, app, `INSERT INTO users(email,login_name,display_name) VALUES ('actor@example.invalid','actor','Actor');
		INSERT INTO sessions(session_digest,user_id,expires_at,authentication_method)
		SELECT sha256('actor'),id,now()+interval '1 hour','totp' FROM users;
		INSERT INTO oauth_flows(provider,state_digest,browser_digest,client_id,redirect_uri,expires_at)
		VALUES ('qq',sha256('start'),sha256('browser'),'123','https://example.invalid/callback',now()+interval '3 minutes')`)
	target := strings.Repeat("b", 64)
	assertPostgresCode(t, app, "23514", insertStepUp, "01", "qq_manage", nil)
	assertPostgresCode(t, app, "23514", insertStepUp, "01", "qq_manage", target[:63])
	for _, proof := range []struct{ id, purpose string }{{"01", "qq_manage"}, {"02", "github_manage"}, {"03", "rbac_grant"}} {
		if _, err := app.Exec(t.Context(), insertStepUp, proof.id, proof.purpose, target); err != nil {
			t.Fatal(err)
		}
	}
	assertBlockedRollback(t, dsn, owner, 25, oauthRollbackReason)
	requirePreset(t, app, "blocked rollback altered a QQ proof", `SELECT operation_target=repeat('b',64)
		FROM passkey_step_up WHERE purpose='qq_manage' AND verified_by_otp`)
	assertPostgresCode(t, app, "23514", `UPDATE oauth_flows SET provider='other'`)
	assertPostgresCode(t, app, "23502", `UPDATE oauth_flows SET provider=NULL`)
	execPreset(t, app, `UPDATE oauth_flows SET claimed=true,result_digest=sha256('login'),binding_id=gen_random_uuid();
		INSERT INTO oauth_flows(provider,state_digest,browser_digest,client_id,redirect_uri,expires_at,user_id,session_id,
			claimed,result_digest,subject) SELECT 'qq',sha256('bind'),sha256('browser2'),'123','https://example.invalid/callback',
			now()+interval '3 minutes',user_id,id,true,sha256('bind-result'),repeat('aB09',8) FROM sessions;
		INSERT INTO oauth_bindings(provider,user_id,namespace,subject) SELECT provider,user_id,client_id,subject
		FROM oauth_flows WHERE user_id IS NOT NULL`)
	for _, value := range []string{"", "github.com", "0", "01", "-1", "1.1", "１２３", strings.Repeat("1", 21)} {
		assertPostgresCode(t, app, "23514", `UPDATE oauth_bindings SET namespace=$1`, value)
		assertPostgresCode(t, app, "23514", `UPDATE oauth_flows SET client_id=$1`, value)
	}
	for _, value := range []string{"123", strings.Repeat("a", 31), strings.Repeat("A", 33), strings.Repeat("g", 32), strings.Repeat("９", 32)} {
		assertPostgresCode(t, app, "23514", `UPDATE oauth_bindings SET subject=$1`, value)
		assertPostgresCode(t, app, "23514", `UPDATE oauth_flows SET subject=$1 WHERE user_id IS NOT NULL`, value)
	}
	assertPostgresCode(t, app, "23514", `UPDATE oauth_bindings SET provider='github',namespace='github.com'`)
	assertPostgresCode(t, app, "23514", `UPDATE oauth_flows SET provider='github' WHERE user_id IS NOT NULL`)
	requirePreset(t, app, "login and binding results crossed", `SELECT count(*)=2 AND bool_and(provider='qq') AND
		bool_or(binding_id IS NOT NULL AND subject IS NULL) AND bool_or(binding_id IS NULL AND subject=repeat('aB09',8)) FROM oauth_flows`)
	execPreset(t, app, `DELETE FROM oauth_flows; DELETE FROM oauth_bindings`)
	if err := migrations.Down(dsn); err != nil {
		t.Fatal(err)
	}
	assertMigrationVersion(t, owner, 24)
	requirePreset(t, app, "rollback did not remove only OAuth proofs", `SELECT count(*)=1 AND bool_and(purpose='rbac_grant')
		FROM passkey_step_up`)
	assertPostgresCode(t, app, "23514", insertStepUp, "01", "qq_manage", target)
}
