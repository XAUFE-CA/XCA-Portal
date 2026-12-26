package authorization

import (
	"context"
	"errors"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/session"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/gallery"
	"github.com/jackc/pgx/v5"
)

type GalleryMine struct {
	Trash     []gallery.Project `json:"trash,omitempty"`
	Member    bool              `json:"member"`
	CanReview bool              `json:"canReview"`
	CanPurge  bool              `json:"canPurge,omitempty"`
	Projects  []gallery.Project `json:"projects"`
}

func (s *Service) PublishedGalleryProjects(ctx context.Context) ([]gallery.Project, error) {
	return gallery.Published(ctx, s.pool)
}

func (s *Service) GalleryMine(ctx context.Context, token string) (GalleryMine, error) {
	var result GalleryMine
	err := s.withRead(ctx, token, func(tx pgx.Tx, actor *session.Principal) error {
		err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM memberships WHERE user_id=$1 AND status='active'),
			EXISTS (SELECT 1`+effectiveEntitlements+` AND p.permission_id=$2),
			EXISTS (SELECT 1`+effectiveEntitlements+` AND p.permission_id=$3)`, actor.UserID, GalleryReview, GalleryPurge).
			Scan(&result.Member, &result.CanReview, &result.CanPurge)
		if err != nil {
			return ErrUnavailable
		}
		rows, err := gallery.MineInTx(ctx, tx, actor.UserID)
		if err != nil {
			return err
		}
		result.Projects = rows[:0]
		for i := range rows {
			if rows[i].PurgeAt != nil {
				result.Trash = append(result.Trash, rows[i])
			} else {
				result.Projects = append(result.Projects, rows[i])
			}
		}
		return nil
	})
	return committed(result, err)
}

func (s *Service) SubmitGalleryProject(ctx context.Context, token string, input gallery.Submission) (string, error) {
	if _, ok := ctx.Value(expectedSubjectKey{}).(string); !ok && input.ThumbnailImageID != "" {
		return "", gallery.ErrInvalid
	}
	digest, valid := session.Digest(token)
	if !valid {
		return "", ErrUnauthenticated
	}
	var id string
	err := s.transaction(ctx, mutationOptions, func(tx pgx.Tx) error {
		actor, err := currentActor(ctx, tx, digest)
		if err != nil {
			return err
		}
		if err := lockWriteActor(ctx, tx, actor, digest, nil); err != nil {
			return err
		}
		if err := checkMember(ctx, tx, actor.UserID); err != nil {
			if errors.Is(err, ErrConflict) {
				return ErrForbidden
			}
			return err
		}
		id, err = gallery.SubmitInTx(ctx, tx, actor.UserID, input)
		if err != nil {
			return err
		}
		_, err = currentActor(ctx, tx, digest)
		return err
	})
	return committed(id, err)
}

func (s *Service) GalleryAuthorAction(ctx context.Context, token string, input gallery.Review) error {
	if _, ok := ctx.Value(expectedSubjectKey{}).(string); !ok || !session.ValidOperationID(input.ProjectID) {
		return gallery.ErrInvalid
	}
	digest, valid := session.Digest(token)
	if !valid {
		return ErrUnauthenticated
	}
	return s.transaction(ctx, mutationOptions, func(tx pgx.Tx) error {
		actor, err := currentActor(ctx, tx, digest)
		if err != nil {
			return err
		}
		if err := lockWriteActor(ctx, tx, actor, digest, nil); err != nil {
			return err
		}
		if err := gallery.AuthorActionInTx(ctx, tx, actor.UserID, input); err != nil {
			return err
		}
		_, err = currentActor(ctx, tx, digest)
		return err
	})
}

func (d domainRead) PendingGalleryProjects() ([]gallery.Project, error) {
	var projects []gallery.Project
	err := d.lease.read(GalleryReview, func(ctx context.Context, tx pgx.Tx) error {
		var err error
		projects, err = gallery.PendingInTx(ctx, tx)
		return err
	})
	return committed(projects, err)
}

func (d domainWrite) ReviewGalleryProject(input gallery.Review) error {
	return d.lease.collection(GalleryReview, true, func(ctx context.Context, tx pgx.Tx) error {
		return gallery.ReviewInTx(ctx, tx, d.lease.actor, input)
	})
}
