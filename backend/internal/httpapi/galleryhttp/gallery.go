package galleryhttp

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"time"

	az "github.com/XAUFE-CA/XCA-Portal/backend/internal/authorization"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/config"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/gallery"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/httpapi/internal/transport"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/media"
)

const (
	Projects = "/api/v1/gallery/projects"
	Mine     = "/api/v1/gallery/mine"
	Reviews  = "/api/v1/gallery/reviews"
)

type handler struct {
	service *az.Service
	cookie  transport.SessionCookie
	origin  string
	limit   int64
	timeout time.Duration
	volume  media.Volume
}

func New(service *az.Service, cookie transport.SessionCookie, cfg config.Config) http.Handler {
	return &handler{service, cookie, cfg.PublicOrigin, cfg.MaxBodyBytes, cfg.DependencyTimeout, media.Volume(cfg.Media.Root)}
}

func (h *handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	transport.SetSecurityHeaders(w)
	if r.URL.RawQuery != "" {
		transport.WriteError(w, http.StatusBadRequest, "invalid_request")
		return
	}
	if r.Method != http.MethodGet && (r.Method != http.MethodPost || r.URL.Path == Mine) {
		allow := "GET, POST"
		if r.URL.Path == Mine {
			allow = "GET"
		}
		w.Header().Set("Allow", allow)
		transport.WriteError(w, 405, "invalid_request")
		return
	}
	if r.Method == http.MethodPost {
		origins := r.Header.Values("Origin")
		if len(origins) != 1 || h.origin == "" || origins[0] != h.origin {
			transport.WriteError(w, 403, "invalid_request")
			return
		}
		media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if err != nil || media != "application/json" {
			transport.WriteError(w, 415, "invalid_request")
			return
		}
		if h.limit < 1 || r.ContentLength > h.limit {
			transport.WriteError(w, 413, "invalid_request")
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, h.limit)
	}
	ctx, cancel := context.WithTimeout(r.Context(), h.timeout)
	defer cancel()
	if subjects := r.Header.Values("X-XCA-Expected-User"); len(subjects) > 0 {
		var err error
		ctx, err = az.WithExpectedSubject(ctx, subjects[0])
		if len(subjects) != 1 || err != nil {
			respond(w, nil, gallery.ErrInvalid)
			return
		}
	}
	if r.URL.Path == Projects && r.Method == http.MethodGet {
		projects, err := h.service.PublishedGalleryProjects(ctx)
		respond(w, projects, err)
		return
	}
	token := h.cookie.Token(r)
	if token == "" {
		respond(w, nil, az.ErrUnauthenticated)
		return
	}
	if r.URL.Path == Mine {
		mine, err := h.service.GalleryMine(ctx, token)
		respond(w, mine, err)
		return
	}
	if r.URL.Path == Projects {
		var input gallery.Submission
		if !decodeSubmission(w, r, &input) {
			return
		}
		projectID, err := h.service.SubmitGalleryProject(ctx, token, input)
		respond(w, map[string]string{"id": projectID}, err)
		return
	}
	if r.Method == http.MethodGet {
		projects, err := az.WithAuthorizedRead(ctx, h.service, token, az.GalleryReview, az.Global(), az.ReadTx.PendingGalleryProjects)
		respond(w, projects, err)
		return
	}
	var review gallery.Review
	if !decode(w, r, &review) {
		return
	}
	if review.Decision == "approved" {
		object, err := h.service.PendingCover(ctx, token, review.ProjectID)
		if err != nil {
			respond(w, nil, err)
			return
		}
		if object.Key != "" {
			file, err := h.volume.Open(object)
			if err != nil {
				respond(w, nil, gallery.ErrConflict)
				return
			}
			_ = file.Close()
		}
	}
	_, err := az.WithAuthorizedWrite(ctx, h.service, token, az.GalleryReview, az.Global(), nil, func(tx az.WriteTx) (struct{}, error) {
		return struct{}{}, tx.ReviewGalleryProject(review)
	})
	respond(w, nil, err)
}

func decodeSubmission(w http.ResponseWriter, r *http.Request, input *gallery.Submission) bool {
	raw, err := io.ReadAll(r.Body)
	if err != nil {
		transport.WriteDecodeError(w, err)
		return false
	}
	var project json.RawMessage
	var id *string
	if !transport.ExactObject(raw, map[string]any{
		"requestId": &input.RequestID, "project": &project, "thumbnailImageId": transport.Optional{Target: &id},
	}) {
		respond(w, nil, gallery.ErrInvalid)
		return false
	}
	if id != nil {
		if *id == "" {
			respond(w, nil, gallery.ErrInvalid)
			return false
		}
		input.ThumbnailImageID = *id
	}
	dec := json.NewDecoder(bytes.NewReader(project))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&input.Project); err != nil {
		transport.WriteDecodeError(w, err)
		return false
	}
	return true
}

func decode(w http.ResponseWriter, r *http.Request, v any) bool {
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		transport.WriteDecodeError(w, err)
		return false
	}
	if err := dec.Decode(new(json.RawMessage)); err != io.EOF {
		transport.WriteDecodeError(w, err)
		return false
	}
	return true
}

func respond(w http.ResponseWriter, value any, err error) {
	switch {
	case errors.Is(err, gallery.ErrInvalid):
		transport.WriteError(w, 400, "invalid_request")
	case errors.Is(err, az.ErrUnauthenticated):
		transport.WriteError(w, 401, "authentication_required")
	case errors.Is(err, az.ErrForbidden):
		transport.WriteError(w, 403, "forbidden")
	case errors.Is(err, gallery.ErrConflict):
		transport.WriteError(w, 409, "conflict")
	case err != nil:
		transport.WriteError(w, 503, "service_unavailable")
	case value == nil:
		w.WriteHeader(http.StatusNoContent)
	default:
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_ = json.NewEncoder(w).Encode(value)
	}
}
