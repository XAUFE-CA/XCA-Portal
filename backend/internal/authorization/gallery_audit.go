package authorization

import (
	"context"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/audit"
	"github.com/jackc/pgx/v5"
)

type GalleryAuditFilter struct {
	ProjectID, ActorID, Operation string
	From, To, Cursor              string
	Limit                         int
}

type GalleryAuditEvent struct {
	ID         string    `json:"id"`
	ProjectID  string    `json:"project_id"`
	RootID     string    `json:"root_id"`
	ActorID    *string   `json:"actor_id"`
	Operation  string    `json:"operation"`
	Reason     *string   `json:"reason"`
	OccurredAt time.Time `json:"occurred_at"`
}

type GalleryAuditPage struct {
	Events     []GalleryAuditEvent `json:"events"`
	NextCursor *string             `json:"next_cursor"`
}

func (f GalleryAuditFilter) window() (auditWindow, error) {
	if f.Limit < 1 || f.Limit > 50 {
		return auditWindow{}, ErrInvalid
	}
	for _, id := range []string{f.ProjectID, f.ActorID} {
		if _, ok := canonicalID(id); id != "" && !ok {
			return auditWindow{}, ErrInvalid
		}
	}
	switch f.Operation {
	case "", "approved", "rejected", "withdrawn", "author_withdrawn", "superseded", "publication_withdrawn",
		"cancel_submission", "trash", "restore", "purge", "admin_purge", "auto_purge":
		return timeWindow(f.From, f.To, f.Cursor)
	default:
		return auditWindow{}, ErrInvalid
	}
}

// Cancellation records both a rejection and an author action. Only the latter is a user action.
// 撤回投稿同时产生退回记录和作者操作，只展示一次。关联作品只取版本关系，不读取正文或封面。
const galleryAuditQuery = `WITH history AS (
	SELECT event_id, project_id, reviewer_id AS actor_id, decision AS action, reason, reviewed_at AS occurred_at
	FROM gallery.reviews r
	WHERE NOT (decision='rejected' AND reason='author_cancelled' AND EXISTS (
		SELECT FROM gallery.author_actions a WHERE a.project_id=r.project_id AND a.action='cancel_submission'))
	UNION ALL
	SELECT event_id, project_id, CASE WHEN action<>'auto_purge' THEN author_id END, action, NULL, acted_at
	FROM gallery.author_actions
	UNION ALL
	SELECT event_id, project_id, actor_id, 'admin_purge', reason, purged_at FROM gallery.admin_purges
), events AS (
	SELECT h.*, coalesce(p.root_id,p.id) AS root_id,
		CASE WHEN action='withdrawn' AND actor_id=p.author_id AND reason='author_withdrawn:'||p.id::text THEN 'author_withdrawn'
			WHEN action='withdrawn' AND reason='superseded' AND EXISTS (
				SELECT FROM gallery.projects next WHERE next.revision_of=p.id AND next.status IN ('approved','withdrawn')) THEN 'superseded'
			WHEN action='rejected' AND p.revision_of IS NOT NULL AND reason='publication_withdrawn' THEN 'publication_withdrawn'
			ELSE action END AS operation
	FROM history h JOIN gallery.projects p ON p.id=h.project_id
	WHERE ($1='' OR h.project_id=NULLIF($1,'')::uuid OR p.root_id=NULLIF($1,'')::uuid)
		AND ($2='' OR h.actor_id=NULLIF($2,'')::uuid)
		AND ($4::timestamptz IS NULL OR occurred_at >= $4) AND ($5::timestamptz IS NULL OR occurred_at <= $5)
		AND ($6::timestamptz IS NULL OR (occurred_at,event_id)<($6,NULLIF($7,'')::uuid))
)
SELECT event_id::text, project_id::text, root_id::text, actor_id::text, operation,
	CASE WHEN operation IN ('rejected','withdrawn','admin_purge') THEN reason END, occurred_at
FROM events WHERE $3='' OR operation=$3 ORDER BY events.occurred_at DESC,events.event_id DESC LIMIT $8`

func (d domainRead) GalleryAudit(f GalleryAuditFilter) (GalleryAuditPage, error) {
	page := GalleryAuditPage{Events: []GalleryAuditEvent{}}
	err := d.lease.read(GalleryAuditRead, func(ctx context.Context, tx pgx.Tx) error {
		window, err := f.window()
		if err != nil {
			return err
		}
		rows, err := tx.Query(ctx, galleryAuditQuery, f.ProjectID, f.ActorID, f.Operation,
			window.from, window.to, window.cursorAt, window.cursorID, f.Limit+1)
		if err != nil {
			return ErrUnavailable
		}
		defer rows.Close()
		for rows.Next() {
			if len(page.Events) == f.Limit {
				last := page.Events[f.Limit-1]
				cursor := timeCursor(last.OccurredAt, last.ID)
				page.NextCursor = &cursor
				break
			}
			var e GalleryAuditEvent
			if err := rows.Scan(&e.ID, &e.ProjectID, &e.RootID, &e.ActorID, &e.Operation, &e.Reason, &e.OccurredAt); err != nil {
				return ErrUnavailable
			}
			if e.Reason != nil && !audit.SafeText(*e.Reason) {
				e.Reason = nil
			}
			page.Events = append(page.Events, e)
		}
		if rows.Err() != nil {
			return ErrUnavailable
		}
		return nil
	})
	return committed(page, err)
}
