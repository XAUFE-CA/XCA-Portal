//go:build integration

package httpapi

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"

	az "github.com/XAUFE-CA/XCA-Portal/backend/internal/authorization"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/testdb"
	"github.com/XAUFE-CA/XCA-Portal/backend/migrations"
	"github.com/jackc/pgx/v5"
)

func roleDraft(target, role string) string {
	return withPreset(target, memberFields+`,"role_preset":"`+role+`"`)
}

func (f adminFixture) globalInvitationProof(t *testing.T, target string) string {
	t.Helper()
	body := f.request(t, f.access, f.accessID, "POST", inviteOptions, `{"method":"email_otp","target":`+target+`}`, adminOrigin, 200)
	var proof struct {
		ID string `json:"step_up_id"`
	}
	if json.Unmarshal([]byte(body), &proof) != nil || proof.ID == "" {
		t.Fatal("missing bound global invitation proof")
	}
	return proof.ID
}

func TestRoleInvitationRejectsUnauthorizedCreationAndOTPDowngrade(t *testing.T) {
	f := adminSetup(t)
	ordinaryProof := f.inviteProof(t, withPreset(inviteDraft, memberFields))
	for _, role := range []string{"membership_admin", "activity_admin", "content_admin", "operations_admin", "full_admin"} {
		target := roleDraft(inviteDraft, role)
		f.request(t, f.manager, f.managerID, "POST", inviteOptions, `{"method":"passkey","target":`+target+`}`, adminOrigin, 403)
		f.request(t, f.manager, f.managerID, "POST", invitePath, inviteWrite(target, ordinaryProof), adminOrigin, 403)
	}
	full := roleDraft(inviteDraft, "full_admin")
	batch := strings.Replace(batchDraft, recipientTwo, roleDraft(recipientTwo, "full_admin"), 1)
	f.request(t, f.manager, f.managerID, "POST", inviteOptions, `{"method":"passkey","target":`+batch+`}`, adminOrigin, 403)
	for _, target := range []string{full, batch} {
		f.request(t, f.access, f.accessID, "POST", inviteOptions, `{"method":"email_otp","target":`+target+`}`, adminOrigin, 400)
		body := f.request(t, f.access, f.accessID, "POST", inviteOptions, `{"method":"passkey","target":`+target+`}`, adminOrigin, 403)
		if !strings.Contains(body, `"passkey_required"`) {
			t.Fatal("global invitation suggested OTP when no eligible Passkey was present")
		}
	}
	proof := f.globalInvitationProof(t, roleDraft(inviteDraft, "operations_admin"))
	for _, other := range []string{full, inviteDraft, roleDraft(inviteDraft, "activity_admin"), roleDraft(inviteDraft, "content_admin")} {
		f.request(t, f.access, f.accessID, "POST", invitePath, inviteWrite(other, proof), adminOrigin, 400)
	}
	f.assertEmptyBatch(t)
}

func TestRoleInvitationBatchBindsIndividualGrantsAndCreator(t *testing.T) {
	f := adminSetup(t)
	first, second := roleDraft(recipientOne, "operations_admin"), roleDraft(recipientTwo, "membership_admin")
	target := strings.NewReplacer(recipientOne, first, recipientTwo, second).Replace(batchDraft)
	proof := f.globalInvitationProof(t, target)
	post := func(value string, status int) string {
		t.Helper()
		return f.request(t, f.access, f.accessID, "POST", batchPath, inviteWrite(`{"target":`+value+`}`, proof), adminOrigin, status)
	}
	post(strings.Replace(target, first, recipientOne, 1), 400)
	post(strings.Replace(target, second, roleDraft(recipientTwo, "activity_admin"), 1), 400)
	post(strings.Replace(target, second, roleDraft(recipientTwo, "full_admin"), 1), 400)
	f.assertEmptyBatch(t)
	body := post(target, 201)
	var items []az.InvitationCreated
	if json.Unmarshal([]byte(body), &items) != nil || len(items) != 2 || strings.Contains(body, "approval_") ||
		!slices.Equal(items[0].Invitation.Roles, []string{"activity_admin", "content_admin", "membership_admin"}) ||
		!slices.Equal(items[1].Invitation.Roles, []string{"membership_admin"}) {
		t.Fatal("wrong role snapshots or exposed grant identifiers")
	}
	post(target, 400)
	id := items[0].Invitation.ID
	revoke := `{"invitation_id":"` + id + `","reason":"Review ended"}`
	f.request(t, f.manager, f.managerID, "POST", inviteOptions, `{"method":"email_otp","target":`+revoke+`}`, adminOrigin, 403)
	proof = f.globalInvitationProof(t, revoke)
	f.request(t, f.access, f.accessID, "DELETE", invitePath+"/"+id, inviteWrite(`{"reason":"Review ended"}`, proof), adminOrigin, 204)
	body = f.request(t, f.access, f.accessID, "GET", invitePath+"/"+id, "", "", 200)
	var record az.AdminInvitation
	if json.Unmarshal([]byte(body), &record) != nil || record.Status != "revoked" || !slices.Equal(record.Roles, items[0].Invitation.Roles) ||
		strings.Contains(body, items[0].Token) || strings.Contains(body, "approval_") {
		t.Fatal("revocation changed the authorized role snapshot or exposed a credential")
	}
}

func (f adminFixture) activateRoleInvitation(t *testing.T, item az.AdminInvitation, want error) {
	t.Helper()
	ctx := t.Context()
	var email string
	if err := f.pool.QueryRow(ctx, `SELECT email FROM invitations WHERE id=$1`, item.ID).Scan(&email); err != nil {
		t.Fatal(err)
	}
	err := pgx.BeginFunc(ctx, f.pool, func(tx pgx.Tx) error {
		activation, err := az.LockInvitationActivation(ctx, tx, item.ID, email)
		if err != nil || want != nil {
			return err
		}
		var id string
		if err := tx.QueryRow(ctx, `INSERT INTO users(email, login_name, display_name, profile_setup_pending)
			SELECT email, login_name, display_name, $2 FROM invitations WHERE id=$1
			RETURNING id::text`, item.ID, activation.CreatesMember).Scan(&id); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE invitations SET active_slot=false,used_at=now(),user_id=$2 WHERE id=$1`, item.ID, id); err != nil {
			return err
		}
		return activation.ApplyPreset(ctx, tx, id)
	})
	if err != want {
		t.Fatalf("activation of %s: got %v, want %v", item.LoginName, err, want)
	}
	if want != nil {
		return
	}
	var roles []string
	err = f.pool.QueryRow(ctx, `SELECT array_agg(a.role_id ORDER BY a.role_id COLLATE "C")
		FROM role_assignments a JOIN invitations i ON a.user_id=i.user_id WHERE i.id=$1 AND a.revoked_at IS NULL`, item.ID).Scan(&roles)
	if err != nil || !slices.Equal(roles, item.Roles) {
		t.Fatalf("activation changed approved grants: %v, %v", roles, err)
	}
}

func TestLegacyRoleInvitationsKeepOriginalScope(t *testing.T) {
	ctx := t.Context()
	dsn := testdb.New(t)
	if err := migrations.MigrateTo(dsn, 23); err != nil {
		t.Fatal(err)
	}
	f := adminSetupDB(t, dsn)
	state, err := az.New(f.pool).MyPermissions(ctx, f.access.Value)
	if err != nil || slices.Contains(state.Permissions, az.AssignmentGrant) {
		t.Fatalf("an access grant without the content role enabled role management: %v", err)
	}
	_, err = f.pool.Exec(ctx, `SELECT set_config('xca.actor_id',id::text,true),set_config('xca.reason','approved intake',true)
		FROM users WHERE login_name='access-manager';
		INSERT INTO invitations(token_digest,email,login_name,display_name,expires_at,account_type,request_id,roles)
		SELECT decode(repeat(digest,32),'hex'),name||'@example.invalid',name,name,now()+interval '1 day','member',gen_random_uuid(),roles
		FROM (VALUES ('11','legacy-member',ARRAY['membership_admin']),('22','legacy-activity',ARRAY['activity_admin']),
			('33','legacy-operations',ARRAY['activity_admin','membership_admin']),
			('44','legacy-full',ARRAY['access_admin','activity_admin','membership_admin'])) v(digest,name,roles)`)
	if err != nil {
		t.Fatal(err)
	}
	if err := migrations.Up(dsn); err != nil {
		t.Fatal(err)
	}
	want := map[string][]string{
		"legacy-member": {"membership_admin"}, "legacy-activity": {"activity_admin"},
		"legacy-operations": {"activity_admin", "membership_admin"},
		"legacy-full":       {"access_admin", "activity_admin", "membership_admin"},
	}
	var page az.InvitationPage
	body := f.request(t, f.access, f.accessID, "GET", invitePath, "", "", 200)
	if json.Unmarshal([]byte(body), &page) != nil || len(page.Invitations) != len(want) || strings.Contains(body, "approval_") {
		t.Fatal("legacy invitations missing or approval provenance exposed")
	}
	var fullID string
	for _, item := range page.Invitations {
		if item.Status != "active" || !slices.Equal(item.Roles, want[item.LoginName]) || len(item.Roles) == 0 {
			t.Fatalf("unexpected legacy snapshot: %s %v", item.LoginName, item.Roles)
		}
		delete(want, item.LoginName)
		if item.LoginName == "legacy-full" {
			f.activateRoleInvitation(t, item, az.ErrForbidden)
			fullID = item.ID
		} else {
			f.activateRoleInvitation(t, item, nil)
		}
	}
	a := enrollAdmin(t, f)
	a.mature(t)
	revoke := `{"invitation_id":"` + fullID + `","reason":"Reissue required"}`
	a.post(t, inviteOptions, `{"method":"email_otp","target":`+revoke+`}`, 400)
	var proof struct {
		ID string `json:"step_up_id"`
	}
	body = a.post(t, inviteOptions, `{"method":"totp","code":"`+a.code(t, 0)+`","target":`+revoke+`}`, 200)
	if json.Unmarshal([]byte(body), &proof) != nil || proof.ID == "" {
		t.Fatal("missing proof for legacy full invitation revocation")
	}
	a.request(t, a.access, a.accessID, "DELETE", invitePath+"/"+fullID, inviteWrite(`{"reason":"Reissue required"}`, proof.ID), adminOrigin, 204)
}
