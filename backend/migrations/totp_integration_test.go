//go:build integration

package migrations_test

import (
	"testing"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/testdb"
	"github.com/XAUFE-CA/XCA-Portal/backend/migrations"
)

const totpRollbackReason = "TOTP credentials or attendance records require migration 000023"

func TestTOTPCredentialAndProofLifecycle(t *testing.T) {
	dsn := testdb.New(t)
	owner := connect(t, dsn)
	app, role, pool := mediaRuntime(t, dsn, owner)
	if err := migrations.MigrateTo(dsn, 22); err != nil {
		t.Fatal(err)
	}
	if err := migrations.CheckTOTPSchema(t.Context(), pool); err == nil {
		t.Fatal("API accepted the pre-TOTP schema")
	}
	execPreset(t, app, `INSERT INTO users(email,login_name,display_name) VALUES ('totp@example.invalid','tester','Tester');
		INSERT INTO sessions(session_digest,user_id,expires_at,authentication_method)
		SELECT decode(repeat('01',32),'hex'),id,now()+interval '1 hour','email_otp' FROM users`)
	if err := migrations.MigrateTo(dsn, 23); err != nil {
		t.Fatal(err)
	}
	if err := migrations.CheckTOTPSchema(t.Context(), pool); err != nil {
		t.Fatal(err)
	}
	const enroll = `INSERT INTO totp_credentials(user_id,sealed_secret,setup_session_id)
		SELECT id,decode(repeat('02',48),'hex'),gen_random_uuid() FROM users`
	execPreset(t, app, enroll)
	assertPostgresCode(t, app, "23505", enroll)
	for _, assignment := range []string{
		"sealed_secret=decode(repeat('02',47),'hex')", "sealed_secret=decode(repeat('02',49),'hex')",
		"setup_session_id=NULL", "confirmed_at=now()", "last_step=1", "recovery_digests=ARRAY['a'::bytea]",
	} {
		assertPostgresCode(t, app, "23514", `UPDATE totp_credentials SET `+assignment)
	}
	assertBlockedRollback(t, dsn, owner, 23, totpRollbackReason)
	execPreset(t, app, `UPDATE totp_credentials SET setup_session_id=NULL, confirmed_at=now(), last_step=1,
		recovery_digests=array_fill(decode(repeat('03',32),'hex'),ARRAY[10]);
		INSERT INTO sessions(session_digest,user_id,expires_at,authentication_method)
		SELECT decode(repeat('04',32),'hex'),id,now()+interval '1 hour','totp' FROM users;
		INSERT INTO passkey_credentials(user_id,rp_id,credential_id,public_key,sign_count,backup_eligible,backup_state,uv_initialized)
		SELECT id,'localhost','a','b',0,false,false,true FROM users`)
	for _, assignment := range []string{
		"setup_session_id=gen_random_uuid()", "confirmed_at=NULL", "last_step=NULL",
		"recovery_digests=array_append(recovery_digests,'b'::bytea)",
	} {
		assertPostgresCode(t, app, "23514", `UPDATE totp_credentials SET `+assignment)
	}
	execPreset(t, app, `UPDATE totp_credentials SET recovery_digests='{}';
		INSERT INTO passkey_step_up(flow_id,user_id,session_id,purpose,rp_id,origin,session_data,expires_at,operation_target,totp_id)
		SELECT sha256(purpose::bytea),s.user_id,s.id,purpose,'localhost','http://localhost','{}',s.expires_at,repeat('a',64),t.id
		FROM sessions s JOIN totp_credentials t USING(user_id)
		CROSS JOIN (VALUES ('rbac_grant'),('rbac_full_admin'),('invitation_full_admin'),('activity_checkin')) p(purpose)
		WHERE authentication_method='email_otp'`)
	for _, assignment := range []string{
		"purpose='register', operation_target=NULL", "purpose='oidc_reauth'", "verified_by_otp=true",
		"credential_id=(SELECT id FROM passkey_credentials)",
	} {
		assertPostgresCode(t, app, "23514", `UPDATE passkey_step_up SET `+assignment+` WHERE purpose='rbac_grant'`)
	}
	assertPostgresCode(t, app, "23503", `UPDATE passkey_step_up SET totp_id=gen_random_uuid()`)
	if err := migrations.MigrateTo(dsn, 24); err != nil {
		t.Fatal(err)
	}
	if err := migrations.CheckTOTPSchema(t.Context(), pool); err != nil {
		t.Fatal(err)
	}
	if err := migrations.Down(dsn); err != nil {
		t.Fatal(err)
	}
	assertMigrationVersion(t, owner, 23)
	assertBlockedRollback(t, dsn, owner, 23, totpRollbackReason)
	requirePreset(t, app, "gallery round trip changed TOTP credentials or proofs", `SELECT count(DISTINCT p.purpose)=4
		AND bool_and(c.last_step=1 AND c.sealed_secret=decode(repeat('02',48),'hex') AND c.confirmed_at IS NOT NULL
			AND p.flow_id=sha256(p.purpose::bytea) AND p.operation_target=repeat('a',64) AND NOT p.verified_by_otp)
		FROM passkey_step_up p JOIN totp_credentials c ON c.id=p.totp_id AND c.user_id=p.user_id`)
	execPreset(t, owner, `REVOKE DELETE ON totp_credentials FROM `+role)
	if err := migrations.CheckTOTPSchema(t.Context(), pool); err == nil {
		t.Fatal("API accepted a role unable to disable TOTP")
	}
	execPreset(t, owner, `GRANT DELETE ON totp_credentials TO `+role)
	execPreset(t, app, `DELETE FROM totp_credentials`)
	requirePreset(t, app, "disabled TOTP proofs survived", `SELECT NOT EXISTS (SELECT FROM passkey_step_up)`)
	if err := migrations.Down(dsn); err != nil {
		t.Fatal(err)
	}
	assertMigrationVersion(t, owner, 22)
	requirePreset(t, app, "downgrade changed or elevated a session", `SELECT count(*)=2
		AND count(*) FILTER (WHERE authentication_method='email_otp' AND session_digest=decode(repeat('01',32),'hex'))=1
		AND count(*) FILTER (WHERE authentication_method IS NULL AND otp_verified_at IS NULL)=1 FROM sessions`)
	assertPostgresCode(t, app, "23514", `UPDATE sessions SET authentication_method='totp'`)
	if err := migrations.Up(dsn); err != nil {
		t.Fatal(err)
	}
}

func TestTOTPAttendancePreventsRollback(t *testing.T) {
	dsn := testdb.New(t)
	if err := migrations.MigrateTo(dsn, 23); err != nil {
		t.Fatal(err)
	}
	owner := connect(t, dsn)
	execPreset(t, owner, `INSERT INTO users(email,login_name,display_name) VALUES ('test@example.invalid','tester','Tester');
		INSERT INTO activities(slug,title,categories,starts_at,ends_at,created_by,updated_by)
		SELECT 'checkin','Check-in',ARRAY['other'],now(),now()+interval '1 hour',id,id FROM users;
		INSERT INTO activity_checkpoints(activity_id,kind,title) SELECT id,'check_in','Entry' FROM activities;
		INSERT INTO activity_checkin_sessions(activity_id,checkpoint_id,status,epoch_salt,rotation_seconds,grace_seconds,opened_by)
		SELECT c.activity_id,c.id,'open',decode(repeat('01',32),'hex'),15,0,u.id FROM activity_checkpoints c CROSS JOIN users u;
		INSERT INTO activity_checkin_challenges(session_id,activity_id,checkpoint_id,resume_generation,sequence_no,
			qr_token_digest,code_hmac,expires_at,grace_until)
		SELECT id,activity_id,checkpoint_id,1,1,epoch_salt,epoch_salt,now()+interval '15 seconds',now()+interval '15 seconds'
		FROM activity_checkin_sessions`)
	for _, method := range []string{"qr_totp", "code_totp"} {
		if _, err := owner.Exec(t.Context(), `INSERT INTO activity_attendance(activity_id,checkpoint_id,user_id,verification_method,
			challenge_id,session_id,recorded_by,status,revoked_at,revoked_by,revoke_reason)
			SELECT activity_id,checkpoint_id,u.id,$1,c.id,session_id,u.id,'revoked',now()+interval '1 hour',u.id,'duplicate'
			FROM activity_checkin_challenges c CROSS JOIN users u`, method); err != nil {
			t.Fatal(err)
		}
	}
	assertBlockedRollback(t, dsn, owner, 23, totpRollbackReason)
	requirePreset(t, owner, "lost revoked attendance history", `SELECT count(DISTINCT verification_method)=2 FROM activity_attendance`)
}
