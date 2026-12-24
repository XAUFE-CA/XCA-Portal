package authorization

import (
	"context"
	"errors"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/session"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/gallery"
	"github.com/jackc/pgx/v5"
)

type GalleryMine struct {
	Member    bool              `json:"member"`
	CanReview bool              `json:"canReview"`
	Projects  []gallery.Project `json:"projects"`
}

func (s *Service) PublishedGalleryProjects(ctx context.Context) ([]gallery.Project, error) {
	return gallery.Published(ctx, s.pool)
}

func (s *Service) GalleryMine(ctx context.Context, token string) (GalleryMine, error) {
	var result GalleryMine
	err := s.withRead(ctx, token, func(tx pgx.Tx, actor *session.Principal) error {
		err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM memberships WHERE user_id=$1 AND status='active'),
			EXISTS (SELECT 1`+effectiveEntitlements+` AND p.permission_id=$2)`, actor.UserID, GalleryReview).
			Scan(&result.Member, &result.CanReview)
		if err != nil {
			return ErrUnavailable
		}
		result.Projects, err = gallery.MineInTx(ctx, tx, actor.UserID)
		return err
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
