package media

import (
	"context"
	"errors"
	"log/slog"

	"github.com/jackc/pgx/v5"
)

var ErrCapacity = errors.New("media storage unavailable")

type Capacity struct {
	BudgetBytes, MinFreeBytes, MinFreeInodes int64
}

func (c Capacity) admit(ctx context.Context, used, pending, available, inodes int64) error {
	remaining := c.BudgetBytes - used
	free := available - (pending+1)*MaxBytes
	low := free < c.MinFreeBytes || inodes >= 0 && inodes-pending-1 < c.MinFreeInodes || remaining < MaxBytes
	if low || remaining < c.BudgetBytes/5 || free < 2*c.MinFreeBytes || inodes >= 0 && inodes-pending < 2*c.MinFreeInodes {
		slog.WarnContext(ctx, "media capacity pressure", "used_bytes", used, "free_bytes", available, "free_inodes", inodes, "reject", low)
	}
	if low {
		return ErrCapacity
	}
	return nil
}

// Serialize new reservations across quota windows and count unfinished writes at their maximum size.
// 跨配额窗口串行预占，尚未完成的写入按成品上限计费。
func (c Capacity) reserve(ctx context.Context, tx pgx.Tx, v Volume) error {
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(182736, 21)"); err != nil {
		return err
	}
	var used, pending int64
	err := tx.QueryRow(ctx, `SELECT coalesce(sum(coalesce(bytes,$1::int)),0),count(*) FILTER (WHERE bytes IS NULL)
 FROM media.images WHERE state <> 'deleted'`, MaxBytes).Scan(&used, &pending)
	if err != nil {
		return err
	}
	free, inodes, err := freeSpace(string(v))
	if err != nil {
		return ErrCapacity
	}
	return c.admit(ctx, used, pending, free, inodes)
}
