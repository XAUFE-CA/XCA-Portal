package gallery

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

type PurgeCandidate struct {
	ID          string    `json:"id"`
	Name        string    `json:"name"`
	Author      string    `json:"author"`
	Version     string    `json:"version"`
	SubmittedAt time.Time `json:"submittedAt"`
}

// A superseded revision also has status withdrawn. Never use it as a deletion target.
// 被替换的历史版本同样标记为下架，不能作为管理员删除目标。
const purgeable = `p.status='withdrawn' AND p.purged_at IS NULL
	AND (p.purge_at IS NULL OR p.purge_at>statement_timestamp())
	AND NOT EXISTS (SELECT FROM gallery.projects child WHERE child.revision_of=p.id AND child.status<>'rejected')`

func PurgeCandidates(ctx context.Context, tx pgx.Tx) ([]PurgeCandidate, error) {
	rows, err := tx.Query(ctx, `SELECT p.id::text,p.content->>'name',p.content->>'author',p.content->>'version',p.submitted_at
		FROM gallery.projects p WHERE `+purgeable+` ORDER BY p.submitted_at DESC,p.id`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[PurgeCandidate])
}

func CheckPurgeTarget(ctx context.Context, tx pgx.Tx, id, name string) error {
	if name == "" || !validText(name, 60) {
		return ErrInvalid
	}
	var eligible bool
	err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM gallery.projects p WHERE p.id=$1
		AND p.content->'name'=to_jsonb($2::text) AND `+purgeable+`)`, id, name).Scan(&eligible)
	if err == nil && !eligible {
		return ErrConflict
	}
	return err
}

func AdminPurgeInTx(ctx context.Context, tx pgx.Tx, actor, id, name, reason string) error {
	// Lock before taking the successor snapshot: an author may be resubmitting this version.
	// 先锁定原版本，再用新快照检查后继记录，避免与作者重新送审并发。
	if _, err := tx.Exec(ctx, `SELECT id FROM gallery.projects WHERE id=$1 FOR UPDATE`, id); err != nil {
		return err
	}
	tag, err := tx.Exec(ctx, `WITH cleared AS MATERIALIZED (
		SELECT id FROM gallery.admin_purge_project($1,$2) AS removed(id)
	)`+queueClearedCovers+`
	INSERT INTO gallery.admin_purges(project_id,actor_id,reason)
	SELECT $1,$3,$4 WHERE EXISTS (SELECT FROM cleared WHERE id=$1)`, id, name, actor, reason)
	if err == nil && tag.RowsAffected() == 0 {
		return ErrConflict
	}
	return err
}
