package media

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

var ErrConflict = errors.New("image state conflict")

type Image struct {
	ImageID     string `json:"image_id"`
	URL         string `json:"url"`
	Width       int    `json:"width"`
	Height      int    `json:"height"`
	ContentType string `json:"content_type"`
}

// ImageSQL takes a fixed, qualified column name from a business query, never a client value.
// ImageSQL 仅接收业务查询中固定的带表名列，不接收客户端输入。
func ImageSQL(column string) string {
	return `(SELECT jsonb_build_object('image_id',mi.id,'url','/api/v1/media/images/' || mi.id::text,
		'width',mi.width,'height',mi.height,'content_type',mi.content_type)
		FROM media.images mi WHERE mi.id=` + column + ` AND mi.state='bound'
		AND (mi.expires_at IS NULL OR mi.expires_at > statement_timestamp()))`
}

// Bind runs after the business locks and consumes exactly one unexpired upload.
// Bind 在取得业务锁后执行，每次只绑定一张仍在有效期内的图片。
func Bind(ctx context.Context, tx pgx.Tx, owner, imageID, purpose, target string) error {
	tag, err := tx.Exec(ctx, `UPDATE media.images SET state='bound', expires_at=NULL
		WHERE id=$1 AND owner_id=$2 AND purpose=$3 AND target_activity_id IS NOT DISTINCT FROM NULLIF($4,'')::uuid
		AND state='ready' AND expires_at>clock_timestamp()`, imageID, owner, purpose, target)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return ErrConflict
	}
	return nil
}

func Detach(ctx context.Context, tx pgx.Tx, imageID string) error {
	tag, err := tx.Exec(ctx, `WITH old AS (
		UPDATE media.images SET state='deleting',expires_at=NULL WHERE id=$1 AND state='bound' AND purpose='activity-cover'
		RETURNING object_key)
		INSERT INTO media.deletions(object_key) SELECT object_key FROM old`, imageID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return ErrConflict
	}
	return nil
}
