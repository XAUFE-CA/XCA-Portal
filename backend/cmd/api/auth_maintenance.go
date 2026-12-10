package main

import (
	"context"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

const authMaintenanceInterval = 5 * time.Minute

// maintainAuth bounds expiry cleanup work and reports only aggregate quota usage.
// maintainAuth 限制过期记录清理的工作量，并仅记录汇总额度。
func maintainAuth(ctx context.Context, pool *pgxpool.Pool, timeout time.Duration, budget int, logger *slog.Logger) {
	ticker := time.NewTicker(authMaintenanceInterval)
	defer ticker.Stop()
	for {
		if ctx.Err() != nil {
			return
		}
		authMaintenanceOnce(ctx, pool, timeout, budget, logger)
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func authMaintenanceOnce(parent context.Context, pool *pgxpool.Pool, timeout time.Duration, budget int, logger *slog.Logger) {
	ctx, cancel := context.WithTimeout(parent, timeout)
	defer cancel()
	const cleanup = `
  WITH rate_limits AS (
   DELETE FROM auth_rate_limits WHERE (scope, subject_digest, window_start) IN (
    SELECT scope, subject_digest, window_start FROM auth_rate_limits WHERE expires_at <= statement_timestamp()
    ORDER BY expires_at LIMIT 1000 FOR UPDATE SKIP LOCKED)
  ), email AS (
   DELETE FROM email_challenges WHERE flow_id IN (SELECT flow_id FROM email_challenges
    WHERE expires_at <= statement_timestamp() ORDER BY expires_at LIMIT 1000 FOR UPDATE SKIP LOCKED)
  ), passkeys AS (
   DELETE FROM passkey_challenges WHERE flow_id IN (SELECT flow_id FROM passkey_challenges
    WHERE expires_at <= statement_timestamp() ORDER BY expires_at LIMIT 1000 FOR UPDATE SKIP LOCKED)
  )
  DELETE FROM passkey_step_up WHERE flow_id IN (SELECT flow_id FROM passkey_step_up
   WHERE expires_at <= statement_timestamp() ORDER BY expires_at LIMIT 1000 FOR UPDATE SKIP LOCKED)
 `
	if _, err := pool.Exec(ctx, cleanup); err != nil {
		if parent.Err() == nil {
			logger.Warn("auth expiry cleanup failed")
		}
	}
	var admitted int
	if err := pool.QueryRow(ctx, `SELECT COALESCE(sum(count), 0) FROM auth_rate_limits
  WHERE scope = 'otp_daily' AND window_start = date_trunc('day', statement_timestamp(), 'UTC')`).Scan(&admitted); err != nil {
		if parent.Err() == nil {
			logger.Warn("mail quota sampling failed")
		}
		return
	}
	level := slog.LevelInfo
	if admitted*5 >= budget*4 {
		level = slog.LevelWarn
	}
	logger.Log(ctx, level, "mail admission quota", "admitted", admitted, "daily_budget", budget)
}
