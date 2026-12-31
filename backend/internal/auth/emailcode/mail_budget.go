package emailcode

import (
	"context"
	"time"
)

const (
	MailDailyScope   = "otp_mail_daily"
	MailMonthlyScope = "otp_mail_monthly"
)

func (s *Service) admitDelivery(parent context.Context, flow string, ipDigest []byte) bool {
	ctx, cancel := context.WithTimeout(parent, s.confirmationTimeout)
	defer cancel()
	allowed, err := s.reserveDelivery(ctx, flow, ipDigest)
	if err != nil && s.logger != nil && parent.Err() == nil {
		s.logger.Warn("mail quota reservation failed")
	}
	return err == nil && allowed
}

// reserveDelivery charges source and global quotas atomically before calling the provider.
// reserveDelivery 调用邮件服务商前在同一事务中预占来源和全站额度。
func (s *Service) reserveDelivery(ctx context.Context, flow string, ipDigest []byte) (bool, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(context.Background())
	var now time.Time
	var active bool
	if err := tx.QueryRow(ctx, `SELECT statement_timestamp(), EXISTS (
    SELECT 1 FROM email_challenges WHERE flow_id = $1 AND used_at IS NULL AND expires_at > statement_timestamp()
    AND (user_id IS NOT NULL OR invitation_id IS NOT NULL)
 )`, flow).Scan(&now, &active); err != nil || !active {
		return false, err
	}
	now = now.UTC()
	day := now.Truncate(24 * time.Hour)
	month := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
	zero := make([]byte, 32)

	// Carry the legacy daily count as a conservative bound only until the UTC day ends.
	// 仅在升级当天沿用旧计数作为保守上界。
	var legacy int
	if err := tx.QueryRow(ctx, `SELECT COALESCE((SELECT count FROM auth_rate_limits
   WHERE scope = 'otp_daily' AND subject_digest = $1 AND window_start = $2), 0)`, zero, day).Scan(&legacy); err != nil {
		return false, err
	}
	// Reserve at least half of each budget for other sources unless only one send is configured.
	// 每个窗口至少为其他来源留出一半额度，单封额度仍可使用。
	tomorrow, nextMonth := day.Add(24*time.Hour), month.AddDate(0, 1, 0)
	for _, limit := range []struct {
		scope        string
		digest       []byte
		start, until time.Time
		cap          int
	}{
		{"otp_mail_ip_daily", ipDigest, day, tomorrow, max(1, s.limits.DailyMailBudget/2)},
		{"otp_mail_ip_monthly", ipDigest, month, nextMonth, max(1, s.limits.MonthlyMailBudget/2)},
		{MailDailyScope, zero, day, tomorrow, s.limits.DailyMailBudget - legacy},
		{MailMonthlyScope, zero, month, nextMonth, s.limits.MonthlyMailBudget},
	} {
		if limit.cap <= 0 {
			return false, nil
		}
		tag, err := tx.Exec(ctx, `INSERT INTO auth_rate_limits(scope, subject_digest, window_start, expires_at, count)
   VALUES ($1, $2, $3, $4, 1)
   ON CONFLICT (scope, subject_digest, window_start) DO UPDATE SET count = auth_rate_limits.count + 1
   WHERE auth_rate_limits.count < $5`, limit.scope, limit.digest, limit.start, limit.until, limit.cap)
		if err != nil {
			return false, err
		}
		if tag.RowsAffected() == 0 {
			return false, nil
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return false, err
	}
	return true, nil
}
