package mediahttp

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"log/slog"
	"mime"
	"net/http"
	"runtime/metrics"
	"strconv"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/ratelimit"
	az "github.com/XAUFE-CA/XCA-Portal/backend/internal/authorization"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/httpapi/internal/transport"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/media"
)

func (h *handler) upload(w http.ResponseWriter, r *http.Request, token string, u media.Upload) {
	start := time.Now()
	if r.ContentLength > h.limit {
		fail(w, media.ErrTooLarge)
		return
	}
	if r.ContentLength == 0 {
		fail(w, az.ErrInvalid)
		return
	}
	kind, params, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || len(params) != 0 || len(r.Header.Values("Content-Type")) != 1 || len(r.Header.Values("Content-Encoding")) > 0 || kind != "image/jpeg" && kind != "image/png" {
		fail(w, media.ErrFormat)
		return
	}
	ip, err := transport.SourceIP(r, h.trusted)
	if err != nil {
		fail(w, az.ErrInvalid)
		return
	}
	if wait := h.budget.Admit(ip, start); wait > 0 {
		w.Header().Set("Retry-After", strconv.Itoa(wait))
		fail(w, media.ErrLimited)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), h.timeout)
	err = h.service.CheckUpload(ctx, token, u)
	cancel()
	if err != nil {
		fail(w, err)
		return
	}
	select {
	case h.readers <- struct{}{}:
		defer func() { <-h.readers }()
	default:
		w.Header().Set("Retry-After", "1")
		fail(w, media.ErrLimited)
		return
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, h.limit))
	if err != nil {
		transport.WriteDecodeError(w, err)
		return
	}
	if len(data) == 0 || r.ContentLength >= 0 && int64(len(data)) != r.ContentLength {
		fail(w, az.ErrInvalid)
		return
	}
	input, err := media.Inspect(data, kind, u.Purpose)
	if err != nil {
		fail(w, err)
		return
	}
	digest := sha256.Sum256(data)
	u.Digest = digest[:]
	u.Size = len(data)
	u.Source = hex.EncodeToString(ratelimit.SubjectDigest(h.key, "media", ratelimit.SourceKey(ip)))
	ctx, cancel = context.WithTimeout(r.Context(), h.timeout)
	reservation, err := h.service.ReserveUpload(ctx, token, u)
	cancel()
	if err != nil {
		fail(w, err)
		return
	}
	if reservation.Key == "" {
		respond(w, reservation.Receipt)
		return
	}
	result, err := h.process(r.Context(), token, u, reservation, input)
	if err != nil {
		ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), h.timeout)
		defer cancel()
		if cleanupErr := media.Discard(ctx, h.pool, reservation.Receipt.ImageID); cleanupErr != nil {
			slog.WarnContext(ctx, "media discard deferred")
		}
		fail(w, err)
		return
	}
	slog.InfoContext(r.Context(), "media ready", "purpose", u.Purpose, "image_id", result.ImageID,
		"input_bytes", u.Size, "bytes", result.Bytes, "elapsed_ms", time.Since(start).Milliseconds())
	write(w, http.StatusCreated, result)
}

func (h *handler) process(parent context.Context, token string, u media.Upload, r media.Reservation, input media.Picture) (media.Receipt, error) {
	ctx, cancel := context.WithTimeout(parent, 5*time.Second)
	defer cancel()
	select {
	case h.decoders <- struct{}{}:
	case <-ctx.Done():
		return media.Receipt{}, ctx.Err()
	}
	start := time.Now()
	out, err := input.Encode()
	<-h.decoders
	// Sample the process heap, not a per-request delta: decode slots run concurrently.
	// 解码可并行，记录进程堆采样值，不把进程增量归因于单次请求。
	heap := []metrics.Sample{{Name: "/memory/classes/heap/objects:bytes"}}
	metrics.Read(heap)
	slog.InfoContext(ctx, "media encode", "purpose", u.Purpose, "image_id", r.Receipt.ImageID,
		"elapsed_ms", time.Since(start).Milliseconds(), "heap_bytes", heap[0].Value.Uint64(), "ok", err == nil)
	if err != nil {
		return media.Receipt{}, err
	}
	if int64(len(out.Data)) > h.limit {
		return media.Receipt{}, media.ErrTooLarge
	}
	if err := ctx.Err(); err != nil {
		return media.Receipt{}, err
	}
	if err := h.volume.Put(r.Key, out.Data); err != nil {
		return media.Receipt{}, err
	}
	finish, done := context.WithTimeout(parent, h.timeout)
	defer done()
	return h.service.CompleteUpload(finish, token, u, r.Receipt.ImageID, out)
}
