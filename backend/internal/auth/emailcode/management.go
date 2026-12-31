package emailcode

import (
	"context"
	"errors"
	"net/netip"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/session"
	"github.com/jackc/pgx/v5"
)

var ErrSession = errors.New("authentication_required")

func (s *Service) managementRecipient(ctx context.Context, management *session.Management, digest []byte, user string) ([]byte, string, error) {
	if s == nil {
		return nil, "", auth.ErrUnavailable
	}
	var email string
	err := s.pool.QueryRow(ctx, `SELECT u.email`+session.PrincipalSourceSQL+session.ActivePrincipalWhereSQL+` AND u.id=$2`, digest, user).Scan(&email)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, "", ErrSession
	}
	if err != nil {
		return nil, "", auth.ErrUnavailable
	}
	target := management.EmailTarget(digest, user, email)
	if target == nil {
		return nil, "", auth.ErrUnavailable
	}
	return target, email, nil
}

func (s *Service) RequestManagementEmail(ctx context.Context, management *session.Management, token, user string, ip netip.Addr) (Challenge, error) {
	digest, ok := session.Digest(token)
	if !ok {
		return Challenge{}, ErrSession
	}
	target, email, err := s.managementRecipient(ctx, management, digest, user)
	if err != nil {
		return Challenge{}, err
	}
	return s.RequestReauthentication(ctx, email, ip, target)
}

func (s *Service) VerifyManagementEmail(ctx context.Context, management *session.Management, token, user, flow, code string) (string, error) {
	digest, ok := session.Digest(token)
	if !ok {
		return "", ErrSession
	}
	target, _, err := s.managementRecipient(ctx, management, digest, user)
	if err != nil {
		return "", err
	}
	var issued time.Time
	err = s.VerifyReauthentication(ctx, flow, code, target, func(ctx context.Context, tx pgx.Tx, id auth.Identity) error {
		if id.UserID != user {
			return ErrSession
		}
		owner, err := session.LockPrincipalSession(ctx, tx, digest, id.UserID)
		if err != nil {
			return err
		}
		if owner == nil || owner.UserID != id.UserID {
			return ErrSession
		}
		if err := tx.QueryRow(ctx, `SELECT clock_timestamp()`).Scan(&issued); err != nil {
			return auth.ErrUnavailable
		}
		return nil
	})
	if err != nil {
		return "", err
	}
	return management.EmailProof(target, issued), nil
}
