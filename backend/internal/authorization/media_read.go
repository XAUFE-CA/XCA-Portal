package authorization

import (
	"context"
	"errors"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/activity/domain"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/session"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/gallery"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/media"
	"github.com/jackc/pgx/v5"
)

// Both the binding and the viewer's current authority come from one snapshot, never from an upload receipt.
// 业务引用和当前查看权限取自同一快照，上传回执不授予读取权限。
func (s *Service) ImageObject(ctx context.Context, token, id string) (media.Object, error) {
	var out media.Object
	err := s.transaction(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
		var author, projectState, activityID, visibility, status string
		err := tx.QueryRow(ctx, `SELECT i.object_key,i.content_type,i.bytes,coalesce(p.author_id::text,''),
			CASE WHEN EXISTS (SELECT FROM gallery.projects live WHERE live.cover_source_id=p.id AND live.status='approved')
				THEN 'approved' ELSE coalesce(p.status,'') END,
			coalesce(a.id::text,''),coalesce(a.visibility,''),coalesce(a.status,'') FROM media.images i
			LEFT JOIN gallery.projects p ON i.purpose='gallery-thumbnail' AND p.thumbnail_image_id=i.id
			LEFT JOIN activities a ON i.purpose='activity-cover' AND a.cover_image_id=i.id
			WHERE i.id=$1 AND i.state='bound' AND (i.expires_at IS NULL OR i.expires_at>clock_timestamp())`, id).
			Scan(&out.Key, &out.Type, &out.Bytes, &author, &projectState, &activityID, &visibility, &status)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return ErrUnavailable
		}
		if projectState == "approved" || activityID != "" && domain.CanViewActivity(visibility, status, domain.Viewer{}) {
			return nil
		}
		digest, valid := session.Digest(token)
		if !valid {
			return ErrNotFound
		}
		actor, err := currentActor(ctx, tx, digest)
		if errors.Is(err, ErrUnauthenticated) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if author == actor.UserID {
			return nil
		}
		if projectState == "pending" {
			err := require(ctx, tx, actor, GalleryReview, Global())
			if errors.Is(err, ErrForbidden) {
				return ErrNotFound
			}
			return err
		}
		if activityID != "" {
			viewer, err := activityViewer(ctx, tx, actor.UserID, activityID, ActivityManage, true)
			if err != nil {
				return err
			}
			if domain.CanViewActivity(visibility, status, viewer.viewer()) {
				return nil
			}
		}
		return ErrNotFound
	})
	return committed(out, err)
}

// The immutable thumbnail can be opened before the moderation write takes its locks.
// 投稿封面不可替换，可在审核写入加锁前检查文件。
func (s *Service) PendingCover(ctx context.Context, token, id string) (media.Object, error) {
	if !session.ValidOperationID(id) {
		return media.Object{}, gallery.ErrInvalid
	}
	var out media.Object
	err := s.withRead(ctx, token, func(tx pgx.Tx, actor *session.Principal) error {
		if err := require(ctx, tx, actor, GalleryReview, Global()); err != nil {
			return err
		}
		var hasCover bool
		err := tx.QueryRow(ctx, `SELECT source.thumbnail_image_id IS NOT NULL, coalesce(i.object_key,''),coalesce(i.content_type,''),coalesce(i.bytes,0)
			FROM gallery.projects p JOIN gallery.projects source ON source.id=coalesce(p.cover_source_id,p.id)
			LEFT JOIN media.images i ON source.thumbnail_image_id=i.id AND i.state='bound' AND i.expires_at IS NULL
			WHERE p.id=$1 AND p.status='pending'`, id).Scan(&hasCover, &out.Key, &out.Type, &out.Bytes)
		if errors.Is(err, pgx.ErrNoRows) || err == nil && hasCover && out.Key == "" {
			return gallery.ErrConflict
		}
		return err
	})
	return committed(out, err)
}
