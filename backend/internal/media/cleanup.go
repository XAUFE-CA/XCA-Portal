package media

import (
	"context"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// An uncertain commit may have succeeded. Never unlink a file that has reached ready or bound.
// 提交响应丢失时事务可能已成功，不能直接删除已就绪或已绑定的图片。
func Discard(ctx context.Context, pool *pgxpool.Pool, id string) error {
	_, err := pool.Exec(ctx, `WITH queued AS (
		UPDATE media.images SET state='deleting',expires_at=NULL WHERE id=$1 AND state='processing' RETURNING object_key)
		INSERT INTO media.deletions(object_key) SELECT object_key FROM queued`, id)
	return err
}

// Only final moderation decisions expire a bound image. A concurrent bind must still see ready.
// 绑定图片仅在退回或下架后到期，绑定与清理通过同一行的状态互斥。
const expire = `WITH due AS (
	SELECT i.id FROM media.images i WHERE i.expires_at<=statement_timestamp()
	AND (i.state IN ('processing','ready') OR (i.state='bound' AND EXISTS (
		SELECT FROM gallery.projects p WHERE p.thumbnail_image_id=i.id AND p.status IN ('rejected','withdrawn'))))
	ORDER BY i.expires_at LIMIT 100 FOR UPDATE OF i SKIP LOCKED
), queued AS (
	UPDATE media.images i SET state='deleting',expires_at=NULL FROM due WHERE i.id=due.id RETURNING i.object_key)
INSERT INTO media.deletions(object_key) SELECT object_key FROM queued`

func (v Volume) Cleanup(ctx context.Context, pool *pgxpool.Pool) error {
	if _, err := pool.Exec(ctx, expire); err != nil {
		return err
	}
	if _, err := pool.Exec(ctx, `DELETE FROM media.quotas WHERE window_start<=statement_timestamp()-interval '20 minutes'`); err != nil {
		return err
	}
	rows, err := pool.Query(ctx, `WITH due AS (
		SELECT object_key FROM media.deletions WHERE next_attempt_at<=statement_timestamp()
		ORDER BY next_attempt_at LIMIT 100 FOR UPDATE SKIP LOCKED)
		UPDATE media.deletions d SET attempts=attempts+1,
		next_attempt_at=clock_timestamp()+interval '1 minute'*(1<<least(attempts,6))
		FROM due WHERE d.object_key=due.object_key RETURNING d.object_key`)
	if err != nil {
		return err
	}
	keys, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return err
	}
	failed := 0
	for _, key := range keys {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err := v.remove(key); err != nil {
			failed++
			continue
		}
		_, err = pool.Exec(ctx, `WITH removed AS (
			UPDATE media.images SET state='deleted' WHERE object_key=$1 AND state='deleting' RETURNING object_key)
			DELETE FROM media.deletions d USING removed WHERE d.object_key=removed.object_key`, key)
		if err != nil {
			return err
		}
	}
	if failed > 0 || len(keys) == 100 {
		slog.WarnContext(ctx, "media deletion backlog", "batch", len(keys), "failed", failed)
	}
	return nil
}

func (v Volume) Maintain(ctx context.Context, pool *pgxpool.Pool, timeout time.Duration) {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	var nextScan time.Time
	for {
		work, cancel := context.WithTimeout(ctx, timeout)
		err := v.Cleanup(work, pool)
		cancel()
		if err != nil && ctx.Err() == nil {
			slog.WarnContext(ctx, "media cleanup failed")
		}
		if time.Now().After(nextScan) && ctx.Err() == nil {
			if err := v.Reconcile(ctx, pool, timeout); err != nil && ctx.Err() == nil {
				slog.WarnContext(ctx, "media reconciliation failed")
			} else {
				nextScan = time.Now().Add(time.Hour)
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
