package gallery

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func AuthorActionInTx(ctx context.Context, tx pgx.Tx, user string, input Review) error {
	id, action := input.ProjectID, input.Decision
	if action == "purge" {
		return purgeProject(ctx, tx, user, id, input.ConfirmationName)
	}
	var status string
	err := tx.QueryRow(ctx, `SELECT id::text,status FROM gallery.projects WHERE id=$1 AND author_id=$2
		AND purged_at IS NULL FOR UPDATE`, id, user).Scan(&id, &status)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrConflict
	}
	if err != nil {
		return err
	}
	switch action {
	case "author_withdrawn":
		return withdraw(ctx, tx, user, Review{ProjectID: id, Decision: "withdrawn", Reason: authorMarker + id})
	case "cancel_submission":
		err = decide(ctx, tx, user, Review{ProjectID: id, Decision: "rejected", Reason: "author_cancelled"}, "pending")
	case "trash", "restore":
		if status != "withdrawn" && status != "rejected" {
			return ErrConflict
		}
		err = changeTrash(ctx, tx, id, action == "restore")
	default:
		return ErrInvalid
	}
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `INSERT INTO gallery.author_actions(project_id,author_id,action) VALUES($1,$2,$3)`, id, user, action)
	return err
}

// A rejected revision borrowing a cover must never change the live image's expiry.
// 退回的修改稿只能延长自己上传的图片期限，不能改变借用的线上封面。
func changeTrash(ctx context.Context, tx pgx.Tx, id string, restore bool) error {
	tag, err := tx.Exec(ctx, `WITH changed AS (
		UPDATE gallery.projects p SET purge_at=CASE WHEN NOT $2 THEN statement_timestamp()+interval '30 days' END
		WHERE p.id=$1 AND (CASE WHEN $2 THEN p.purge_at>statement_timestamp() ELSE p.purge_at IS NULL END)
		AND (p.status='rejected' OR EXISTS (SELECT FROM gallery.reviews r WHERE r.project_id=p.id
			AND r.decision='withdrawn' AND r.reviewer_id=p.author_id AND r.reason=$3||p.id::text))
		AND NOT EXISTS (SELECT FROM gallery.projects child WHERE child.revision_of=p.id AND child.status<>'rejected')
		RETURNING p.id,p.status,p.cover_source_id), retained AS (
		UPDATE media.images i SET expires_at=statement_timestamp()+interval '30 days'
		FROM changed c JOIN gallery.projects source ON source.id=CASE WHEN c.status='withdrawn' THEN coalesce(c.cover_source_id,c.id) ELSE c.id END
		WHERE i.id=source.thumbnail_image_id AND i.state='bound' AND i.expires_at>statement_timestamp())
	SELECT id FROM changed`, id, restore, authorMarker)
	if err == nil && tag.RowsAffected() == 0 {
		return ErrConflict
	}
	return err
}

// The purge function locks and checks the exact Trash entry. Use its returned IDs to
// distinguish cleared versions from other references in this statement's snapshot.
// 清理函数锁定并校验回收站记录。同一语句的快照仍含旧版本，须按返回的编号排除本次清除的引用。
func purgeProject(ctx context.Context, tx pgx.Tx, user, id, name string) error {
	if name == "" || !validText(name, 60) {
		return ErrInvalid
	}
	tag, err := tx.Exec(ctx, `WITH cleared AS MATERIALIZED (
		SELECT id FROM gallery.purge_project($1,$2,$3) AS removed(id)
	)`+queueClearedCovers+`
	INSERT INTO gallery.author_actions(project_id,author_id,action)
	SELECT $1,$2,'purge' WHERE EXISTS (SELECT FROM cleared WHERE id=$1)`, id, user, name)
	if err == nil && tag.RowsAffected() == 0 {
		return ErrConflict
	}
	return err
}

const queueClearedCovers = `, sources AS (
		SELECT coalesce(p.cover_source_id,p.id) AS id FROM gallery.projects p JOIN cleared USING (id)
	), obsolete AS (
		UPDATE media.images i SET state='deleting',expires_at=NULL
		FROM gallery.projects source JOIN sources s ON s.id=source.id
		WHERE i.id=source.thumbnail_image_id AND i.state='bound' AND i.owner_id=source.author_id AND i.purpose='gallery-thumbnail'
		AND (source.purged_at IS NOT NULL OR source.id IN (SELECT id FROM cleared))
		AND NOT EXISTS (SELECT FROM gallery.projects other WHERE other.cover_source_id=source.id
			AND other.purged_at IS NULL AND other.id NOT IN (SELECT id FROM cleared))
		RETURNING i.object_key
	), queued AS (
		INSERT INTO media.deletions(object_key) SELECT object_key FROM obsolete
	)`

// Text-only installations must purge expired submissions even without a media volume.
// 未启用图片存储时也必须清除到期的作品内容。
func MaintainTrash(ctx context.Context, pool *pgxpool.Pool, timeout time.Duration) {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		work, cancel := context.WithTimeout(ctx, timeout)
		_, err := pool.Exec(work, `SELECT gallery.purge_trash()`)
		cancel()
		if err != nil && ctx.Err() == nil {
			slog.WarnContext(ctx, "gallery trash cleanup failed")
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
