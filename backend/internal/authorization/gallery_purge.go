package authorization

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/gallery"
	"github.com/jackc/pgx/v5"
)

const GalleryPurgePurpose = "gallery_purge"

type GalleryPurgeTarget struct {
	ProjectID        string `json:"projectId"`
	ConfirmationName string `json:"confirmationName"`
	Reason           string `json:"reason"`
}

func (t *GalleryPurgeTarget) binding() (string, error) {
	var valid bool
	if t.ProjectID, valid = canonicalID(t.ProjectID); !valid {
		return "", ErrInvalid
	}
	if t.Reason, valid = reasonText(t.Reason); !valid {
		return "", ErrInvalid
	}
	data, err := json.Marshal(t)
	if err != nil {
		return "", ErrInvalid
	}
	digest := sha256.Sum256(data)
	return hex.EncodeToString(digest[:]), nil
}

func (d domainRead) GalleryPurgeCandidates() ([]gallery.PurgeCandidate, error) {
	var items []gallery.PurgeCandidate
	err := d.lease.read(GalleryPurge, func(ctx context.Context, tx pgx.Tx) error {
		var err error
		items, err = gallery.PurgeCandidates(ctx, tx)
		return err
	})
	return committed(items, err)
}

func (d domainRead) GalleryPurgeBinding(target GalleryPurgeTarget) (string, error) {
	var binding string
	err := d.lease.read(GalleryPurge, func(ctx context.Context, tx pgx.Tx) error {
		var err error
		binding, err = target.binding()
		if err != nil {
			return err
		}
		return gallery.CheckPurgeTarget(ctx, tx, target.ProjectID, target.ConfirmationName)
	})
	return committed(binding, err)
}

func (d domainWrite) PurgeGalleryProject(target GalleryPurgeTarget, proof string) error {
	return d.lease.collection(GalleryPurge, true, func(ctx context.Context, tx pgx.Tx) error {
		binding, err := target.binding()
		if err != nil {
			return err
		}
		if err := d.lease.confirm(proof, GalleryPurgePurpose, binding, target.Reason); err != nil {
			return err
		}
		return gallery.AdminPurgeInTx(ctx, tx, d.lease.actor, target.ProjectID, target.ConfirmationName, target.Reason)
	})
}
