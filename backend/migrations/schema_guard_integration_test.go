//go:build integration

package migrations_test

import (
	"os"
	"strings"
	"testing"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/testdb"
	"github.com/XAUFE-CA/XCA-Portal/backend/migrations"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestLegacyGalleryVersionsUpgradeWithoutLosingData(t *testing.T) {
	t.Run("version 3", func(t *testing.T) { testLegacyGalleryUpgrade(t, 2, 3) })
	t.Run("version 6", func(t *testing.T) { testLegacyGalleryUpgrade(t, 4, 6) })
	t.Run("version 11", func(t *testing.T) { testLegacyGalleryUpgrade(t, 10, 11) })
	t.Run("version 14", func(t *testing.T) { testLegacyGalleryUpgrade(t, 13, 14) })
}

func testLegacyGalleryUpgrade(t *testing.T, sharedVersion uint, legacyVersion int) {
	t.Helper()
	dsn := testdb.New(t)
	if err := migrations.MigrateTo(dsn, sharedVersion); err != nil {
		t.Fatal(err)
	}
	conn := connect(t, dsn)
	assertMigrationVersion(t, conn, int(sharedVersion))
	gallerySQL, err := os.ReadFile("000018_gallery.up.sql")
	if err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	if _, err := conn.Exec(ctx, string(gallerySQL)); err != nil {
		t.Fatal(err)
	}
	execPreset(t, conn, legacyGalleryRows)
	before := gallerySnapshot(t, conn)
	if _, err := conn.Exec(ctx, "UPDATE schema_migrations SET version = $1", legacyVersion); err != nil {
		t.Fatal(err)
	}
	if err := migrations.Down(dsn); err == nil || !strings.Contains(err.Error(), "legacy gallery migration") {
		t.Fatalf("expected rollback to reject legacy version %d: %v", legacyVersion, err)
	}
	assertMigrationVersion(t, conn, legacyVersion)
	if legacyVersion == 11 {
		// Resume after official v11 with the old gallery still present.
		// 正式 v11 迁移完成后，旧版创意大厅表仍在，后续升级应能继续。
		if err := migrations.MigrateTo(dsn, 11); err != nil {
			t.Fatal(err)
		}
		requirePreset(t, conn, "missing official invitation preset", `SELECT EXISTS (SELECT FROM information_schema.columns
			WHERE table_schema=current_schema() AND table_name='invitations' AND column_name='account_type')`)
	}
	for range 2 {
		if err := migrations.Up(dsn); err != nil {
			t.Fatal(err)
		}
		assertMigrationVersion(t, conn, latestMigration)
		assertAuthTables(t, conn, 6, 4)
		requirePreset(t, conn, "legacy gallery flags survived or conferred portal access", `SELECT
			to_regclass('gallery.access') IS NULL AND NOT EXISTS (SELECT FROM memberships)
			AND NOT EXISTS (SELECT FROM role_assignments)`)
		if gallerySnapshot(t, conn) != before {
			t.Fatal("upgrade changed gallery projects or reviews")
		}
	}
}

const legacyGalleryRows = `INSERT INTO users (email, login_name, display_name) VALUES
	('legacy-gallery@example.test', 'legacy-gallery', 'Legacy Gallery'),
	('reviewer@example.test', 'reviewer', 'Reviewer');
	INSERT INTO gallery.access (user_id, is_member, can_review)
		SELECT id, login_name='legacy-gallery', login_name='reviewer' FROM users WHERE login_name IN ('legacy-gallery','reviewer');
	INSERT INTO gallery.projects (author_id, request_id, content, status)
		SELECT id, gen_random_uuid(), jsonb_build_object('title', 'Original', 'state', state), state
		FROM users CROSS JOIN (VALUES ('pending'),('rejected')) AS states(state) WHERE login_name='legacy-gallery';
	INSERT INTO gallery.reviews (project_id, reviewer_id, decision, reason)
		SELECT p.id, u.id, 'rejected', 'Missing link' FROM gallery.projects p CROSS JOIN users u
		WHERE p.status='rejected' AND u.login_name='reviewer';`

func gallerySnapshot(t *testing.T, conn *pgx.Conn) string {
	t.Helper()
	var rows string
	err := conn.QueryRow(t.Context(), `SELECT jsonb_build_array(
		(SELECT jsonb_agg(jsonb_build_array(id,author_id,request_id,content,status,submitted_at) ORDER BY id) FROM gallery.projects),
		(SELECT jsonb_agg(to_jsonb(r)-'event_id' ORDER BY project_id, decision) FROM gallery.reviews r))::text`).Scan(&rows)
	if err != nil {
		t.Fatal(err)
	}
	return rows
}

func TestGalleryRBACUpgradeAndRollback(t *testing.T) {
	dsn := testdb.New(t)
	owner := connect(t, dsn)
	runtime, role := isolatedLogin(t, owner, "_app")
	database := pgx.Identifier{owner.Config().Database}.Sanitize()
	execPreset(t, owner, `ALTER DATABASE `+database+` SET gallery.app_role TO `+role)
	if err := migrations.MigrateTo(dsn, 18); err != nil {
		t.Fatal(err)
	}
	execPreset(t, owner, presetApprover+legacyGalleryRows+`INSERT INTO memberships(user_id,status,joined_at)
		SELECT id,'active',now() FROM users WHERE login_name='reviewer'`)
	requirePreset(t, runtime, "missing legacy access", `SELECT count(*)=2 FROM gallery.access`)
	content, accounts := gallerySnapshot(t, owner), legacySnapshot(t, owner)
	checkPreserved := func() {
		t.Helper()
		if gallerySnapshot(t, owner) != content || legacySnapshot(t, owner) != accounts {
			t.Fatal("migration changed gallery history, portal membership or role assignments")
		}
	}
	pool, err := pgxpool.New(t.Context(), dsn)
	if err != nil {
		t.Fatal("cannot create isolated schema check pool")
	}
	defer pool.Close()
	upgrade := func() {
		t.Helper()
		if err := migrations.MigrateTo(dsn, 20); err != nil {
			t.Fatal(err)
		}
		assertMigrationVersion(t, owner, 20)
		checkPreserved()
		requirePreset(t, owner, "v20 did not move review authority to membership_admin", `SELECT
			to_regclass('gallery.access') IS NULL AND array_agg(u.login_name) = ARRAY['approver']::text[]
			FROM users u JOIN role_assignments a ON a.user_id=u.id JOIN role_permissions p USING(role_id)
			WHERE p.permission_id='gallery.review' AND a.revoked_at IS NULL`)
		if err := migrations.CheckRoleSchema(t.Context(), pool); err == nil {
			t.Fatal("API accepted the review-only gallery catalog")
		}
	}
	upgrade()
	execPreset(t, owner, `ALTER DEFAULT PRIVILEGES IN SCHEMA gallery GRANT INSERT, UPDATE, DELETE ON TABLES TO `+role)
	if err := migrations.Down(dsn); err != nil {
		t.Fatal(err)
	}
	assertMigrationVersion(t, owner, 19)
	checkPreserved()
	requirePreset(t, runtime, "rollback did not restore empty read-only access", `SELECT NOT EXISTS (SELECT FROM gallery.access)
		AND NOT has_table_privilege('gallery.access','INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')`)
	assertPostgresCode(t, owner, "23514", `INSERT INTO permissions VALUES ('gallery.review')`)
	if err := migrations.CheckRoleSchema(t.Context(), pool); err == nil {
		t.Fatal("API accepted the pre-RBAC gallery catalog")
	}
	upgrade()
}

func TestSquashedAccountMigrationRejectsIncompatibleRecordedSchemas(t *testing.T) {
	cases := []struct {
		name, setup, want string
		start             uint
		version           int
		hasVersionColumn  bool
	}{
		{"old 000004", "ALTER TABLE account_profiles DROP COLUMN version", "lacks the expected account_profiles.version column", 4, 4, false},
		{"profile-only 000005", "UPDATE schema_migrations SET version = 5", "without the expected D3 RBAC schema", 4, 5, true},
		{"incomplete 000005", "CREATE TABLE roles(id text); UPDATE schema_migrations SET version = 5", "without the expected D3 RBAC schema", 4, 5, true},
		{"mixed 000005", "ALTER TABLE memberships ADD COLUMN version bigint", "without the expected D3 RBAC schema", 5, 5, true},
		{"missing assignment uniqueness", "DROP INDEX role_assignments_current", "without the expected D3 RBAC schema", 5, 5, true},
		{"old RBAC 000006", "UPDATE schema_migrations SET version = 6", "without the expected D4 admin audit schema", 5, 6, true},
		{"incomplete audit table", "ALTER TABLE audit_events RENAME COLUMN occurred_at TO event_time", "without the expected D4 admin audit schema", 6, 6, true},
		{"missing audit grant", "DELETE FROM role_permissions WHERE permission_id = 'audit.rbac.read'", "without the expected D4 admin audit schema", 6, 6, true},
		{"missing version constraint", "ALTER TABLE memberships DROP CONSTRAINT memberships_version_check", "without the expected D4 admin audit schema", 6, 6, true},
		{"disabled append-only trigger", "ALTER TABLE audit_events DISABLE TRIGGER audit_events_immutable", "without the expected D4 admin audit schema", 6, 6, true},
		{"unprotected audit table", "ALTER TABLE audit_events DISABLE ROW LEVEL SECURITY", "without the expected D4 admin audit schema", 6, 6, true},
		{"malformed audit target", "ALTER TABLE audit_events DROP CONSTRAINT audit_events_target_check, ADD CONSTRAINT audit_events_target_check CHECK (true)", "without the expected D4 admin audit schema", 6, 6, true},
		{"invalid intent", "ALTER TABLE passkey_step_up DROP CONSTRAINT passkey_step_up_intent, ADD CONSTRAINT passkey_step_up_intent CHECK (true)", "without the expected D4 admin audit schema", 6, 6, true},
		{"partial invitation upgrade", "ALTER TABLE invitations ADD COLUMN request_id uuid", "without the expected D4 admin audit schema", 6, 6, true},
		{"mislabelled 000007", "UPDATE schema_migrations SET version = 7", "without the expected D4 invitation audit schema", 6, 7, true},
		{"missing invitation grant", "DELETE FROM role_permissions WHERE permission_id = 'invitation.create'", "without the expected D4 invitation audit schema", 7, 7, true},
		{"missing request uniqueness", "ALTER TABLE invitations DROP CONSTRAINT invitations_request_id_key", "without the expected D4 invitation audit schema", 7, 7, true},
		{"invalid invitation reference", "ALTER TABLE audit_events DROP CONSTRAINT audit_events_invitation_id_fkey", "without the expected D4 invitation audit schema", 7, 7, true},
		{"missing privacy check", "ALTER TABLE audit_events DROP CONSTRAINT audit_events_safe_text", "without the expected D4 invitation audit schema", 7, 7, true},
		{"disabled invitation trigger", "ALTER TABLE invitations DISABLE TRIGGER audit_invitation_transition", "without the expected D4 invitation audit schema", 7, 7, true},
		{"unprotected function", "ALTER FUNCTION audit_invitation_change() RESET search_path", "without the expected D4 invitation audit schema", 7, 7, true},
		{"audit write policy", "CREATE POLICY insert_event ON audit_events FOR INSERT WITH CHECK (true)", "without the expected D4 invitation audit schema", 7, 7, true},
		{"partial provider upgrade", "CREATE TABLE oidc_clients(id text)", "without the expected D4 invitation audit schema", 7, 7, true},
		{"mislabelled 000008", "UPDATE schema_migrations SET version = 8", "without the expected D5 OIDC schema", 7, 8, true},
		{"downgraded number only", "UPDATE schema_migrations SET version = 7", "without the expected D4 invitation audit schema", 8, 7, true},
		{"missing browser binding", "ALTER TABLE oidc_logouts DROP COLUMN browser_digest", "without the expected D5 OIDC schema", 8, 8, true},
		{"missing active signer uniqueness", "DROP INDEX oidc_keys_active", "without the expected D5 OIDC schema", 8, 8, true},
		{"missing provider session binding", "ALTER TABLE oidc_sessions DROP CONSTRAINT oidc_sessions_session_id_user_id_fkey", "without the expected D5 OIDC schema", 8, 8, true},
		{"disabled session revocation", "ALTER TABLE sessions DISABLE TRIGGER oidc_revoke_session", "without the expected D5 OIDC schema", 8, 8, true},
		{"missing provider privacy check", "ALTER TABLE oidc_audit DROP CONSTRAINT oidc_audit_safe_text", "without the expected D5 OIDC schema", 8, 8, true},
		{"readable provider audit", "GRANT SELECT ON oidc_audit TO PUBLIC", "without the expected D5 OIDC schema", 8, 8, true},
		{"unprotected provider recorder", "GRANT EXECUTE ON FUNCTION oidc_audit_change() TO PUBLIC", "without the expected D5 OIDC schema", 8, 8, true},
		{"provider revocation path", "ALTER FUNCTION oidc_revoke() RESET search_path", "without the expected D5 OIDC schema", 8, 8, true},
		{"unprotected provider lifecycle", "ALTER TABLE oidc_provider DISABLE TRIGGER oidc_provider_transition", "without the expected D5 OIDC schema", 8, 8, true},
		{"missing OTP isolation", "ALTER TABLE email_challenges DROP COLUMN reauth_request", "without the expected D5 OIDC schema", 8, 8, true},
		{"missing authentication time", "ALTER TABLE oidc_codes DROP COLUMN reauthenticated_at", "without the expected D5 OIDC schema", 8, 8, true},
		{"obsolete D5 layout", "DROP TABLE oidc_provider", "without the expected D5 OIDC schema", 8, 8, true},
		{"missing legacy nonce check", "ALTER TABLE oidc_codes DROP CONSTRAINT oidc_codes_nonce_check", "without the expected D5 OIDC schema", 8, 8, true},
		{"mislabelled 000009", "UPDATE schema_migrations SET version = 9", "without the expected D5 OIDC schema", 8, 9, true},
		{"mislabelled correlation rollback", "UPDATE schema_migrations SET version = 8", "without the expected D5 OIDC schema", 9, 8, true},
		{"missing logout state check", "ALTER TABLE oidc_logouts DROP CONSTRAINT oidc_logouts_state_check", "without the expected D5 OIDC schema", 9, 9, true},
		{"legacy request state check", "ALTER TABLE oidc_requests DROP CONSTRAINT oidc_requests_state_check, ADD CONSTRAINT oidc_requests_state_check CHECK (state <> '')", "without the expected D5 OIDC schema", 9, 9, true},
		{"unbounded request nonce", "ALTER TABLE oidc_requests DROP CONSTRAINT oidc_requests_nonce_check, ADD CONSTRAINT oidc_requests_nonce_check CHECK (nonce IS NOT NULL)", "without the expected D5 OIDC schema", 9, 9, true},
		{"unchecked code controls", "ALTER TABLE oidc_codes DROP CONSTRAINT oidc_codes_nonce_check, ADD CONSTRAINT oidc_codes_nonce_check CHECK (octet_length(nonce) <= 512)", "without the expected D5 OIDC schema", 9, 9, true},
		{"mislabelled 000010", "UPDATE schema_migrations SET version = 10", "without the expected D6 activity schema", 9, 10, true},
		{"downgraded activity number only", "UPDATE schema_migrations SET version = 9", "without the expected D5 OIDC schema", 10, 9, true},
		{"missing activity audit rls", "ALTER TABLE activity_audit_events DISABLE ROW LEVEL SECURITY", "without the expected D6 activity schema", 10, 10, true},
		{"disabled activity lifecycle trigger", "ALTER TABLE activities DISABLE TRIGGER activities_enforce_lifecycle", "without the expected D6 activity schema", 10, 10, true},
		{"missing projection token expires_at", "ALTER TABLE activity_projection_tokens DROP COLUMN expires_at", "without the expected D6 activity schema", 10, 10, true},
		{"partial invitation preset", "ALTER TABLE invitations ADD COLUMN account_type text", "without the expected D6 activity schema", 10, 10, true},
		{"mislabelled 000011", "UPDATE schema_migrations SET version = 11", "without the expected D4.1 invitation preset schema", 10, 11, true},
		{"downgraded preset number only", "UPDATE schema_migrations SET version = 10", "without the expected D6 activity schema", 11, 10, true},
		{"unsafe invitation default", "ALTER TABLE invitations ALTER COLUMN account_type SET DEFAULT 'member'", "without the expected D4.1 invitation preset schema", 11, 11, true},
		{"nullable department list", "ALTER TABLE invitations ALTER COLUMN department_slugs DROP NOT NULL", "without the expected D4.1 invitation preset schema", 11, 11, true},
		{"missing approval reference", "ALTER TABLE invitations DROP CONSTRAINT invitations_approval_assignment_id_fkey", "without the expected D4.1 invitation preset schema", 11, 11, true},
		{"unvalidated preset", "ALTER TABLE invitations DROP CONSTRAINT invitations_preset_check, ADD CONSTRAINT invitations_preset_check CHECK (true)", "without the expected D4.1 invitation preset schema", 11, 11, true},
		{"disabled preset trigger", "ALTER TABLE invitations DISABLE TRIGGER invitation_guard_preset", "without the expected D4.1 invitation preset schema", 11, 11, true},
		{"unprotected activation check", "ALTER FUNCTION invitation_require_membership() RESET search_path", "without the expected D4.1 invitation preset schema", 11, 11, true},
		{"missing activation check", "DROP TRIGGER invitation_require_membership ON invitations", "without the expected D4.1 invitation preset schema", 11, 11, true},
		{"writable invitation identity", "GRANT UPDATE(email) ON invitations TO PUBLIC", "without the expected D4.1 invitation preset schema", 11, 11, true},
		{"mislabelled 000012", "UPDATE schema_migrations SET version = 12", "without the expected D4.2 role approval schema", 11, 12, true},
		{"partially added roles", "ALTER TABLE invitations ADD COLUMN roles text[]", "without the expected D4.1 invitation preset schema", 11, 11, true},
		{"downgraded role number only", "UPDATE schema_migrations SET version = 11", "without the expected D4.1 invitation preset schema", 12, 11, true},
		{"unsafe role default", "ALTER TABLE invitations ALTER COLUMN roles SET DEFAULT '{activity_admin}'", "without the expected D4.2 role approval schema", 12, 12, true},
		{"missing access approval", "ALTER TABLE invitations DROP CONSTRAINT invitations_approval_access_id_fkey", "without the expected D4.2 role approval schema", 12, 12, true},
		{"disabled role activation", "ALTER TABLE invitations DISABLE TRIGGER invitation_require_roles", "without the expected D4.2 role approval schema", 12, 12, true},
		{"missing last administrator guard", "DROP TRIGGER rbac_guard_last_full ON memberships", "without the expected D4.2 role approval schema", 12, 12, true},
		{"unprotected loss of access", "ALTER FUNCTION rbac_end_access() RESET search_path", "without the expected D4.2 role approval schema", 12, 12, true},
		{"writable grant", "GRANT UPDATE(granted_by) ON role_assignments TO PUBLIC", "without the expected D4.2 role approval schema", 12, 12, true},
		{"mislabelled 000013", "UPDATE schema_migrations SET version = 13", "without the expected activity rotation and account profile schema", 12, 13, true},
		{"downgraded version only", "UPDATE schema_migrations SET version = 12", "without the expected D4.2 role approval schema", 13, 12, true},
		{"partial profile upgrade", "ALTER TABLE account_profiles ADD COLUMN college text", "without the expected D4.2 role approval schema", 12, 12, true},
		{"partial profile code upgrade", "ALTER TABLE email_challenges ADD COLUMN profile_request bytea", "without the expected D4.2 role approval schema", 12, 12, true},
		{"rotation-only 000013", "ALTER TABLE account_profiles DROP COLUMN college, DROP COLUMN major, DROP COLUMN class_name; ALTER TABLE email_challenges DROP COLUMN profile_request", "without the expected activity rotation and account profile schema", 13, 13, true},
		{"missing checkpoint rotation limit", "ALTER TABLE activity_checkpoints DROP CONSTRAINT activity_checkpoints_rotation_seconds_check", "without the expected activity rotation and account profile schema", 13, 13, true},
		{"wrong checkpoint rotation default", "ALTER TABLE activity_checkpoints ALTER COLUMN rotation_seconds SET DEFAULT 15", "without the expected activity rotation and account profile schema", 13, 13, true},
		{"stale session rotation limit", "ALTER TABLE activity_checkin_sessions ADD CHECK (rotation_seconds BETWEEN 15 AND 120)", "without the expected activity rotation and account profile schema", 13, 13, true},
		{"nonunique login email", "ALTER TABLE users DROP CONSTRAINT users_email_key", "without the expected activity rotation and account profile schema", 13, 13, true},
		{"nullable profile major", "ALTER TABLE account_profiles ALTER COLUMN major DROP NOT NULL", "without the expected activity rotation and account profile schema", 13, 13, true},
		{"unsafe class default", "ALTER TABLE account_profiles ALTER COLUMN class_name SET DEFAULT 'unknown'", "without the expected activity rotation and account profile schema", 13, 13, true},
		{"missing profile education check", "ALTER TABLE account_profiles DROP CONSTRAINT account_profiles_education_check", "without the expected activity rotation and account profile schema", 13, 13, true},
		{"mixed profile code purpose", "ALTER TABLE email_challenges DROP CONSTRAINT email_challenges_profile_purpose, ADD CONSTRAINT email_challenges_profile_purpose CHECK (profile_request IS NULL OR octet_length(profile_request) = 32)", "without the expected activity rotation and account profile schema", 13, 13, true},
		{"mislabelled 000014", "UPDATE schema_migrations SET version = 14", "without the expected activity category schema", 13, 14, true},
		{"missing category validation", "ALTER TABLE activities DISABLE TRIGGER activities_validate_categories", "without the expected activity category schema", 14, 14, true},
		{"missing checkpoint deletion audit", "ALTER TABLE activity_checkpoints DISABLE TRIGGER audit_activity_checkpoint_delete", "without the expected checkpoint deletion schema", 15, 15, true},
		{"mislabelled 000016", "UPDATE schema_migrations SET version = 16", "without the expected profile setup schema", 15, 16, true},
		{"partial profile setup", "ALTER TABLE users ADD COLUMN profile_setup_pending boolean NOT NULL DEFAULT false", "without the expected checkpoint deletion schema", 15, 15, true},
		{"downgraded profile setup version only", "UPDATE schema_migrations SET version = 15", "without the expected checkpoint deletion schema", 16, 15, true},
		{"unsafe profile setup default", "ALTER TABLE users ALTER COLUMN profile_setup_pending SET DEFAULT true", "without the expected profile setup schema", 16, 16, true},
		{"nullable real name", "ALTER TABLE account_profiles ALTER COLUMN real_name DROP NOT NULL", "without the expected profile setup schema", 16, 16, true},
		{"weak real name check", "ALTER TABLE account_profiles DROP CONSTRAINT account_profiles_real_name_check, ADD CONSTRAINT account_profiles_real_name_check CHECK (char_length(real_name) <= 64)", "without the expected profile setup schema", 16, 16, true},
		{"nonunique login name", "ALTER TABLE users DROP CONSTRAINT users_login_name_key", "without the expected profile setup schema", 16, 16, true},
		{"mislabelled 000017", "UPDATE schema_migrations SET version = 17", "without the expected checkpoint history schema", 16, 17, true},
		{"downgraded checkpoint history version only", "UPDATE schema_migrations SET version = 16", "without the expected profile setup schema", 17, 16, true},
		{"missing checkpoint history audit", "ALTER TABLE activity_checkpoints DISABLE TRIGGER audit_activity_checkpoint_retire", "without the expected checkpoint history schema", 17, 17, true},
		{"missing current attendance", "DROP VIEW activity_current_attendance", "without the expected checkpoint history schema", 17, 17, true},
		{"mislabelled 000018", "UPDATE schema_migrations SET version = 18", "without the expected gallery tables", 17, 18, true},
		{"incomplete gallery", "ALTER TABLE gallery.reviews DROP COLUMN reason", "without the expected gallery tables", 18, 18, true},
		{"partial legacy gallery", "CREATE SCHEMA gallery; CREATE TABLE gallery.access(user_id uuid); UPDATE schema_migrations SET version=11", "without the expected gallery tables", 10, 11, true},
		{"missing v18 access", "DROP TABLE gallery.access", "without the expected gallery tables", 18, 18, true},
		{"mislabelled 000019", "UPDATE schema_migrations SET version = 19", "without the expected username case schema", 18, 19, true},
		{"case-sensitive user index", "DROP INDEX users_login_name_key; CREATE UNIQUE INDEX users_login_name_key ON users(login_name)", "without the expected username case schema", 19, 19, true},
		{"missing invitation uniqueness", "DROP INDEX invitations_active_login_name", "without the expected username case schema", 19, 19, true},
		{"missing login check", "ALTER TABLE users DROP CONSTRAINT users_login_name_check", "without the expected username case schema", 19, 19, true},
		{"mislabelled 000020", "UPDATE schema_migrations SET version = 20", "without the expected gallery tables", 19, 20, true},
		{"incomplete gallery project", "ALTER TABLE gallery.projects DROP COLUMN content", "without the expected gallery tables", 20, 20, true},
		{"missing gallery review grant", "DELETE FROM role_permissions WHERE permission_id='gallery.review'", "without the expected gallery RBAC schema", 20, 20, true},
		{"premature media schema", "CREATE SCHEMA media", "without the expected gallery RBAC schema", 20, 20, true},
		{"mislabelled 000021", "UPDATE schema_migrations SET version = 21", "without the expected media schema", 20, 21, true},
		{"missing cover FK", "ALTER TABLE activities DROP CONSTRAINT activities_cover_image_id_fkey", "without the expected media schema", 21, 21, true},
		{"reusable thumbnail", "ALTER TABLE gallery.projects DROP CONSTRAINT projects_thumbnail_image_id_key", "without the expected media schema", 21, 21, true},
		{"ambiguous thumbnail", "ALTER TABLE gallery.projects DROP CONSTRAINT projects_thumbnail_source", "without the expected media schema", 21, 21, true},
		{"missing upload identity", "ALTER TABLE media.images DROP CONSTRAINT images_owner_id_upload_id_key", "without the expected media schema", 21, 21, true},
		{"missing quota", "DROP TABLE media.quotas", "without the expected media schema", 21, 21, true},
		{"missing expiry index", "DROP INDEX media.images_expiry", "without the expected media schema", 21, 21, true},
		{"missing retry time", "ALTER TABLE media.deletions DROP COLUMN next_attempt_at", "without the expected media schema", 21, 21, true},
		{"weak legacy image types", "ALTER TABLE media.images DROP CONSTRAINT images_content_type_check, ADD CONSTRAINT images_content_type_check CHECK (true)", "without the expected media schema", 21, 21, true},
		{"mislabelled 000022", "UPDATE schema_migrations SET version = 22", "without the expected media WebP schema", 21, 22, true},
		{"downgraded media version only", "UPDATE schema_migrations SET version = 21", "without the expected media schema", 22, 21, true},
		{"extra image type", "ALTER TABLE media.images DROP CONSTRAINT images_content_type_check, ADD CONSTRAINT images_content_type_check CHECK (content_type IN ('image/jpeg','image/png','image/webp','image/gif'))", "without the expected media WebP schema", 22, 22, true},
		{"unvalidated image types", "ALTER TABLE media.images DROP CONSTRAINT images_content_type_check, ADD CONSTRAINT images_content_type_check CHECK (content_type IN ('image/jpeg','image/png','image/webp')) NOT VALID", "without the expected media WebP schema", 22, 22, true},
		{"stale legacy image constraint", "ALTER TABLE media.images ADD CHECK (content_type IN ('image/jpeg','image/png'))", "without the expected media WebP schema", 22, 22, true},
		{"weakened image output", "ALTER TABLE media.images DROP CONSTRAINT images_output_check, ADD CONSTRAINT images_output_check CHECK (state <> 'bound' OR content_type IS NOT NULL)", "without the expected media WebP schema", 22, 22, true},
		{"mislabelled 000023", "UPDATE schema_migrations SET version = 23", "without the expected TOTP schema", 22, 23, true},
		{"downgraded TOTP version only", "UPDATE schema_migrations SET version = 22", "without the expected media WebP schema", 23, 22, true},
		{"weak session methods", "ALTER TABLE sessions DROP CONSTRAINT sessions_authentication_method_check, ADD CONSTRAINT sessions_authentication_method_check CHECK (true)", "without the expected TOTP schema", 23, 23, true},
		{"stale session methods", "ALTER TABLE sessions ADD CHECK (authentication_method IN ('email_otp','passkey'))", "without the expected TOTP schema", 23, 23, true},
		{"stale attendance methods", "ALTER TABLE activity_attendance ADD CHECK (verification_method IN ('qr','code','qr_passkey','code_passkey','manual'))", "without the expected TOTP schema", 23, 23, true},
		{"missing TOTP attendance check", "ALTER TABLE activity_attendance DROP CONSTRAINT activity_attendance_verification_method_check", "without the expected TOTP schema", 23, 23, true},
		{"unsealed TOTP", "ALTER TABLE totp_credentials DROP CONSTRAINT totp_credentials_sealed_secret_check", "without the expected TOTP schema", 23, 23, true},
		{"incomplete TOTP state", "ALTER TABLE totp_credentials DROP CONSTRAINT totp_credentials_state", "without the expected TOTP schema", 23, 23, true},
		{"missing TOTP replay counter", "ALTER TABLE totp_credentials DROP COLUMN last_step", "without the expected TOTP schema", 23, 23, true},
		{"mixed proof methods", "ALTER TABLE passkey_step_up DROP CONSTRAINT passkey_step_up_totp", "without the expected TOTP schema", 23, 23, true},
		{"orphaned TOTP proof", "ALTER TABLE passkey_step_up DROP CONSTRAINT passkey_step_up_totp_id_fkey, ADD FOREIGN KEY (totp_id) REFERENCES totp_credentials(id)", "without the expected TOTP schema", 23, 23, true},
		{"mislabelled 000024", "UPDATE schema_migrations SET version = 24", "without the expected gallery lifecycle schema", 23, 24, true},
		{"partial content approval", "ALTER TABLE invitations ADD COLUMN approval_content_id uuid", "without the expected TOTP schema", 23, 23, true},
		{"missing content approval", "ALTER TABLE invitations DROP CONSTRAINT invitations_approval_content_id_fkey", "without the expected gallery lifecycle schema", 24, 24, true},
		{"wrong content approval target", "ALTER TABLE invitations DROP CONSTRAINT invitations_approval_content_id_fkey, ADD FOREIGN KEY (approval_content_id) REFERENCES users(id)", "without the expected gallery lifecycle schema", 24, 24, true},
		{"content approval default", "ALTER TABLE invitations ALTER COLUMN approval_content_id SET DEFAULT gen_random_uuid()", "without the expected gallery lifecycle schema", 24, 24, true},
		{"mutable content approval", "GRANT UPDATE(approval_content_id) ON invitations TO PUBLIC", "without the expected gallery lifecycle schema", 24, 24, true},
		{"missing content review", "DELETE FROM role_permissions WHERE permission_id='gallery.review'", "without the expected gallery lifecycle schema", 24, 24, true},
		{"missing content audit", "DELETE FROM role_permissions WHERE permission_id='gallery.audit.read'", "without the expected gallery lifecycle schema", 24, 24, true},
		{"premature review ID", "ALTER TABLE gallery.reviews ADD COLUMN event_id uuid", "without the expected TOTP schema", 23, 23, true},
		{"missing review ID default", "ALTER TABLE gallery.reviews ALTER COLUMN event_id DROP DEFAULT", "without the expected gallery lifecycle schema", 24, 24, true},
		{"mutable review", "GRANT UPDATE(reason) ON gallery.reviews TO PUBLIC", "without the expected gallery lifecycle schema", 24, 24, true},
		{"mutable author history", "GRANT DELETE ON gallery.author_actions TO PUBLIC", "without the expected gallery lifecycle schema", 24, 24, true},
		{"missing action cursor", "DROP INDEX gallery.author_actions_cursor", "without the expected gallery lifecycle schema", 24, 24, true},
		{"wrong purge cursor", `DROP INDEX gallery.admin_purges_cursor;
			CREATE UNIQUE INDEX admin_purges_cursor ON gallery.admin_purges (purged_at DESC,event_id ASC)`, "without the expected gallery lifecycle schema", 24, 24, true},
		{"stale access cascade", `DROP TRIGGER rbac_end_access ON role_assignments;
			CREATE TRIGGER rbac_end_access AFTER UPDATE OF revoked_at ON role_assignments
			FOR EACH ROW WHEN (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL AND NEW.role_id IN ('membership_admin','activity_admin'))
			EXECUTE FUNCTION rbac_end_access()`, "without the expected gallery lifecycle schema", 24, 24, true},
		{"downgraded gallery lifecycle version only", "UPDATE schema_migrations SET version = 23", "without the expected TOTP schema", 24, 23, true},
		{"missing revision parent", "ALTER TABLE gallery.projects DROP CONSTRAINT projects_revision_of_fkey", "without the expected gallery lifecycle schema", 24, 24, true},
		{"missing cover source index", "DROP INDEX gallery.gallery_cover_source", "without the expected gallery lifecycle schema", 24, 24, true},
		{"duplicate pending revisions", "DROP INDEX gallery.gallery_pending_revision; CREATE INDEX gallery_pending_revision ON gallery.projects(revision_of) WHERE status='pending' AND revision_of IS NOT NULL", "without the expected gallery lifecycle schema", 24, 24, true},
		{"unsafe purge path", "ALTER FUNCTION gallery.purge_trash() RESET search_path", "without the expected gallery lifecycle schema", 24, 24, true},
		{"public purge", "GRANT EXECUTE ON FUNCTION gallery.purge_trash() TO PUBLIC", "without the expected gallery lifecycle schema", 24, 24, true},
		{"missing successor index", "DROP INDEX gallery.gallery_successors", "without the expected gallery lifecycle schema", 24, 24, true},
		{"missing action constraint", "ALTER TABLE gallery.author_actions DROP CONSTRAINT author_actions_action_check", "without the expected gallery lifecycle schema", 24, 24, true},
		{"unsafe project purge path", "ALTER FUNCTION gallery.purge_project(uuid,uuid,text) RESET search_path", "without the expected gallery lifecycle schema", 24, 24, true},
		{"public project purge", "GRANT EXECUTE ON FUNCTION gallery.purge_project(uuid,uuid,text) TO PUBLIC", "without the expected gallery lifecycle schema", 24, 24, true},
		{"missing project purge", "DROP FUNCTION gallery.purge_project(uuid,uuid,text)", "without the expected gallery lifecycle schema", 24, 24, true},
		{"stale action constraint", "ALTER TABLE gallery.author_actions ADD CHECK (action IN ('trash','restore','cancel_submission'))", "without the expected gallery lifecycle schema", 24, 24, true},
		{"missing gallery purge grant", "DELETE FROM role_permissions WHERE permission_id='gallery.purge'", "without the expected gallery lifecycle schema", 24, 24, true},
		{"stale purge proof purpose", "ALTER TABLE passkey_step_up ADD CHECK (purpose <> 'gallery_purge')", "without the expected gallery lifecycle schema", 24, 24, true},
		{"mutable admin purge audit", "GRANT UPDATE(reason) ON gallery.admin_purges TO PUBLIC", "without the expected gallery lifecycle schema", 24, 24, true},
		{"missing purge actor", "ALTER TABLE gallery.admin_purges DROP CONSTRAINT admin_purges_actor_id_fkey", "without the expected gallery lifecycle schema", 24, 24, true},
		{"missing purge reason check", "ALTER TABLE gallery.admin_purges DROP CONSTRAINT admin_purges_reason_check", "without the expected gallery lifecycle schema", 24, 24, true},
		{"public admin purge", "GRANT EXECUTE ON FUNCTION gallery.admin_purge_project(uuid,text) TO PUBLIC", "without the expected gallery lifecycle schema", 24, 24, true},
		{"unsafe admin purge path", "ALTER FUNCTION gallery.admin_purge_project(uuid,text) RESET search_path", "without the expected gallery lifecycle schema", 24, 24, true},
		{"obsolete draft 000025", "UPDATE schema_migrations SET version = 25", "without the expected OAuth schema", 24, 25, true},
		{"downgraded OAuth version only", "UPDATE schema_migrations SET version = 24", "without the expected gallery lifecycle schema", 25, 24, true},
		{"premature OAuth flows", "CREATE TABLE oauth_flows (state_digest bytea)", "without the expected gallery lifecycle schema", 24, 24, true},
		{"premature OAuth login method", "ALTER TABLE sessions DROP CONSTRAINT sessions_authentication_method_check, ADD CONSTRAINT sessions_authentication_method_check CHECK (authentication_method IN ('email_otp','passkey','totp','oauth_github'))", "without the expected gallery lifecycle schema", 24, 24, true},
		{"stale OAuth methods", "ALTER TABLE sessions ADD CHECK (authentication_method IN ('email_otp','passkey','totp'))", "without the expected OAuth schema", 25, 25, true},
		{"OAuth login without revocation", "ALTER TABLE sessions DROP CONSTRAINT sessions_oauth_login", "without the expected OAuth schema", 25, 25, true},
		{"OAuth operation without fence", "ALTER TABLE auth_operations DROP CONSTRAINT auth_operations_check", "without the expected OAuth schema", 25, 25, true},
		{"duplicate OAuth subjects", "ALTER TABLE oauth_bindings DROP CONSTRAINT oauth_bindings_provider_namespace_subject_key", "without the expected OAuth schema", 25, 25, true},
		{"OAuth callback replay", "ALTER TABLE oauth_flows DROP CONSTRAINT oauth_flows_browser_digest_key", "without the expected OAuth schema", 25, 25, true},
		{"mixed OAuth results", "ALTER TABLE oauth_flows DROP CONSTRAINT oauth_flows_bind_check", "without the expected OAuth schema", 25, 25, true},
		{"unvalidated OAuth result", "ALTER TABLE oauth_flows DROP CONSTRAINT oauth_flows_claim_check, ADD CHECK (result_digest IS NULL OR claimed) NOT VALID", "without the expected OAuth schema", 25, 25, true},
		{"OAuth effect linked to live binding", "ALTER TABLE oauth_operation_effects ADD FOREIGN KEY (binding_id) REFERENCES oauth_bindings(id) ON DELETE CASCADE", "without the expected OAuth schema", 25, 25, true},
		{"mutable OAuth effects", "GRANT UPDATE(effect) ON oauth_operation_effects TO PUBLIC", "without the expected OAuth schema", 25, 25, true},
		{"mutable OAuth source", "GRANT UPDATE(oauth_binding_id) ON sessions TO PUBLIC", "without the expected OAuth schema", 25, 25, true},
		{"missing OAuth expiry", "DROP INDEX oauth_flows_expiry", "without the expected OAuth schema", 25, 25, true},
		{"missing QQ step-up", githubOnlyIntent, "without the expected OAuth schema", 25, 25, true},
		{"GitHub-only flows with QQ sessions", "ALTER TABLE oauth_flows DROP COLUMN provider", "without the expected OAuth schema", 25, 25, true},
		{"unrestricted OAuth namespace", "ALTER TABLE oauth_bindings DROP CONSTRAINT oauth_bindings_identity", "without the expected OAuth schema", 25, 25, true},
		{"unrestricted QQ flow subject", "ALTER TABLE oauth_flows DROP CONSTRAINT oauth_flows_identity", "without the expected OAuth schema", 25, 25, true},
		{"nullable OAuth flow provider", "ALTER TABLE oauth_flows ALTER COLUMN provider DROP NOT NULL", "without the expected OAuth schema", 25, 25, true},
		{"mutable OAuth binding method", "ALTER TABLE oauth_bindings ALTER COLUMN authentication_method DROP EXPRESSION", "without the expected OAuth schema", 25, 25, true},
		{"cross-provider OAuth session", `ALTER TABLE sessions DROP CONSTRAINT sessions_oauth_binding_id_fkey,
			ADD FOREIGN KEY (oauth_binding_id) REFERENCES oauth_bindings(id) ON DELETE SET NULL`, "without the expected OAuth schema", 25, 25, true},
		{"OAuth unlink clears account", `ALTER TABLE sessions DROP CONSTRAINT sessions_oauth_binding_id_fkey,
			ADD FOREIGN KEY (oauth_binding_id,user_id,authentication_method) REFERENCES oauth_bindings(id,user_id,authentication_method)
			ON DELETE SET NULL`, "without the expected OAuth schema", 25, 25, true},
		{"missing GitHub step-up", `DO $$
			DECLARE intent text;
			BEGIN
				SELECT replace(pg_get_expr(conbin,conrelid), ', ''github_manage''::text', '') INTO STRICT intent
				FROM pg_constraint WHERE conrelid='passkey_step_up'::regclass AND conname='passkey_step_up_intent';
				ALTER TABLE passkey_step_up DROP CONSTRAINT passkey_step_up_intent;
				EXECUTE format('ALTER TABLE passkey_step_up ADD CONSTRAINT passkey_step_up_intent CHECK (%s)',intent);
			END $$`, "without the expected OAuth schema", 25, 25, true},
		{"stale GitHub step-up restriction", "ALTER TABLE passkey_step_up ADD CHECK (purpose <> 'github_manage') NOT VALID", "without the expected OAuth schema", 25, 25, true},
		{"untargeted GitHub step-up", `DO $$
			DECLARE intent text;
			BEGIN
				SELECT pg_get_expr(conbin,conrelid) INTO STRICT intent FROM pg_constraint
				WHERE conrelid='passkey_step_up'::regclass AND conname='passkey_step_up_intent';
				ALTER TABLE passkey_step_up DROP CONSTRAINT passkey_step_up_intent;
				EXECUTE format('ALTER TABLE passkey_step_up ADD CONSTRAINT passkey_step_up_intent CHECK (%s OR purpose = %L)',intent,'github_manage');
			END $$`, "without the expected OAuth schema", 25, 25, true},
		{"unknown version 000026", "UPDATE schema_migrations SET version = 26", "no migration found for version 26", 25, 26, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			dsn := testdb.New(t)
			if err := migrations.MigrateTo(dsn, tc.start); err != nil {
				t.Fatal(err)
			}
			conn := connect(t, dsn)
			ctx := t.Context()
			if _, err := conn.Exec(ctx, tc.setup); err != nil {
				t.Fatal(err)
			}
			for _, run := range []func(string) error{migrations.Up, migrations.Down} {
				err := run(dsn)
				if err == nil || !strings.Contains(err.Error(), tc.want) || strings.Contains(err.Error(), dsn) {
					t.Fatalf("expected safe migration diagnostic %q, got %v", tc.want, err)
				}
				assertMigrationVersion(t, conn, tc.version)
				var hasVersionColumn bool
				err = conn.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM information_schema.columns
					WHERE table_schema = current_schema() AND table_name = 'account_profiles' AND column_name = 'version')`).
					Scan(&hasVersionColumn)
				if err != nil || hasVersionColumn != tc.hasVersionColumn {
					t.Fatalf("migration changed schema: version column present=%v, error=%v", hasVersionColumn, err)
				}
				var count int
				if err := conn.QueryRow(ctx, "SELECT count(*) FROM departments").Scan(&count); err != nil || count != 4 {
					t.Fatalf("migration changed departments: count=%d, error=%v", count, err)
				}
			}
		})
	}
}

func TestGalleryDraftVersionsRejectMigrationWithoutRelabelling(t *testing.T) {
	for _, tc := range []struct {
		version int
		stage   string
	}{
		{23, "TOTP"},
		{24, "gallery lifecycle"},
	} {
		t.Run(tc.stage, func(t *testing.T) {
			dsn := testdb.New(t)
			if err := migrations.MigrateTo(dsn, 22); err != nil {
				t.Fatal(err)
			}
			owner := connect(t, dsn)
			execPreset(t, owner, `ALTER TABLE gallery.projects
				ADD COLUMN revision_of uuid REFERENCES gallery.projects(id),
				ADD COLUMN root_id uuid REFERENCES gallery.projects(id),
				ADD COLUMN cover_source_id uuid REFERENCES gallery.projects(id);
				INSERT INTO users(email,login_name,display_name) VALUES ('artist@example.invalid','artist','Artist');
				INSERT INTO gallery.projects(author_id,request_id,content,status)
				SELECT id,gen_random_uuid(),'{"name":"original"}','approved' FROM users;
				INSERT INTO gallery.projects(author_id,request_id,content,status,revision_of,root_id,cover_source_id)
				SELECT author_id,gen_random_uuid(),'{"name":"draft"}','rejected',id,id,id FROM gallery.projects`)
			if tc.version == 24 {
				execPreset(t, owner, `ALTER TABLE gallery.projects ADD COLUMN purge_at timestamptz, ADD COLUMN purged_at timestamptz;
					UPDATE gallery.projects SET purge_at=now()+interval '1 day' WHERE revision_of IS NOT NULL;
					CREATE TABLE gallery.author_actions AS SELECT id AS project_id,author_id,'trash'::text AS action,
						now() AS acted_at FROM gallery.projects WHERE revision_of IS NOT NULL`)
			}
			if _, err := owner.Exec(t.Context(), `UPDATE schema_migrations SET version=$1`, tc.version); err != nil {
				t.Fatal(err)
			}
			before := gallerySnapshot(t, owner)
			for _, run := range []func(string) error{migrations.Up, migrations.Down} {
				err := run(dsn)
				if err == nil || !strings.Contains(err.Error(), "without the expected "+tc.stage+" schema") || strings.Contains(err.Error(), dsn) {
					t.Fatalf("expected rejection of draft version %d, got %v", tc.version, err)
				}
				assertMigrationVersion(t, owner, tc.version)
				if gallerySnapshot(t, owner) != before {
					t.Fatal("migration changed draft projects")
				}
				requirePreset(t, owner, "lost draft references or applied TOTP", `SELECT revision_of=root_id AND root_id=cover_source_id
					AND to_regclass('totp_credentials') IS NULL FROM gallery.projects WHERE status='rejected'`)
				if tc.version == 24 {
					requirePreset(t, owner, "lost draft trash", `SELECT action='trash' AND purge_at>now() FROM gallery.author_actions a
						JOIN gallery.projects p ON p.id=a.project_id`)
				}
			}
		})
	}
}

func TestDirtySchemaTakesPrecedenceOverFingerprint(t *testing.T) {
	dsn := testdb.New(t)
	if err := migrations.MigrateTo(dsn, 5); err != nil {
		t.Fatal(err)
	}
	conn := connect(t, dsn)
	if _, err := conn.Exec(t.Context(), `UPDATE schema_migrations SET version = 6, dirty = true`); err != nil {
		t.Fatal(err)
	}
	for _, run := range []func(string) error{migrations.Up, migrations.Down} {
		if err := run(dsn); err == nil || !strings.Contains(err.Error(), "dirty at version 6") {
			t.Fatalf("expected dirty diagnostic, got %v", err)
		}
		var unchanged bool
		if err := conn.QueryRow(t.Context(), `SELECT version = 6 AND dirty FROM schema_migrations`).Scan(&unchanged); err != nil || !unchanged {
			t.Fatalf("dirty migration record changed: %v", err)
		}
	}
}
