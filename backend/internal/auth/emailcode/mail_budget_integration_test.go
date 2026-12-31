//go:build integration

package emailcode

import (
	"context"
	"errors"
	"fmt"
	"sync/atomic"
	"testing"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/mail"
)

func TestMailQuotaIsSeparateFromRequestAdmission(t *testing.T) {
	// Three eligible requests share a source; the fourth has an independent allowance.
	// 前三次可投递申请共用来源额度，第四次使用独立额度。
	ipv4 := []string{"192.0.2.42", "::ffff:192.0.2.42", "192.0.2.42", "192.0.2.43"}
	ipv6 := []string{"2001:db8::1", "2001:db8::2", "2001:db8::3", "2001:db8:0:1::1"}
	for _, tc := range []struct {
		label            string
		day, month, want int
		sources          []string
	}{
		{"daily", 1, 4, 1, ipv4},
		{"monthly", 4, 1, 1, ipv6},
		{"source daily", 4, 8, 3, ipv4},
		{"source monthly", 8, 4, 3, ipv6},
	} {
		t.Run(tc.label, func(t *testing.T) {
			t.Parallel()
			env := setupIntegration(t)
			env.cfg.OTPLimits.DailyMailBudget = tc.day
			env.cfg.OTPLimits.MonthlyMailBudget = tc.month
			env.cfg.DependencyTimeout = time.Second
			env.cfg.SMTPTimeout = time.Second
			var deliveries atomic.Int32
			sender := senderFunc(func(context.Context, mail.Message) error {
				deliveries.Add(1)
				return nil
			})
			svc, err := New(context.Background(), env.pool, env.cfg, sender, nil, 16)
			if err != nil {
				t.Fatal(err)
			}
			defer svc.Close()

			for i := range 4 {
				request(t, svc, fmt.Sprintf("guest-%d@example.invalid", i), "", tc.sources[0])
			}
			for i, ip := range tc.sources {
				email := testEmail(t)
				_, token := createInvitation(t, env, email, fmt.Sprintf("budget-%d", i))
				ch := request(t, svc, email, token, ip)
				if ch.RetryAfterSeconds != 60 {
					t.Fatalf("unexpected public cooldown: %+v", ch)
				}
			}
			poll(t, func() bool { return len(svc.slots) == 0 })
			if got := int(deliveries.Load()); got != tc.want {
				t.Fatalf("SMTP calls=%d, want %d", got, tc.want)
			}
			for scope, want := range map[string]int{RequestDailyScope: 8, MailDailyScope: tc.want, MailMonthlyScope: tc.want} {
				var count int
				err := env.pool.QueryRow(context.Background(), `SELECT count FROM auth_rate_limits WHERE scope = $1`, scope).Scan(&count)
				if err != nil || count != want {
					t.Fatalf("%s count=%d, want %d: %v", scope, count, want, err)
				}
			}
		})
	}
}

func TestSMTPFailureDoesNotRefundDeliveryReservation(t *testing.T) {
	env := setupIntegration(t)
	env.cfg.OTPLimits.DailyMailBudget = 1
	env.cfg.OTPLimits.MonthlyMailBudget = 1
	env.cfg.DependencyTimeout = 700 * time.Millisecond
	env.cfg.SMTPTimeout = 700 * time.Millisecond
	var calls atomic.Int32
	svc, err := New(context.Background(), env.pool, env.cfg, senderFunc(func(context.Context, mail.Message) error {
		calls.Add(1)
		return errors.New("sender did not confirm submission")
	}), nil, 4)
	if err != nil {
		t.Fatal(err)
	}
	defer svc.Close()
	for i := range 2 {
		email := testEmail(t)
		_, token := createInvitation(t, env, email, fmt.Sprintf("mail-uncertain-%d", i))
		request(t, svc, email, token, "192.0.2.50")
	}
	poll(t, func() bool { return len(svc.slots) == 0 })
	if got := calls.Load(); got != 1 {
		t.Fatalf("SMTP calls=%d after a failure, want 1", got)
	}
}
