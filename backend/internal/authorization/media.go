package authorization

import (
	"context"
	"errors"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/activity/domain"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/session"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/media"
	"github.com/jackc/pgx/v5"
)

func uploadAccess(ctx context.Context, tx pgx.Tx, user, purpose, target string, lock bool) error {
	switch purpose {
	case media.Gallery:
		if target != "" {
			return ErrInvalid
		}
		var member bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM memberships WHERE user_id=$1 AND status='active')`, user).Scan(&member); err != nil {
			return ErrUnavailable
		}
		if !member {
			return ErrForbidden
		}
		return nil
	case media.Activity:
		if target != "" {
			query := `SELECT status FROM activities WHERE id=$1`
			if lock {
				query += ` FOR SHARE`
			}
			var status string
			err := tx.QueryRow(ctx, query, target).Scan(&status)
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrNotFound
			}
			if err != nil {
				return ErrUnavailable
			}
			if status == domain.StatusArchived {
				return ErrForbidden
			}
		}
		_, err := checkActivityAuthority(ctx, tx, user, target, ActivityManage, target != "")
		return err
	default:
		return ErrInvalid
	}
}

func (s *Service) CheckUpload(ctx context.Context, token string, u media.Upload) error {
	return s.withRead(ctx, token, func(tx pgx.Tx, actor *session.Principal) error {
		return uploadAccess(ctx, tx, actor.UserID, u.Purpose, u.Target, false)
	})
}

func (s *Service) mediaWrite(ctx context.Context, token string, upload *media.Upload, work func(pgx.Tx, string) error) error {
	digest, ok := session.Digest(token)
	if !ok {
		return ErrUnauthenticated
	}
	if _, ok := ctx.Value(expectedSubjectKey{}).(string); !ok {
		return ErrInvalid
	}
	return s.transaction(ctx, mutationOptions, func(tx pgx.Tx) error {
		actor, err := currentActor(ctx, tx, digest)
		if err != nil {
			return err
		}
		if err := lockWriteActor(ctx, tx, actor, digest, nil); err != nil {
			return err
		}
		if upload != nil {
			if err := uploadAccess(ctx, tx, actor.UserID, upload.Purpose, upload.Target, true); err != nil {
				return err
			}
		}
		if err := work(tx, actor.UserID); err != nil {
			return err
		}
		_, err = currentActor(ctx, tx, digest)
		return err
	})
}

func (s *Service) ReserveUpload(ctx context.Context, token string, u media.Upload) (media.Reservation, error) {
	var out media.Reservation
	err := s.mediaWrite(ctx, token, &u, func(tx pgx.Tx, user string) error {
		var err error
		out, err = media.Reserve(ctx, tx, user, u)
		return err
	})
	return committed(out, err)
}

func (s *Service) CompleteUpload(ctx context.Context, token string, u media.Upload, id string, p media.Picture) (media.Receipt, error) {
	var out media.Receipt
	err := s.mediaWrite(ctx, token, &u, func(tx pgx.Tx, user string) error {
		var err error
		out, err = media.Complete(ctx, tx, user, id, p)
		return err
	})
	return committed(out, err)
}

func (s *Service) UploadStatus(ctx context.Context, token, id string) (media.Receipt, error) {
	var out media.Receipt
	err := s.withRead(ctx, token, func(tx pgx.Tx, actor *session.Principal) error {
		var err error
		out, err = media.Lookup(ctx, tx, actor.UserID, id, nil)
		return err
	})
	return committed(out, err)
}

func (s *Service) AbandonUpload(ctx context.Context, token, id string) error {
	return s.mediaWrite(ctx, token, nil, func(tx pgx.Tx, user string) error { return media.Abandon(ctx, tx, user, id) })
}
