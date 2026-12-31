//go:build integration

package activity_test

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"net/netip"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/activity"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/passkey"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/authorization"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/config"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/testdb"
	"github.com/XAUFE-CA/XCA-Portal/backend/migrations"
	"github.com/jackc/pgx/v5/pgxpool"
)

type fixture struct {
	ctx      context.Context
	pool     *pgxpool.Pool
	authz    *authorization.Service
	passkeys *passkey.Passkeys
	service  *activity.Service
}

func setupFixture(t *testing.T) *fixture {
	t.Helper()
	dsn := testdb.New(t)
	if err := migrations.Up(dsn); err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)

	var otpKey, rlKey [32]byte
	_, _ = rand.Read(otpKey[:])
	_, _ = rand.Read(rlKey[:])
	cfg := config.Config{
		Environment:      "test",
		PublicOrigin:     "http://localhost:4112",
		OTPHMACKey:       otpKey[:],
		RateLimitHMACKey: rlKey[:],
		SessionTTL:       24 * time.Hour,
		Passkeys: config.PasskeyConfig{
			Enabled:               true,
			AuthenticationEnabled: true,
			RPID:                  "localhost",
			RPName:                "XCA Test",
			RecentOTP:             5 * time.Minute,
		},
	}
	pk, err := passkey.NewPasskeys(pool, cfg)
	if err != nil {
		t.Fatal(err)
	}
	authz := authorization.NewWithProof(pool, pk.ConsumeBoundStepUp)
	svc := activity.New(authz, otpKey[:], cfg.PublicOrigin)
	return &fixture{ctx: ctx, pool: pool, authz: authz, passkeys: pk, service: svc}
}

func (f *fixture) createUser(t *testing.T, login string, activeMember bool, role authorization.Role) (string, string) {
	t.Helper()
	var userID string
	err := f.pool.QueryRow(f.ctx, `INSERT INTO users (email, login_name, display_name)
		VALUES ($1, $2, $3) RETURNING id::text`, login+"@example.invalid", login, "User "+login).Scan(&userID)
	if err != nil {
		t.Fatal(err)
	}
	if activeMember {
		if _, err := f.pool.Exec(f.ctx, `INSERT INTO memberships (user_id, status, joined_at) VALUES ($1, 'active', now())`, userID); err != nil {
			t.Fatal(err)
		}
	}
	if role != "" {
		if _, err := f.pool.Exec(f.ctx, `INSERT INTO role_assignments (user_id, role_id, scope, grant_source, grant_operator, grant_reason)
			VALUES ($1, $2, 'global', 'cli', 'test-ops', 'test setup')`, userID, string(role)); err != nil {
			t.Fatal(err)
		}
	}
	var raw [32]byte
	_, _ = rand.Read(raw[:])
	token := base64.RawURLEncoding.EncodeToString(raw[:])
	sum := sha256.Sum256([]byte(token))
	if _, err := f.pool.Exec(f.ctx, `INSERT INTO sessions (user_id, session_digest, expires_at, otp_verified_at)
		VALUES ($1, $2, now() + interval '1 hour', now())`, userID, sum[:]); err != nil {
		t.Fatal(err)
	}
	return userID, token
}

func (f *fixture) otpProof(t *testing.T, token string, intent activity.StepUpIntent) string {
	t.Helper()
	binding, err := f.service.CheckStepUpIntent(f.ctx, token, intent)
	if err != nil {
		t.Fatalf("CheckStepUpIntent(%s): %v", intent.Purpose, err)
	}
	proof, err := f.passkeys.BoundCodeProof(f.ctx, token, intent.Purpose, binding, "", nil)
	if err != nil {
		t.Fatalf("BoundCodeProof(%s): %v", intent.Purpose, err)
	}
	return proof
}

func sampleDraft(slug string, capacity *int, waitlist bool) activity.ActivityInput {
	now := time.Now().UTC().Truncate(time.Second)
	onlineURL := "https://meet.example.com/xca-room"
	return activity.ActivityInput{
		Slug:               slug,
		Title:              "XCA Systems Talk " + slug,
		Summary:            "Deep dive into concurrent PostgreSQL patterns.",
		DescriptionMD:      "## Agenda\n\nHands-on systems engineering session.",
		Categories:         []string{activity.CategoryTechTalk},
		OrganizerLabel:     "XCA Tech Group",
		Format:             activity.FormatHybrid,
		Location:           "Room 302",
		OnlineURL:          &onlineURL,
		OnlineAccessPolicy: activity.OnlineAccessRegistered,
		StartsAt:           now.Add(2 * time.Hour),
		EndsAt:             now.Add(4 * time.Hour),
		Visibility:         activity.VisibilityPublic,
		Eligibility:        activity.EligibilityActiveMember,
		Capacity:           capacity,
		WaitlistEnabled:    waitlist,
	}
}

func TestActivitySpeakerVisibility(t *testing.T) {
	f := setupFixture(t)
	adminID, admin := f.createUser(t, "speaker-admin", true, authorization.ActivityAdmin)
	_, account := f.createUser(t, "viewer", false, "")
	memberID, member := f.createUser(t, "speaker-member", true, "")
	if _, err := f.pool.Exec(f.ctx, `INSERT INTO account_profiles(user_id,real_name,bio,avatar_style)
		VALUES ($1,'林明','','default')`, memberID); err != nil {
		t.Fatal(err)
	}
	in := sampleDraft("speaker-visibility", nil, false)
	in.Eligibility = activity.EligibilityAuthenticated
	in.Title = "张晓明的讲座"
	online := "https://meet.example.com/张晓明"
	in.OnlineURL, in.OnlineAccessPolicy = &online, activity.OnlineAccessPublic
	in.Resources = []activity.ResourceLink{
		{Title: "Slides", URL: "https://example.com/林明"},
		{Title: "More", URL: "https://example.com/%E6%9E%97%E6%98%8E"},
		{Title: "张晓明的笔记", URL: "https://example.com/notes"},
	}
	in.Summary = "主持人：林明"
	in.OrganizerLabel = "欧阳小雨"
	in.DescriptionMD = "由 **张晓明** 主讲，林明主持。"
	in.RecapMD = "欧阳小雨与张晓明对谈 [记录](https://example.com/%E6%9E%97%E6%98%8E)"
	in.Speakers = []activity.Speaker{{Name: "张晓明", Role: "张晓明老师", Bio: "与林明合作"}}
	in.Agenda = []activity.AgendaItem{
		{Time: "14:00", Title: "张晓明开场", Speaker: "张晓明", Description: "林明主持"},
		{Time: "15:00", Title: "Closing", Speaker: "欧阳小雨"},
	}
	draft, err := f.service.Create(f.ctx, admin, in)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.service.Publish(f.ctx, admin, draft.ID, draft.Version); err != nil {
		t.Fatal(err)
	}

	check := func(token, opening, closing string) {
		t.Helper()
		d, err := f.service.GetPublicBySlug(f.ctx, token, in.Slug)
		if err != nil {
			t.Fatal(err)
		}
		if len(d.Speakers) != 1 || d.Speakers[0].Name != opening ||
			len(d.Agenda) != 2 || d.Agenda[0].Speaker != opening || d.Agenda[1].Speaker != closing {
			t.Fatalf("unexpected speaker visibility: %+v, %+v", d.Speakers, d.Agenda)
		}
		if opening == in.Speakers[0].Name {
			if d.DescriptionMD != in.DescriptionMD || d.RecapMD != in.RecapMD || d.Speakers[0].Bio != in.Speakers[0].Bio ||
				d.OnlineURL == nil || *d.OnlineURL != online || len(d.Resources) != 3 {
				t.Fatal("a masked read changed the saved content")
			}
			return
		}
		if d.Title != "张**的讲座" || d.Summary != "主持人：林**" || d.OrganizerLabel != closing ||
			d.OnlineURL != nil || len(d.Resources) != 1 || d.Resources[0].Title != "张**的笔记" || d.Resources[0].URL != in.Resources[2].URL ||
			d.DescriptionMD != "由 **张＊＊** 主讲，林＊＊主持。" || d.RecapMD != "欧阳＊＊与张＊＊对谈 [记录]()" ||
			d.Speakers[0].Role != "张**老师" || d.Speakers[0].Bio != "与林**合作" ||
			d.Agenda[0].Description != "林**主持" || d.Agenda[0].Title != "张**开场" {
			t.Fatalf("unfiltered activity text: %+v", d)
		}
	}
	check("", "张**", "欧阳**")
	check(account, "张**", "欧阳**")
	check(member, "张晓明", "欧阳小雨")
	items, err := f.service.ListPublic(f.ctx, account, activity.PublicFilter{Q: "讲座"})
	if err != nil || len(items) != 1 || items[0].Title != "张**的讲座" || items[0].Summary != "主持人：林**" {
		t.Fatalf("public list = %+v, %v", items, err)
	}
	for _, q := range []string{"张晓明", "欧阳小雨", "林明"} {
		if items, err := f.service.ListPublic(f.ctx, "", activity.PublicFilter{Q: q, Limit: 1}); err != nil || len(items) != 0 {
			t.Fatalf("matched a hidden name: %+v, %v", items, err)
		}
	}
	scan, _, err := f.service.ResolveScanContext(f.ctx, "", netip.MustParseAddr("198.51.100.88"), in.Slug, "", "", "")
	if err != nil || scan.ActivityTitle != "张**的讲座" {
		t.Fatalf("guest scan = %+v, %v", scan, err)
	}
	if _, err := f.service.Register(f.ctx, member, draft.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(f.ctx, `UPDATE memberships SET status = 'suspended' WHERE user_id = $1`, memberID); err != nil {
		t.Fatal(err)
	}
	check(member, "张**", "欧阳**")
	pass, err := f.service.GetActivityPass(f.ctx, member, draft.ID)
	if err != nil || pass.ActivityTitle != "张**的讲座" {
		t.Fatalf("pass after suspension = %+v, %v", pass, err)
	}
	history, err := f.service.GetPassport(f.ctx, member)
	if err != nil || len(history.Items) != 1 || history.Items[0].ActivityTitle != pass.ActivityTitle {
		t.Fatalf("history after suspension = %+v, %v", history, err)
	}
	if _, err := f.pool.Exec(f.ctx, `UPDATE sessions SET revoked_at = now() WHERE user_id = $1`, adminID); err != nil {
		t.Fatal(err)
	}
	check(admin, "张**", "欧阳**")
}

func TestActivityPermissionsIsolationAndLifecycle(t *testing.T) {
	f := setupFixture(t)
	_, actAdminTok := f.createUser(t, "act-admin", true, authorization.ActivityAdmin)
	_, memAdminTok := f.createUser(t, "mem-admin", true, authorization.MembershipAdmin)
	orgID, orgTok := f.createUser(t, "organizer-1", true, "")
	_, memberTok := f.createUser(t, "member-1", true, "")
	_, guestAcctTok := f.createUser(t, "normal-acct", false, "")

	// membership_admin must not have activity management authority.
	// membership_admin 不具备活动管理权限。
	if _, err := f.service.Create(f.ctx, memAdminTok, sampleDraft("denied-by-mem-admin", nil, false)); !errors.Is(err, activity.ErrForbidden) {
		t.Fatalf("expected ErrForbidden for membership_admin, got %v", err)
	}

	act1, err := f.service.Create(f.ctx, actAdminTok, sampleDraft("activity-one", nil, false))
	if err != nil || act1.Status != activity.StatusDraft || len(act1.Checkpoints) != 1 {
		t.Fatalf("Create act1 failed: %+v %v", act1, err)
	}
	act2, err := f.service.Create(f.ctx, actAdminTok, sampleDraft("activity-two", nil, false))
	if err != nil {
		t.Fatal(err)
	}

	// Drafts must never leak to public list or slug lookup.
	// 草稿活动不得通过公开列表或详情泄露。
	if _, err := f.service.GetPublicBySlug(f.ctx, "", "activity-one"); !errors.Is(err, activity.ErrNotFound) {
		t.Fatalf("expected draft hidden from guest, got %v", err)
	}

	// Assign organizer-1 only to act1 with bound step-up.
	// 使用目标绑定二次认证将 organizer-1 仅分配给活动一。
	addProof := f.otpProof(t, actAdminTok, activity.StepUpIntent{
		Purpose: "activity_organizer", Action: "add", ActivityID: act1.ID, UserID: orgID, Reason: "Lead workshop host",
	})
	if _, err := f.service.AddOrganizer(f.ctx, actAdminTok, act1.ID, orgID, "Lead workshop host", addProof); err != nil {
		t.Fatalf("AddOrganizer: %v", err)
	}

	// Organizer can publish act1, but must be denied on act2.
	// 活动负责人可发布所属活动一，但无权操作活动二。
	act1, err = f.service.Publish(f.ctx, orgTok, act1.ID, act1.Version)
	if err != nil || act1.Status != activity.StatusPublished {
		t.Fatalf("organizer publish act1: %v", err)
	}
	if _, err := f.service.Publish(f.ctx, orgTok, act2.ID, act2.Version); !errors.Is(err, activity.ErrForbidden) {
		t.Fatalf("expected organizer forbidden on act2, got %v", err)
	}

	// Version conflict returns ErrVersionConflict.
	// 过期版本号写入返回版本冲突。
	if _, err := f.service.Update(f.ctx, orgTok, act1.ID, act1.Version-1, sampleDraft("activity-one", nil, false)); !errors.Is(err, activity.ErrVersionConflict) {
		t.Fatalf("expected ErrVersionConflict, got %v", err)
	}

	// Online URL stays hidden from unregistered viewers and appears only after registration.
	// 线上会议入口对未报名用户隐藏，报名成功后才可见。
	pubBefore, err := f.service.GetPublicBySlug(f.ctx, memberTok, "activity-one")
	if err != nil || pubBefore.OnlineURL != nil {
		t.Fatalf("expected online_url hidden before registration, got %+v %v", pubBefore.OnlineURL, err)
	}
	// Normal non-member account cannot register for an active_member activity.
	// 普通非成员账户不能报名仅限在籍成员的活动。
	if _, err := f.service.Register(f.ctx, guestAcctTok, act1.ID); !errors.Is(err, activity.ErrNotEligible) {
		t.Fatalf("expected ErrNotEligible for non-member, got %v", err)
	}
	if _, err := f.service.Register(f.ctx, memberTok, act1.ID); err != nil {
		t.Fatalf("member register: %v", err)
	}
	pubAfter, err := f.service.GetPublicBySlug(f.ctx, memberTok, "activity-one")
	if err != nil || pubAfter.OnlineURL == nil {
		t.Fatalf("expected online_url visible after registration, got %v", err)
	}

	// Revoking organizer immediately blocks subsequent management writes.
	// 撤销活动负责人关系后立即阻止其后续管理写入。
	revProof := f.otpProof(t, actAdminTok, activity.StepUpIntent{
		Purpose: "activity_organizer", Action: "revoke", ActivityID: act1.ID, UserID: orgID, Reason: "Handover complete",
	})
	if err := f.service.RevokeOrganizer(f.ctx, actAdminTok, act1.ID, orgID, "Handover complete", revProof); err != nil {
		t.Fatalf("RevokeOrganizer: %v", err)
	}
	if _, err := f.service.Complete(f.ctx, orgTok, act1.ID, act1.Version); !errors.Is(err, activity.ErrForbidden) {
		t.Fatalf("expected revoked organizer forbidden, got %v", err)
	}
}

func TestConcurrentLastSeatAndWaitlistPromotion(t *testing.T) {
	f := setupFixture(t)
	_, adminTok := f.createUser(t, "race-admin", true, authorization.ActivityAdmin)

	capOne := 1
	act, err := f.service.Create(f.ctx, adminTok, sampleDraft("last-seat-race", &capOne, false))
	if err != nil {
		t.Fatal(err)
	}
	act, err = f.service.Publish(f.ctx, adminTok, act.ID, act.Version)
	if err != nil {
		t.Fatal(err)
	}

	const contenders = 10
	tokens := make([]string, contenders)
	for i := range contenders {
		_, tokens[i] = f.createUser(t, fmt.Sprintf("contender-%d", i), true, "")
	}

	// Synchronized barrier so all goroutines race for the single seat together.
	// 使用显式同步屏障让所有并发协程同时争抢最后一个名额。
	start := make(chan struct{})
	var ready, done sync.WaitGroup
	var won, full atomic.Int32
	ready.Add(contenders)
	done.Add(contenders)
	for i := range contenders {
		go func(tok string) {
			defer done.Done()
			ready.Done()
			<-start
			_, err := f.service.Register(f.ctx, tok, act.ID)
			if err == nil {
				won.Add(1)
			} else if errors.Is(err, activity.ErrCapacityFull) {
				full.Add(1)
			} else {
				t.Errorf("unexpected race error: %v", err)
			}
		}(tokens[i])
	}
	ready.Wait()
	close(start)
	done.Wait()
	if won.Load() != 1 || full.Load() != contenders-1 {
		t.Fatalf("last-seat race: won=%d full=%d, want 1/%d", won.Load(), full.Load(), contenders-1)
	}

	// Now test deterministic waitlist promotion under cancellation.
	// 测试候补队列在取消报名时的事务一致性与稳定递补顺序。
	wlAct, err := f.service.Create(f.ctx, adminTok, sampleDraft("waitlist-race", &capOne, true))
	if err != nil {
		t.Fatal(err)
	}
	wlAct, err = f.service.Publish(f.ctx, adminTok, wlAct.ID, wlAct.Version)
	if err != nil {
		t.Fatal(err)
	}
	_, u1Tok := f.createUser(t, "wl-1", true, "")
	u2ID, u2Tok := f.createUser(t, "wl-2", true, "")
	_, u3Tok := f.createUser(t, "wl-3", true, "")
	r1, err := f.service.Register(f.ctx, u1Tok, wlAct.ID)
	if err != nil || r1.Status != activity.RegRegistered {
		t.Fatalf("u1 register: %+v %v", r1, err)
	}
	r2, err := f.service.Register(f.ctx, u2Tok, wlAct.ID)
	if err != nil || r2.Status != activity.RegWaitlisted || r2.WaitlistPosition == nil || *r2.WaitlistPosition != 1 {
		t.Fatalf("u2 waitlist: %+v %v", r2, err)
	}
	r3, err := f.service.Register(f.ctx, u3Tok, wlAct.ID)
	if err != nil || r3.Status != activity.RegWaitlisted || r3.WaitlistPosition == nil || *r3.WaitlistPosition != 2 {
		t.Fatalf("u3 waitlist: %+v %v", r3, err)
	}

	if _, err := f.service.CancelRegistration(f.ctx, u1Tok, wlAct.ID); err != nil {
		t.Fatalf("u1 cancel: %v", err)
	}
	regs, err := f.service.ListRegistrations(f.ctx, adminTok, wlAct.ID, "")
	if err != nil {
		t.Fatal(err)
	}
	var promotedFound bool
	for _, r := range regs {
		if r.UserID == u2ID && r.Status == activity.RegRegistered && r.PromotedAt != nil {
			promotedFound = true
		}
	}
	if !promotedFound {
		t.Fatalf("expected wl-2 to be promoted deterministically: %+v", regs)
	}
}

func TestPulseConcurrencyManualOverrideAndExport(t *testing.T) {
	f := setupFixture(t)
	_, adminTok := f.createUser(t, "pulse-admin", true, authorization.ActivityAdmin)
	u1ID, u1Tok := f.createUser(t, "pulse-u1", true, "")
	u2ID, u2Tok := f.createUser(t, "pulse-u2", true, "")
	_, u3Tok := f.createUser(t, "pulse-u3", true, "")

	act, err := f.service.Create(f.ctx, adminTok, sampleDraft("pulse-live-test", nil, false))
	if err != nil {
		t.Fatal(err)
	}
	cp1 := act.Checkpoints[0]
	cp2, err := f.service.UpsertCheckpoint(f.ctx, adminTok, act.ID, "", activity.CheckpointInput{
		Kind:                  activity.CheckpointCheckOut,
		Title:                 "=Check-out",
		SortOrder:             1,
		RequiredForCompletion: true,
		AllowQR:               true,
		AllowCode:             true,
		RequireRegistration:   true,
		RotationSeconds:       30,
		GraceSeconds:          15,
	})
	if err != nil {
		t.Fatal(err)
	}
	act, err = f.service.Publish(f.ctx, adminTok, act.ID, act.Version)
	if err != nil {
		t.Fatal(err)
	}
	for _, tok := range []string{u1Tok, u2Tok, u3Tok} {
		if _, err := f.service.Register(f.ctx, tok, act.ID); err != nil {
			t.Fatal(err)
		}
	}

	// Open Pulse on cp1 and verify projection display token separation.
	// 开启节点一签到并验证只读投影令牌隔离。
	if _, err := f.service.OpenPulseSession(f.ctx, adminTok, act.ID, cp1.ID); err != nil {
		t.Fatal(err)
	}
	issuedToken, err := f.service.RotateProjectionToken(f.ctx, adminTok, act.ID)
	if err != nil || issuedToken.Token == "" || issuedToken.ExpiresAt.IsZero() {
		t.Fatalf("RotateProjectionToken: %+v %v", issuedToken, err)
	}
	displayToken := issuedToken.Token
	display, err := f.service.GetPulseDisplay(f.ctx, "", displayToken, act.ID, cp1.ID)
	if err != nil || display.Challenge == nil || display.SessionStatus != activity.PulseOpen {
		t.Fatalf("GetPulseDisplay: %+v %v", display, err)
	}
	_, qrToken, ok := strings.Cut(display.Challenge.QRURL, "#pulse=")
	if !ok || qrToken == "" {
		t.Fatalf("expected QR URL fragment with #pulse=, got %q", display.Challenge.QRURL)
	}

	// Concurrent same-account check-in race: only 1 succeeds.
	// 同账户并发签到竞争：仅允许 1 条有效签到记录成功。
	ip := netip.MustParseAddr("198.51.100.20")
	start := make(chan struct{})
	var ready, done sync.WaitGroup
	var okCount, dupCount atomic.Int32
	const attempts = 6
	ready.Add(attempts)
	done.Add(attempts)
	for range attempts {
		go func() {
			defer done.Done()
			ready.Done()
			<-start
			_, _, err := f.service.CheckIn(f.ctx, u1Tok, ip, activity.CheckInRequest{
				ActivityID: act.ID, CheckpointID: cp1.ID, QRToken: qrToken,
			})
			if err == nil {
				okCount.Add(1)
			} else if errors.Is(err, activity.ErrAlreadyCheckedIn) {
				dupCount.Add(1)
			} else {
				t.Errorf("unexpected same-account checkin err: %v", err)
			}
		}()
	}
	ready.Wait()
	close(start)
	done.Wait()
	if okCount.Load() != 1 || dupCount.Load() != attempts-1 {
		t.Fatalf("same-account checkin race: ok=%d dup=%d", okCount.Load(), dupCount.Load())
	}

	// Manual code check-in for u2 using the live manual code.
	// 用户二使用当前有效手动口令完成签到。
	if _, _, err := f.service.CheckIn(f.ctx, u2Tok, ip, activity.CheckInRequest{
		ActivityID: act.ID, CheckpointID: cp1.ID, Code: display.Challenge.ManualCode,
	}); err != nil {
		t.Fatalf("u2 manual code checkin: %v", err)
	}

	// Pausing immediately invalidates the previously valid QR token and manual code.
	// 暂停签到后，先前签发的动态二维码与口令立即失效。
	if _, err := f.service.TransitionPulseSession(f.ctx, adminTok, act.ID, cp1.ID, "pause"); err != nil {
		t.Fatal(err)
	}
	if _, _, err := f.service.CheckIn(f.ctx, u3Tok, ip, activity.CheckInRequest{
		ActivityID: act.ID, CheckpointID: cp1.ID, QRToken: qrToken,
	}); !errors.Is(err, activity.ErrChallengeInvalid) {
		t.Fatalf("expected paused challenge rejected, got %v", err)
	}

	// Revoking projection token immediately denies display access.
	// 撤销投影令牌后立即拒绝投影接口访问。
	if err := f.service.RevokeProjectionToken(f.ctx, adminTok, act.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.service.GetPulseDisplay(f.ctx, "", displayToken, act.ID, cp1.ID); !errors.Is(err, activity.ErrProjectionRevoked) {
		t.Fatalf("expected revoked projection token denied with ErrProjectionRevoked, got %v", err)
	}

	if _, err := f.service.OpenPulseSession(f.ctx, adminTok, act.ID, cp2.ID); err != nil {
		t.Fatal(err)
	}
	console2, err := f.service.GetPulseConsole(f.ctx, adminTok, act.ID, cp2.ID)
	if err != nil || console2.Challenge == nil {
		t.Fatalf("console cp2: %v", err)
	}
	_, qr2, _ := strings.Cut(console2.Challenge.QRURL, "#pulse=")
	pass, _, err := f.service.CheckIn(f.ctx, u1Tok, ip, activity.CheckInRequest{
		ActivityID: act.ID, CheckpointID: cp2.ID, QRToken: qr2,
	})
	if err != nil || !pass.Completed || pass.CompletedCount != 2 {
		t.Fatalf("QR check-in failed: %+v %v", pass, err)
	}

	// Audited manual check-in for u2 on cp2, then soft revocation reflected immediately in Activity Pass.
	// 管理员对 u2 执行受审计人工补签，随后撤销并验证 Activity Pass 实时反映服务端状态。
	manualLate := false
	manProof := f.otpProof(t, adminTok, activity.StepUpIntent{
		Purpose: "activity_attendance_override", Action: "manual", ActivityID: act.ID, CheckpointID: cp2.ID, UserID: u2ID, IsLate: &manualLate, Reason: "Confirmed by host at door",
	})
	manRec, err := f.service.ManualCheckIn(f.ctx, adminTok, act.ID, cp2.ID, u2ID, false, false, "Confirmed by host at door", manProof)
	if err != nil || manRec.VerificationMethod != activity.MethodManual {
		t.Fatalf("ManualCheckIn: %+v %v", manRec, err)
	}
	passU2, err := f.service.GetActivityPass(f.ctx, u2Tok, act.ID)
	if err != nil || !passU2.Completed {
		t.Fatalf("expected u2 completed after manual checkin: %+v %v", passU2, err)
	}
	revProof := f.otpProof(t, adminTok, activity.StepUpIntent{
		Purpose: "activity_attendance_override", Action: "revoke", ActivityID: act.ID, AttendanceID: manRec.ID, Reason: "Recorded for wrong participant",
	})
	if _, err := f.service.RevokeAttendance(f.ctx, adminTok, act.ID, manRec.ID, "Recorded for wrong participant", revProof); err != nil {
		t.Fatalf("RevokeAttendance: %v", err)
	}
	passU2After, err := f.service.GetActivityPass(f.ctx, u2Tok, act.ID)
	if err != nil || passU2After.Completed {
		t.Fatalf("expected u2 no longer completed after revocation: %+v %v", passU2After, err)
	}

	// CSV export sanitizes formulas, omits emails, and writes an export audit event.
	// CSV 导出过滤公式注入、不包含邮箱并同步写入导出审计事件。
	if _, err := f.pool.Exec(f.ctx, `UPDATE users SET display_name = '林明' WHERE id = $1`, u1ID); err != nil {
		t.Fatal(err)
	}
	_, csvData, err := f.service.ExportCSV(f.ctx, adminTok, act.ID, "attendance")
	if err != nil {
		t.Fatalf("ExportCSV: %v", err)
	}
	csvText := string(csvData)
	if strings.Contains(csvText, "@example.invalid") || strings.Contains(csvText, "林明") ||
		!strings.Contains(csvText, "pulse-u1,pulse-u1,") || !strings.Contains(csvText, "'=Check-out") {
		t.Fatalf("CSV export violated privacy or formula protection:\n%s", csvText)
	}
	auditPage, err := f.service.ListAudit(f.ctx, adminTok, activity.AuditFilter{ActivityID: act.ID, Limit: 100})
	if err != nil || len(auditPage.Events) < 6 {
		t.Fatalf("expected audited activity trail, got %d (%v)", len(auditPage.Events), err)
	}
}
