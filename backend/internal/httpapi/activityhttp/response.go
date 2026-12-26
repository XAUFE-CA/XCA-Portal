package activityhttp

import (
	"bytes"
	"encoding/json"
	jsonv2 "encoding/json/v2"
	"errors"
	"io"
	"mime"
	"net/http"
	"strconv"
	"unicode/utf8"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/activity"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/passkey"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/ratelimit"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/totp"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/httpapi/internal/transport"
)

func readJSON(w http.ResponseWriter, r *http.Request, maxBody int64) ([]byte, bool) {
	media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if len(r.Header.Values("Content-Type")) != 1 || err != nil || media != "application/json" {
		transport.WriteError(w, http.StatusUnsupportedMediaType, "invalid_request")
		return nil, false
	}
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBody))
	if err != nil {
		transport.WriteDecodeError(w, err)
		return nil, false
	}
	return raw, true
}

func decodeJSON(w http.ResponseWriter, r *http.Request, maxBody int64, dst any) bool {
	raw, ok := readJSON(w, r, maxBody)
	if !ok {
		return false
	}
	if !utf8.Valid(raw) {
		transport.WriteError(w, http.StatusBadRequest, "invalid_request")
		return false
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if err := d.Decode(dst); err != nil {
		transport.WriteError(w, http.StatusBadRequest, "invalid_request")
		return false
	}
	if err := d.Decode(&struct{}{}); err != io.EOF {
		transport.WriteError(w, http.StatusBadRequest, "invalid_request")
		return false
	}
	return true
}

func decodeActivityInput(w http.ResponseWriter, r *http.Request, maxBody int64) (activity.ActivityInput, int64, bool) {
	raw, ok := readJSON(w, r, maxBody)
	if !ok {
		return activity.ActivityInput{}, 0, false
	}
	// Reject duplicate and case-folded keys before interpreting an explicit cover action.
	// 解析显式封面操作前先拒绝重复键及大小写不符的字段。
	var req struct {
		activity.ActivityInput
		Change  json.RawMessage `json:"cover_change"`
		Version json.RawMessage `json:"version"`
	}
	var version int64
	if jsonv2.Unmarshal(raw, &req, jsonv2.RejectUnknownMembers(true)) != nil ||
		(r.Method == http.MethodPost && req.Version != nil) ||
		(r.Method == http.MethodPut && (json.Unmarshal(req.Version, &version) != nil || version < 1)) {
		writeErr(w, activity.ErrInvalid)
		return activity.ActivityInput{}, 0, false
	}
	if req.Change != nil {
		var change activity.CoverChange
		var imageID *string
		if r.Header.Get("X-XCA-Expected-User") == "" || !transport.ExactObject(req.Change, map[string]any{
			"action": &change.Action, "image_id": transport.Optional{Target: &imageID},
		}) || (change.Action == "set") != (imageID != nil) {
			writeErr(w, activity.ErrInvalid)
			return activity.ActivityInput{}, 0, false
		}
		if imageID != nil {
			change.ImageID = *imageID
		}
		req.CoverChange = &change
	}
	return req.ActivityInput, version, true
}

func decodeCheckpointInput(w http.ResponseWriter, r *http.Request, maxBody int64) (activity.CheckpointInput, bool) {
	// Only an omitted interval may use the domain's zero-value default.
	// 只有省略间隔时才允许领域层按零值填入默认间隔。
	var req struct {
		activity.CheckpointInput
		Rotation json.RawMessage `json:"rotation_seconds"`
	}
	if !decodeJSON(w, r, maxBody, &req) {
		return activity.CheckpointInput{}, false
	}
	if req.Rotation != nil && (json.Unmarshal(req.Rotation, &req.RotationSeconds) != nil || req.RotationSeconds == 0) {
		writeErr(w, activity.ErrInvalid)
		return activity.CheckpointInput{}, false
	}
	return req.CheckpointInput, true
}

func respond(w http.ResponseWriter, status int, payload any, err error) {
	if err != nil {
		writeErr(w, err)
		return
	}
	if status == http.StatusNoContent {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	body, mErr := json.Marshal(payload)
	if mErr != nil {
		transport.WriteError(w, http.StatusServiceUnavailable, "service_unavailable")
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write(append(body, '\n'))
}

func writeErr(w http.ResponseWriter, err error) {
	var limited *ratelimit.Error
	if errors.As(err, &limited) {
		w.Header().Set("Retry-After", strconv.Itoa(max(1, limited.RetryAfterSeconds)))
		transport.WriteError(w, http.StatusTooManyRequests, "rate_limited")
		return
	}
	switch {
	case errors.Is(err, activity.ErrUnauthenticated), errors.Is(err, passkey.ErrPasskeyUnauthenticated):
		transport.WriteError(w, http.StatusUnauthorized, "authentication_required")
	case errors.Is(err, activity.ErrProjectionExpired):
		transport.WriteError(w, http.StatusForbidden, "projection_expired")
	case errors.Is(err, activity.ErrProjectionRevoked):
		transport.WriteError(w, http.StatusForbidden, "projection_revoked")
	case errors.Is(err, activity.ErrForbidden):
		transport.WriteError(w, http.StatusForbidden, "permission_denied")
	case errors.Is(err, totp.ErrInvalidCode):
		transport.WriteError(w, http.StatusBadRequest, "invalid_or_expired_code")
	case errors.Is(err, totp.ErrNotReady):
		transport.WriteError(w, http.StatusForbidden, "totp_not_ready")
	case errors.Is(err, activity.ErrNotEligible):
		transport.WriteError(w, http.StatusForbidden, "not_eligible")
	case errors.Is(err, passkey.ErrPasskeyRecentOTP), errors.Is(err, passkey.ErrPasskeyRecoveryOTP):
		transport.WriteError(w, http.StatusForbidden, "recent_otp_required")
	case errors.Is(err, activity.ErrNotFound):
		transport.WriteError(w, http.StatusNotFound, "activity_not_found")
	case errors.Is(err, activity.ErrVersionConflict):
		transport.WriteError(w, http.StatusConflict, "version_conflict")
	case errors.Is(err, activity.ErrCapacityFull):
		transport.WriteError(w, http.StatusConflict, "activity_full")
	case errors.Is(err, activity.ErrRegistrationRequired):
		transport.WriteError(w, http.StatusConflict, "registration_required")
	case errors.Is(err, activity.ErrRegistrationClosed):
		transport.WriteError(w, http.StatusConflict, "registration_closed")
	case errors.Is(err, activity.ErrAlreadyCheckedIn):
		transport.WriteError(w, http.StatusConflict, "already_checked_in")
	case errors.Is(err, activity.ErrCheckpointHistory):
		transport.WriteError(w, http.StatusConflict, "checkpoint_has_history")
	case errors.Is(err, activity.ErrCheckpointActive):
		transport.WriteError(w, http.StatusConflict, "checkpoint_session_active")
	case errors.Is(err, activity.ErrLastCheckpoint):
		transport.WriteError(w, http.StatusConflict, "last_checkpoint")
	case errors.Is(err, activity.ErrConflict):
		transport.WriteError(w, http.StatusConflict, "activity_conflict")
	case errors.Is(err, activity.ErrChallengeInvalid):
		transport.WriteError(w, http.StatusBadRequest, "invalid_or_expired_challenge")
	case errors.Is(err, activity.ErrPasskeyRequired):
		transport.WriteError(w, http.StatusForbidden, "passkey_required")
	case errors.Is(err, activity.ErrStepUp), errors.Is(err, passkey.ErrPasskeyInvalidStepUp):
		transport.WriteError(w, http.StatusBadRequest, "invalid_or_expired_step_up")
	case errors.Is(err, activity.ErrRateLimited):
		transport.WriteError(w, http.StatusTooManyRequests, "rate_limited")
	case errors.Is(err, activity.ErrInvalid), errors.Is(err, auth.ErrInvalidRequest):
		transport.WriteError(w, http.StatusBadRequest, "invalid_request")
	default:
		transport.WriteError(w, http.StatusServiceUnavailable, "service_unavailable")
	}
}
