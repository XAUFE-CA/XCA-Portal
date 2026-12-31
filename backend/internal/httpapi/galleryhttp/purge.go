package galleryhttp

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/passkey"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/ratelimit"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/totp"
	az "github.com/XAUFE-CA/XCA-Portal/backend/internal/authorization"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/gallery"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/httpapi/internal/transport"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/httpapi/passkeyhttp"
)

const (
	Purge        = "/api/v1/gallery/purge"
	PurgeOptions = Purge + "/step-up/options"
	PurgeVerify  = Purge + "/step-up/verify"
)

func (h *handler) purge(w http.ResponseWriter, r *http.Request, token string) {
	ctx := r.Context()
	if r.Method == http.MethodGet {
		items, err := az.WithAuthorizedRead(ctx, h.service, token, az.GalleryPurge, az.Global(), az.ReadTx.GalleryPurgeCandidates)
		purgeResponse(w, items, err)
		return
	}
	var raw, credential json.RawMessage
	var method, flow string
	var code *string
	fields := map[string]any{"target": &raw}
	switch r.URL.Path {
	case Purge:
		fields["step_up_id"] = &flow
	case PurgeOptions:
		fields["method"], fields["code"] = &method, transport.Optional{Target: &code}
	case PurgeVerify:
		fields["flow_id"], fields["credential"] = &flow, &credential
	}
	if !transport.DecodeObject(w, r, h.limit, fields) {
		return
	}
	var target az.GalleryPurgeTarget
	if !transport.ExactObject(raw, map[string]any{
		"projectId": &target.ProjectID, "confirmationName": &target.ConfirmationName, "reason": &target.Reason,
	}) {
		respond(w, nil, gallery.ErrInvalid)
		return
	}
	if r.URL.Path == PurgeOptions {
		if (method != "passkey" && method != "totp") || (method == "totp") != (code != nil) {
			respond(w, nil, gallery.ErrInvalid)
			return
		}
	} else if !passkey.ValidStepUpID(flow) {
		purgeResponse(w, nil, az.ErrStepUp)
		return
	}
	if r.URL.Path == Purge {
		_, err := az.WithAuthorizedWrite(ctx, h.service, token, az.GalleryPurge, az.Global(), nil, func(tx az.WriteTx) (struct{}, error) {
			return struct{}{}, tx.PurgeGalleryProject(target, flow)
		})
		purgeResponse(w, nil, err)
		return
	}
	binding, err := az.WithAuthorizedRead(ctx, h.service, token, az.GalleryPurge, az.Global(), func(tx az.ReadTx) (string, error) {
		return tx.GalleryPurgeBinding(target)
	})
	if err != nil {
		purgeResponse(w, nil, err)
		return
	}
	if r.URL.Path == PurgeVerify {
		assertion, ok := passkeyhttp.DecodeBoundAssertion(credential)
		if !ok {
			respond(w, nil, gallery.ErrInvalid)
			return
		}
		purgeResponse(w, nil, h.passkeys.VerifyBoundStepUp(ctx, token, az.GalleryPurgePurpose, binding, flow, assertion))
		return
	}
	if method == "passkey" {
		options, err := h.passkeys.BoundStepUpOptions(ctx, token, az.GalleryPurgePurpose, binding)
		purgeResponse(w, options, err)
		return
	}
	proof, err := h.passkeys.BoundCodeProof(ctx, token, az.GalleryPurgePurpose, binding, h.cookie.AdminEmailProof(r), code)
	purgeResponse(w, struct {
		StepUpID string `json:"step_up_id"`
	}{proof}, err)
}

func purgeResponse(w http.ResponseWriter, value any, err error) {
	var limit *ratelimit.Error
	switch {
	case err == nil:
		respond(w, value, nil)
	case errors.As(err, &limit):
		w.Header().Set("Retry-After", strconv.Itoa(limit.RetryAfterSeconds))
		transport.WriteError(w, 429, "rate_limited")
	case errors.Is(err, az.ErrStepUp), errors.Is(err, passkey.ErrPasskeyInvalidStepUp):
		transport.WriteError(w, 400, "invalid_or_expired_step_up")
	case errors.Is(err, az.ErrInvalid), errors.Is(err, auth.ErrInvalidRequest):
		respond(w, nil, gallery.ErrInvalid)
	case errors.Is(err, passkey.ErrPasskeyUnauthenticated):
		respond(w, nil, az.ErrUnauthenticated)
	case errors.Is(err, totp.ErrInvalidCode):
		transport.WriteError(w, 400, "invalid_or_expired_code")
	case errors.Is(err, totp.ErrNotReady):
		transport.WriteError(w, 403, "totp_not_ready")
	case errors.Is(err, passkey.ErrPasskeyRecentOTP):
		transport.WriteError(w, 403, "recent_otp_required")
	case errors.Is(err, passkey.ErrPasskeyRequired):
		transport.WriteError(w, 403, "passkey_required")
	default:
		respond(w, nil, err)
	}
}
