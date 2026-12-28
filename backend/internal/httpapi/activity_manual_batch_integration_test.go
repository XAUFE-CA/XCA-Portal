//go:build integration

package httpapi

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/activity"
)

func TestManualBatchHTTPContract(t *testing.T) {
	f := adminSetup(t)
	admin := f.activityAdmin(t)
	participant, member := f.activeMember(t, "batch-participant")
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO account_profiles(user_id,real_name,bio,avatar_style)
		VALUES ($1,'王晨','','default')`, member); err != nil {
		t.Fatal(err)
	}
	const path = "/api/v1/admin/activities"
	const draft = `{"slug":"batch-contract","title":"Workshop","format":"offline","categories":["workshop"],
		"visibility":"public","eligibility":"active_member","starts_at":"2030-02-01T00:00:00Z","ends_at":"2030-02-01T01:00:00Z"}`
	var detail activity.ActivityDetail
	body := f.request(t, admin, "", "POST", path, draft, adminOrigin, 201)
	if err := json.Unmarshal([]byte(body), &detail); err != nil || len(detail.Checkpoints) != 1 {
		t.Fatalf("missing default checkpoint: %v", err)
	}
	base := path + "/" + detail.ID
	endpoint := base + "/attendance/manual-batch"
	submit := func(second string, status int) string {
		t.Helper()
		fields := fmt.Sprintf(`"checkpoint_id":%q,"user_ids":[%q,%q],"is_late":false,"register":true,"reason":"王晨现场确认"`, detail.Checkpoints[0].ID, member, second)
		opts := fmt.Sprintf(`{"purpose":"activity_attendance_override","method":"email_otp","target":{"action":"manual_batch","activity_id":%q,%s}}`, detail.ID, fields)
		body := f.request(t, admin, "", "POST", "/api/v1/activities/step-up/options", opts, adminOrigin, 200)
		var proof struct {
			ID string `json:"step_up_id"`
		}
		if err := json.Unmarshal([]byte(body), &proof); err != nil || proof.ID == "" {
			t.Fatal("missing step-up proof")
		}
		return f.request(t, admin, "", "POST", endpoint, fmt.Sprintf(`{%s,"step_up_id":%q}`, fields, proof.ID), adminOrigin, status)
	}
	submit(f.managerID, 404)
	f.request(t, admin, "", "POST", base+"/publish", `{"version":1}`, adminOrigin, 200)
	if !strings.Contains(submit(f.ordinaryID, 403), `"not_eligible"`) {
		t.Fatal("missing eligibility error")
	}
	var result struct {
		Records []activity.AttendanceRecord `json:"records"`
	}
	if err := json.Unmarshal([]byte(submit(f.managerID, 201)), &result); err != nil || len(result.Records) != 2 {
		t.Fatalf("expected two manual records: %v", err)
	}
	if !strings.Contains(submit(f.managerID, 409), `"already_checked_in"`) {
		t.Fatal("missing duplicate error")
	}
	f.request(t, admin, "", "POST", endpoint, "", adminOrigin, 415)
	f.request(t, admin, "", "POST", endpoint, strings.Repeat(" ", 2049), adminOrigin, 413)
	roster := f.request(t, admin, "", "GET", base+"/registrations", "", "", 200)
	if strings.Count(roster, `"note":"王晨现场确认"`) != 2 {
		t.Fatalf("staff lost the reason for each registration: %s", roster)
	}
	for _, kind := range []string{"registrations", "attendance"} {
		csv := f.request(t, admin, "", "GET", base+"/export?kind="+kind, "", "", 200)
		if strings.Contains(csv, "王晨") || strings.Count(csv, "王**现场确认") != 2 {
			t.Fatalf("unexpected %s export: %s", kind, csv)
		}
	}
	mine := f.request(t, participant, "", "GET", "/api/v1/activities/batch-contract", "", "", 200)
	if !strings.Contains(mine, `"my_registration":{`) || strings.Contains(mine, `"note"`) || strings.Contains(mine, "现场确认") {
		t.Fatalf("unexpected participant detail: %s", mine)
	}
	cancelled := f.request(t, participant, member, "DELETE", "/api/v1/activities/"+detail.ID+"/register", "", adminOrigin, 200)
	if !strings.Contains(cancelled, `"status":"cancelled"`) || strings.Contains(cancelled, `"note"`) || strings.Contains(cancelled, "现场确认") {
		t.Fatalf("unexpected cancellation response: %s", cancelled)
	}
}
