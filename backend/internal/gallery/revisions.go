package gallery

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

// Only the author operation writes this reserved audit reason, never a moderator's free text.
// 自主下架的审计标记由服务端写入，管理员填写的原因不得使用该前缀。
const authorMarker = "author_withdrawn:"

// Check successors after acquiring the lock: approval of a restoration leaves the base withdrawn.
// 恢复上架不修改原下架记录，因此加锁后须用新快照排除已有后继版本的记录。
func lockBase(ctx context.Context, tx pgx.Tx, id, author string) (root, source string, live bool, err error) {
	err = tx.QueryRow(ctx, `SELECT coalesce(root_id,id)::text,coalesce(cover_source_id,id)::text,status='approved'
		FROM gallery.projects WHERE id=$1 AND author_id=$2
		AND purge_at IS NULL AND purged_at IS NULL AND status IN ('approved','withdrawn') FOR UPDATE`, id, author).Scan(&root, &source, &live)
	if errors.Is(err, pgx.ErrNoRows) {
		err = ErrConflict
	}
	if err != nil || live {
		return
	}
	source = ""
	var eligible bool
	err = tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM gallery.projects p JOIN gallery.reviews r ON r.project_id=p.id
		WHERE p.id=$1 AND r.decision='withdrawn' AND r.reviewer_id=p.author_id AND r.reason=$2||p.id::text)
		AND NOT EXISTS (SELECT FROM gallery.projects WHERE revision_of=$1 AND status IN ('approved','withdrawn'))`,
		id, authorMarker).Scan(&eligible)
	if err == nil && !eligible {
		err = ErrConflict
	}
	return
}

func decide(ctx context.Context, tx pgx.Tx, user string, input Review, previous string) error {
	// A rejected candidate never owns its inherited cover; a withdrawal retires the live cover.
	// 退回修改只处理新上传的封面，下架则处理线上版本实际使用的封面。
	result, err := tx.Exec(ctx, `WITH changed AS (
		UPDATE gallery.projects SET status=$2 WHERE id=$1 AND status=$3
		RETURNING id,cover_source_id), retained AS (
		UPDATE media.images i SET expires_at=clock_timestamp()+
			CASE WHEN $2='rejected' OR $5=$6||c.id::text THEN interval '30 days' ELSE interval '7 days' END
		FROM changed c JOIN gallery.projects source ON source.id=CASE WHEN $2='withdrawn' THEN coalesce(c.cover_source_id,c.id) ELSE c.id END
		WHERE i.id=source.thumbnail_image_id AND i.state='bound' AND $2 IN ('withdrawn','rejected'))
		INSERT INTO gallery.reviews (project_id,reviewer_id,decision,reason)
		SELECT id,$4,$2,$5 FROM changed`, input.ProjectID, input.Decision, previous, user, input.Reason, authorMarker)
	if err != nil {
		return err
	}
	if result.RowsAffected() == 0 {
		return ErrConflict
	}
	return nil
}

func withdraw(ctx context.Context, tx pgx.Tx, user string, input Review) error {
	if err := decide(ctx, tx, user, input, "approved"); err != nil {
		return err
	}
	var id string
	err := tx.QueryRow(ctx, `SELECT id::text FROM gallery.projects WHERE revision_of=$1 AND status='pending'`, input.ProjectID).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	return decide(ctx, tx, user, Review{ProjectID: id, Decision: "rejected", Reason: "publication_withdrawn"}, "pending")
}

func replace(ctx context.Context, tx pgx.Tx, user, base, candidate string) error {
	_, err := tx.Exec(ctx, `WITH retired AS (
		UPDATE gallery.projects SET status='withdrawn' WHERE id=$1 RETURNING id,cover_source_id),
	logged AS (
		INSERT INTO gallery.reviews(project_id,reviewer_id,decision,reason)
		SELECT id,$2,'withdrawn','superseded' FROM retired),
	obsolete AS (
		UPDATE media.images i SET state='deleting',expires_at=NULL
		FROM retired r JOIN gallery.projects source ON source.id=coalesce(r.cover_source_id,r.id)
		WHERE i.id=source.thumbnail_image_id AND i.state='bound'
		AND EXISTS (SELECT FROM gallery.projects WHERE id=$3 AND thumbnail_image_id IS NOT NULL)
		RETURNING i.object_key)
	INSERT INTO media.deletions(object_key) SELECT object_key FROM obsolete`, base, user, candidate)
	return err
}
