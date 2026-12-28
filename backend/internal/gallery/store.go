package gallery

import (
	"context"
	"errors"
	"strings"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/session"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/media"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/publicname"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// SubmitInTx uses the active member locked by the caller.
// SubmitInTx 使用调用方已锁定并核实的在籍成员身份。
func SubmitInTx(ctx context.Context, tx pgx.Tx, user string, input Submission) (string, error) {
	imageID := input.ThumbnailImageID
	if !session.ValidOperationID(input.RequestID) || input.Project.validate() != nil ||
		input.RevisionOf != "" && !session.ValidOperationID(input.RevisionOf) ||
		imageID != "" && (!session.ValidOperationID(imageID) || input.Project.Thumbnail != "") {
		return "", ErrInvalid
	}
	// An identical replay must succeed even after the upload has been consumed.
	// 同一投稿重放时，即使图片已绑定也要返回原作品编号。
	existing := func() (string, error) {
		var id string
		var same bool
		err := tx.QueryRow(ctx, `SELECT id::text,content=$3::jsonb AND thumbnail_image_id IS NOT DISTINCT FROM NULLIF($4,'')::uuid
			AND revision_of IS NOT DISTINCT FROM NULLIF($5,'')::uuid
			FROM gallery.projects WHERE author_id=$1 AND request_id=$2`, user, input.RequestID, input.Project, imageID, input.RevisionOf).Scan(&id, &same)
		if errors.Is(err, pgx.ErrNoRows) {
			return "", nil
		}
		if err == nil && !same {
			return "", ErrConflict
		}
		return id, err
	}
	// Historical credits and static covers may be replayed, never added to a new version.
	// 旧署名和静态封面只允许原样重放，不能用于新投稿或修改稿。
	replayOnly := input.Project.Thumbnail != "" || !authorHandle.MatchString(input.Project.Author)
	var root, source string
	if replayOnly || imageID != "" || input.RevisionOf != "" {
		if id, err := existing(); err != nil || id != "" {
			return id, err
		}
		if replayOnly {
			return "", ErrInvalid
		}
	}
	if input.RevisionOf != "" {
		var err error
		root, source, _, err = lockBase(ctx, tx, input.RevisionOf, user)
		if err != nil {
			return "", err
		}
	}
	if imageID != "" {
		source = ""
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
	err := tx.QueryRow(ctx, `INSERT INTO gallery.projects (author_id,request_id,content,thumbnail_image_id,revision_of,root_id,cover_source_id)
		VALUES ($1,$2,$3::jsonb,NULLIF($4,'')::uuid,NULLIF($5,'')::uuid,NULLIF($6,'')::uuid,NULLIF($7,'')::uuid)
		ON CONFLICT DO NOTHING RETURNING id::text`, user, input.RequestID, input.Project, imageID, input.RevisionOf, root, source).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		if prior, lookupErr := existing(); lookupErr != nil || prior != "" {
			return prior, lookupErr
		}
		return "", ErrConflict
	}
	return id, err
}

func ReviewInTx(ctx context.Context, tx pgx.Tx, user string, input Review) error {
	input.Reason = strings.TrimSpace(input.Reason)
	if !session.ValidOperationID(input.ProjectID) || !validText(input.Reason, 500) {
		return ErrInvalid
	}
	switch input.Decision {
	case "approved":
		input.Reason = ""
	case "withdrawn":
		if strings.HasPrefix(input.Reason, authorMarker) || input.Reason == "superseded" {
			return ErrInvalid
		}
	case "rejected":
		if input.Reason == "publication_withdrawn" {
			return ErrInvalid
		}
	default:
		return ErrInvalid
	}
	if input.Decision != "approved" && (input.Reason == "" || input.Reason == "author_cancelled") {
		return ErrInvalid
	}
	// Lock the published version before its candidate, including when withdrawing both.
	// 审核与下架均先锁定线上版本，再处理待审修改。
	if input.Decision == "withdrawn" {
		return withdraw(ctx, tx, user, input)
	}
	var base, author string
	err := tx.QueryRow(ctx, `SELECT coalesce(revision_of::text,''),author_id::text FROM gallery.projects
		WHERE id=$1 AND status='pending'`, input.ProjectID).Scan(&base, &author)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrConflict
	}
	if err != nil {
		return err
	}
	var live bool
	if base != "" {
		if _, _, live, err = lockBase(ctx, tx, base, author); err != nil {
			return err
		}
	}
	if err := decide(ctx, tx, user, input, "pending"); err != nil {
		return err
	}
	if live && input.Decision == "approved" {
		return replace(ctx, tx, user, base, input.ProjectID)
	}
	return nil
}

const projectFrom = ` FROM gallery.projects p JOIN gallery.projects source ON source.id=coalesce(p.cover_source_id,p.id) `

func snapshotSQL(row, source string) string {
	return row + `.content || CASE WHEN ` + source + `.content ? 'thumbnail' THEN jsonb_build_object('thumbnail',` +
		source + `.content->'thumbnail') ELSE '{}'::jsonb END`
}

var projectColumns = snapshotSQL("p", "source") + `,p.status,p.submitted_at,` + media.ImageSQL("source.thumbnail_image_id") + `,`

func Published(ctx context.Context, pool *pgxpool.Pool) ([]Project, error) {
	projects, err := list(pool.Query(ctx, `SELECT coalesce(p.root_id,p.id)::text,`+projectColumns+`'','',
		CASE WHEN p.root_id IS NULL THEN '' ELSE p.id::text END,NULL::jsonb,false,NULL::timestamptz,false`+projectFrom+`
 WHERE p.status='approved' ORDER BY p.submitted_at DESC,p.id`))
	if err != nil || len(projects) == 0 {
		return projects, err
	}
	var text publicname.Text
	var oldCredits []string
	for i := range projects {
		c := &projects[i].Content
		if !authorHandle.MatchString(c.Author) {
			oldCredits = append(oldCredits, c.Author)
		}
		text.Plain = append(text.Plain, &c.Author, &c.Name, &c.Description, &c.Version, &c.Minimum, &c.Recommended, &c.Changelog)
		for j := range c.Tags {
			text.Plain = append(text.Plain, &c.Tags[j])
		}
		text.Links = append(text.Links, &c.Preview.URL, &c.Repository)
	}
	rows, err := pool.Query(ctx, `WITH names AS (
		SELECT real_name AS name FROM account_profiles JOIN memberships USING (user_id)
		UNION ALL SELECT unnest($1::text[])
	)
	SELECT name FROM names WHERE char_length(name) > 1 AND strpos($2, name) > 0
	GROUP BY name ORDER BY length(name) DESC`, oldCredits, text.Sample())
	if err != nil {
		return nil, err
	}
	names, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return nil, err
	}
	text.Redact(names)
	for i := range projects {
		if !authorHandle.MatchString(projects[i].Author) {
			// Never link a legacy credit to the submitter's account.
			// 不用投稿人的账户信息替换旧署名。
			projects[i].Author = "XCA member"
		}
	}
	return projects, nil
}

func MineInTx(ctx context.Context, tx pgx.Tx, user string) ([]Project, error) {
	return list(tx.Query(ctx, `SELECT p.id::text,`+projectColumns+`coalesce(r.reason,''),coalesce(p.revision_of::text,''),'',NULL::jsonb,
		coalesce(r.decision='withdrawn' AND r.reviewer_id=p.author_id AND r.reason=$2||p.id::text,false),p.purge_at,
		EXISTS (SELECT FROM gallery.projects child WHERE child.revision_of=p.id AND child.status IN ('approved','withdrawn'))`+projectFrom+`
 LEFT JOIN gallery.reviews r ON r.project_id=p.id AND r.decision=p.status
 WHERE p.author_id=$1 AND p.purged_at IS NULL AND (p.purge_at IS NULL OR p.purge_at>statement_timestamp())
 ORDER BY p.submitted_at DESC,p.id`, user, authorMarker))
}

func PendingInTx(ctx context.Context, tx pgx.Tx) ([]Project, error) {
	return list(tx.Query(ctx, `SELECT p.id::text,`+projectColumns+`'',coalesce(p.revision_of::text,''),'',
		CASE WHEN base.status='withdrawn' THEN base.content - 'thumbnail'
			WHEN base.id IS NOT NULL THEN `+snapshotSQL("base", "original")+` ||
			jsonb_build_object('thumbnailImage',`+media.ImageSQL("original.thumbnail_image_id")+`) END,false,NULL::timestamptz,false`+projectFrom+`
 LEFT JOIN gallery.projects base ON base.id=p.revision_of
 LEFT JOIN gallery.projects original ON original.id=coalesce(base.cover_source_id,base.id)
 WHERE p.status='pending' ORDER BY p.submitted_at,p.id`))
}

func list(rows pgx.Rows, err error) ([]Project, error) {
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (Project, error) {
		var p Project
		err := row.Scan(&p.ID, &p.Content, &p.Status, &p.SubmittedAt, &p.ThumbnailImage, &p.Reason,
			&p.RevisionOf, &p.PublicationID, &p.Previous, &p.AuthorWithdrawn, &p.PurgeAt, &p.Replaced)
		if p.AuthorWithdrawn {
			p.Reason = ""
		}
		return p, err
	})
}
