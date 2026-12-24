package mediahttp

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/session"
	az "github.com/XAUFE-CA/XCA-Portal/backend/internal/authorization"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/config"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/httpapi/authhttp"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/httpapi/internal/transport"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/media"
	"github.com/jackc/pgx/v5/pgxpool"
)

const prefix = "/api/v1/media/"

func Matches(path string) bool { return strings.HasPrefix(path, prefix) }

type capabilities struct {
	Gallery  bool `json:"gallery_thumbnail"`
	Activity bool `json:"activity_cover"`
}

type handler struct {
	pool              *pgxpool.Pool
	service           *az.Service
	cookie            transport.SessionCookie
	volume            media.Volume
	capacity          media.Capacity
	flags             capabilities
	origin            string
	trusted           []netip.Prefix
	key               []byte
	timeout           time.Duration
	limit             int64
	budget            authhttp.SessionBudget
	readers, decoders chan struct{}
}

func New(pool *pgxpool.Pool, service *az.Service, cookie transport.SessionCookie, cfg *config.Config) (http.Handler, error) {
	volume := media.Volume(cfg.Media.Root)
	if err := volume.Check(); err != nil {
		return nil, err
	}
	capacity := media.Capacity{
		BudgetBytes:   cfg.Media.BudgetBytes,
		MinFreeBytes:  cfg.Media.MinFreeBytes,
		MinFreeInodes: cfg.Media.MinFreeInodes,
	}
	return &handler{pool: pool, service: service, cookie: cookie, volume: volume, capacity: capacity,
		flags:  capabilities{cfg.Media.Gallery, cfg.Media.Activity},
		origin: cfg.PublicOrigin, trusted: cfg.TrustedProxies, key: cfg.RateLimitHMACKey, timeout: cfg.DependencyTimeout,
		limit: min(media.MaxBytes, cfg.MaxBodyBytes), readers: make(chan struct{}, 8), decoders: make(chan struct{}, 2)}, nil
}

func (h *handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	transport.SetSecurityHeaders(w)
	if r.URL.RawQuery != "" || r.URL.ForceQuery || r.URL.RawPath != "" {
		fail(w, az.ErrInvalid)
		return
	}
	path := strings.TrimPrefix(r.URL.Path, prefix)
	if path == "capabilities" {
		if method(w, r, "GET") {
			write(w, 200, h.flags)
		}
		return
	}
	parts := strings.Split(path, "/")
	if len(parts) < 2 || len(parts) > 4 || !session.ValidOperationID(parts[len(parts)-1]) {
		fail(w, az.ErrNotFound)
		return
	}
	token := h.cookie.Token(r)
	origins := r.Header.Values("Origin")
	sameOrigin := len(origins) == 1 && h.origin != "" && origins[0] == h.origin
	if len(parts) == 2 && parts[0] == "images" {
		if !method(w, r, "GET") {
			return
		}
		if len(origins) > 0 && !sameOrigin {
			fail(w, az.ErrNotFound)
			return
		}
		h.image(w, r, token, parts[1])
		return
	}
	if parts[0] != "uploads" {
		fail(w, az.ErrNotFound)
		return
	}
	if len(parts) == 2 {
		if !method(w, r, "GET, DELETE") {
			return
		}
	} else {
		if !method(w, r, "PUT") {
			return
		}
		if !(parts[1] == media.Gallery && len(parts) == 3 && h.flags.Gallery || parts[1] == media.Activity && h.flags.Activity) {
			fail(w, az.ErrNotFound)
			return
		}
	}
	writeRequest := r.Method != http.MethodGet
	if (writeRequest || len(origins) != 0) && !sameOrigin {
		fail(w, az.ErrForbidden)
		return
	}
	if token == "" {
		fail(w, az.ErrUnauthenticated)
		return
	}
	ctx := r.Context()
	if ids := r.Header.Values("X-XCA-Expected-User"); writeRequest || len(ids) > 0 {
		if len(ids) != 1 {
			fail(w, az.ErrInvalid)
			return
		}
		var err error
		ctx, err = az.WithExpectedSubject(ctx, ids[0])
		if err != nil {
			fail(w, err)
			return
		}
	}
	if len(parts) == 2 {
		if r.ContentLength != 0 || len(r.TransferEncoding) != 0 {
			fail(w, az.ErrInvalid)
			return
		}
		h.status(ctx, w, token, parts[1], writeRequest)
		return
	}
	u := media.Upload{Volume: h.volume, Capacity: h.capacity, ID: parts[len(parts)-1], Purpose: parts[1]}
	if len(parts) == 4 {
		if !session.ValidOperationID(parts[2]) {
			fail(w, az.ErrInvalid)
			return
		}
		u.Target = parts[2]
	}
	h.upload(w, r.WithContext(ctx), token, u)
}

func method(w http.ResponseWriter, r *http.Request, allow string) bool {
	for method := range strings.SplitSeq(allow, ", ") {
		if r.Method == method {
			return true
		}
	}
	w.Header().Set("Allow", allow)
	transport.WriteError(w, 405, "invalid_request")
	return false
}

func (h *handler) status(parent context.Context, w http.ResponseWriter, token, id string, remove bool) {
	ctx, cancel := context.WithTimeout(parent, h.timeout)
	defer cancel()
	if remove {
		if err := h.service.AbandonUpload(ctx, token, id); err != nil {
			fail(w, err)
			return
		}
		w.WriteHeader(204)
		return
	}
	receipt, err := h.service.UploadStatus(ctx, token, id)
	if err != nil {
		fail(w, err)
		return
	}
	respond(w, receipt)
}

func (h *handler) image(w http.ResponseWriter, r *http.Request, token, id string) {
	start := time.Now()
	ctx, cancel := context.WithTimeout(r.Context(), h.timeout)
	obj, err := h.service.ImageObject(ctx, token, id)
	cancel()
	if err != nil {
		fail(w, err)
		return
	}
	file, err := h.volume.Open(obj)
	if err != nil {
		slog.WarnContext(r.Context(), "media read failed", "image_id", id)
		if errors.Is(err, fs.ErrNotExist) {
			fail(w, az.ErrNotFound)
		} else {
			fail(w, az.ErrUnavailable)
		}
		return
	}
	defer file.Close()
	w.Header().Set("Content-Type", obj.Type)
	w.Header().Set("Content-Length", strconv.Itoa(obj.Bytes))
	if _, err := io.CopyN(w, file, int64(obj.Bytes)); err != nil {
		slog.WarnContext(r.Context(), "media transfer failed", "image_id", id)
		return
	}
	slog.DebugContext(r.Context(), "media read", "bytes", obj.Bytes, "elapsed_ms", time.Since(start).Milliseconds())
}

func respond(w http.ResponseWriter, r media.Receipt) {
	if r.State == "processing" {
		w.Header().Set("Retry-After", "1")
		transport.WriteJSON(w, 202, `{"state":"processing"}`)
		return
	}
	write(w, 200, r)
}

func write(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func failure(err error) (int, string) {
	switch {
	case errors.Is(err, az.ErrInvalid):
		return 400, "invalid_request"
	case errors.Is(err, az.ErrUnauthenticated):
		return 401, "authentication_required"
	case errors.Is(err, az.ErrForbidden):
		return 403, "forbidden"
	case errors.Is(err, az.ErrNotFound), errors.Is(err, media.ErrNotFound):
		return 404, "not_found"
	case errors.Is(err, media.ErrConflict):
		return 409, "conflict"
	case errors.Is(err, media.ErrTooLarge):
		return 413, "invalid_request"
	case errors.Is(err, media.ErrFormat):
		return 415, "invalid_request"
	case errors.Is(err, media.ErrInvalid):
		return 422, "invalid_request"
	case errors.Is(err, media.ErrLimited):
		return 429, "rate_limited"
	default:
		return 503, "service_unavailable"
	}
}

func fail(w http.ResponseWriter, err error) {
	status, code := failure(err)
	if status == http.StatusTooManyRequests && w.Header().Get("Retry-After") == "" {
		w.Header().Set("Retry-After", "60")
	}
	if status >= 500 {
		slog.Warn("media unavailable", "status", status, "reason", code)
	} else if status != http.StatusNotFound {
		slog.Info("media rejected", "status", status, "reason", code)
	}
	transport.WriteError(w, status, code)
}
