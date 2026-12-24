package media

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// A stalled writer can finish after a deletion worker saw no file. Only tombstones prove
// ownership. Unknown files (for example, from a mismatched restore) require manual review.
// 写入可能晚于删除任务对文件的检查。只有已删除记录能确认归属，未知文件需人工核对。
const reconcile = `WITH found AS (
	SELECT i.id,i.state FROM unnest($1::text[]) AS f(name) LEFT JOIN media.images i ON i.object_key=f.name
), late AS (
	UPDATE media.images i SET state='deleting' FROM found f
	WHERE i.id=f.id AND f.state='deleted' AND i.state='deleted' RETURNING i.object_key
), queued AS (
	INSERT INTO media.deletions(object_key) SELECT object_key FROM late RETURNING object_key
) SELECT (SELECT count(*) FROM queued), (SELECT count(*) FROM found WHERE id IS NULL)`

// Reconcile scans the private volume in bounded pages without holding a database connection while reading it.
// Reconcile 分批核查私有卷，读取目录期间不占用数据库连接。
func (v Volume) Reconcile(ctx context.Context, pool *pgxpool.Pool, timeout time.Duration) error {
	dir, err := os.Open(string(v))
	if err != nil {
		return err
	}
	defer dir.Close()
	var late, unknown int64
	for {
		names, err := dir.Readdirnames(256)
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return err
		}
		var queued, unowned int64
		work, cancel := context.WithTimeout(ctx, timeout)
		err = pool.QueryRow(work, reconcile, names).Scan(&queued, &unowned)
		cancel()
		if err != nil {
			return err
		}
		late += queued
		unknown += unowned
	}
	if late != 0 || unknown != 0 {
		slog.WarnContext(ctx, "media volume mismatch", "requeued", late, "unknown", unknown)
	}
	return nil
}
