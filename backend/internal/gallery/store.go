package gallery

import (
	"context"
	"errors"
	"strings"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/session"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/media"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// SubmitInTx uses the active member locked by the caller.
// SubmitInTx 使用调用方已锁定并核实的在籍成员身份。
func SubmitInTx(ctx context.Context, tx pgx.Tx, user string, input Submission) (string, error) {
	imageID := input.ThumbnailImageID
	if !session.ValidOperationID(input.RequestID) || input.Project.validate() != nil ||
		imageID != "" && (!session.ValidOperationID(imageID) || input.Project.Thumbnail != "") {
		return "", ErrInvalid
	}
	// An identical replay must succeed even after the upload has been consumed.
	// 同一投稿重放时，即使图片已绑定也要返回原作品编号。
	existing := func() (string, error) {
		var id string
		var same bool
		err := tx.QueryRow(ctx, `SELECT id::text,content=$3::jsonb AND thumbnail_image_id IS NOT DISTINCT FROM NULLIF($4,'')::uuid
			FROM gallery.projects WHERE author_id=$1 AND request_id=$2`, user, input.RequestID, input.Project, imageID).Scan(&id, &same)
		if errors.Is(err, pgx.ErrNoRows) {
			return "", nil
		}
		if err == nil && !same {
			return "", ErrConflict
		}
		return id, err
	}
	if input.Project.Thumbnail != "" {
		if id, err := existing(); err != nil || id != "" {
			return id, err
		}
		return "", ErrInvalid
	}
	if imageID != "" {
		if id, err := existing(); err != nil || id != "" {
			return id, err
		}
		if err := media.Bind(ctx, tx, user, imageID, media.Gallery, ""); err != nil {
			if !errors.Is(err, media.ErrConflict) {
				return "", err
			}
			if id, err := existing(); err != nil || id != "" {
				return id, err
			}
			return "", ErrConflict
		}
	}
	var id string
	err := tx.QueryRow(ctx, `INSERT INTO gallery.projects (author_id,request_id,content,thumbnail_image_id)
		VALUES ($1,$2,$3::jsonb,NULLIF($4,'')::uuid)
		ON CONFLICT (author_id,request_id) DO NOTHING RETURNING id::text`, user, input.RequestID, input.Project, imageID).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return existing()
	}
	return id, err
}

func ReviewInTx(ctx context.Context, tx pgx.Tx, user string, input Review) error {
	input.Reason = strings.TrimSpace(input.Reason)
	if !session.ValidOperationID(input.ProjectID) || !validText(input.Reason, 500) {
		return ErrInvalid
	}
	previous := "pending"
	switch input.Decision {
	case "approved":
		input.Reason = ""
	case "withdrawn":
		previous = "approved"
	case "rejected":
	default:
		return ErrInvalid
	}
	if input.Decision != "approved" && input.Reason == "" {
		return ErrInvalid
	}
	// One statement commits the status change and its audit record together.
	// 状态变更和审核记录在同一条语句中提交。
	result, err := tx.Exec(ctx, `WITH changed AS (
 UPDATE gallery.projects SET status=$2 WHERE id=$1 AND status=$3
 RETURNING id,thumbnail_image_id), retained AS (
 UPDATE media.images SET expires_at=clock_timestamp()+interval '7 days'
 FROM changed WHERE media.images.id=changed.thumbnail_image_id AND state='bound' AND $2 IN ('withdrawn','rejected'))
 INSERT INTO gallery.reviews (project_id,reviewer_id,decision,reason)
 SELECT id,$4,$2,$5 FROM changed`, input.ProjectID, input.Decision, previous, user, input.Reason)
	if err != nil {
		return err
	}
	if result.RowsAffected() == 0 {
		return ErrConflict
	}
	return nil
}

var projectColumns = `SELECT p.id::text,p.content,p.status,p.submitted_at,` + media.ImageSQL("p.thumbnail_image_id") + `,`

func Published(ctx context.Context, pool *pgxpool.Pool) ([]Project, error) {
	return list(pool.Query(ctx, projectColumns+`'' FROM gallery.projects p
 WHERE status='approved' ORDER BY submitted_at DESC,id`))
}

func MineInTx(ctx context.Context, tx pgx.Tx, user string) ([]Project, error) {
	return list(tx.Query(ctx, projectColumns+`coalesce(r.reason,'')
 FROM gallery.projects p LEFT JOIN gallery.reviews r ON r.project_id=p.id AND r.decision=p.status
 WHERE p.author_id=$1 ORDER BY p.submitted_at DESC,p.id`, user))
}

func PendingInTx(ctx context.Context, tx pgx.Tx) ([]Project, error) {
	return list(tx.Query(ctx, projectColumns+`'' FROM gallery.projects p
 WHERE status='pending' ORDER BY submitted_at,id`))
}

func list(rows pgx.Rows, err error) ([]Project, error) {
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (Project, error) {
		var p Project
		err := row.Scan(&p.ID, &p.Content, &p.Status, &p.SubmittedAt, &p.ThumbnailImage, &p.Reason)
		return p, err
	})
}
