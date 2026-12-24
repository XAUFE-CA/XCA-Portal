package media

import (
	"bytes"
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

var (
	ErrNotFound = errors.New("image not found")
	ErrLimited  = errors.New("upload quota exceeded")
)

type Upload struct {
	ID, Purpose, Target, Source string
	Digest                      []byte
	Size                        int
	Capacity                    Capacity
	Volume                      Volume
}

type Receipt struct {
	ImageID     string     `json:"image_id"`
	State       string     `json:"state"`
	Width       int        `json:"width"`
	Height      int        `json:"height"`
	Bytes       int        `json:"bytes"`
	ContentType string     `json:"content_type"`
	ExpiresAt   *time.Time `json:"expires_at,omitempty"`
	ResourceID  string     `json:"resource_id,omitempty"`
}

// Only the request which reserved a fresh upload may write the object.
// 只有首次取得上传编号的请求能写文件。
type Reservation struct {
	Receipt Receipt
	Key     string
}

func Lookup(ctx context.Context, tx pgx.Tx, user, id string, replay *Upload) (Receipt, error) {
	var receipt Receipt
	var purpose, target string
	var digest []byte
	var expired bool
	err := tx.QueryRow(ctx, `SELECT i.id::text,i.state,coalesce(i.width,0),coalesce(i.height,0),coalesce(i.bytes,0),coalesce(i.content_type,''),
		CASE WHEN i.state='ready' THEN i.expires_at END,coalesce(p.id::text,a.id::text,''),
		i.purpose,coalesce(i.target_activity_id::text,''),i.input_digest,coalesce(i.expires_at<=clock_timestamp(),false)
		FROM media.images i LEFT JOIN gallery.projects p ON p.thumbnail_image_id=i.id LEFT JOIN activities a ON a.cover_image_id=i.id
		WHERE i.owner_id=$1 AND i.upload_id=$2`, user, id).Scan(&receipt.ImageID, &receipt.State, &receipt.Width, &receipt.Height, &receipt.Bytes,
		&receipt.ContentType, &receipt.ExpiresAt, &receipt.ResourceID, &purpose, &target, &digest, &expired)
	if errors.Is(err, pgx.ErrNoRows) {
		return Receipt{}, ErrNotFound
	}
	if err != nil {
		return Receipt{}, err
	}
	if expired || receipt.State == "deleting" || receipt.State == "deleted" {
		return Receipt{}, ErrConflict
	}
	if replay != nil && (purpose != replay.Purpose || target != replay.Target || !bytes.Equal(digest, replay.Digest)) {
		return Receipt{}, ErrConflict
	}
	return receipt, nil
}

// The user lock serializes rolling account limits. Both shared byte counters commit with the reservation.
// 账户锁串行处理个人滚动额度，两个共享字节计数器随预占事务一同提交。
func charge(ctx context.Context, tx pgx.Tx, user string, u Upload) error {
	var recent, active int
	var now time.Time
	err := tx.QueryRow(ctx, `SELECT count(*) FILTER (WHERE created_at>statement_timestamp()-interval '10 minutes'),
		count(*) FILTER (WHERE state IN ('processing','ready') AND expires_at>statement_timestamp()),statement_timestamp()
		FROM media.images WHERE owner_id=$1 AND (created_at>statement_timestamp()-interval '10 minutes' OR state IN ('processing','ready'))`, user).Scan(&recent, &active, &now)
	if err != nil {
		return err
	}
	if recent >= 10 || active >= 3 {
		return ErrLimited
	}
	for _, limit := range []struct {
		scope string
		max   int
	}{{u.Source, 24 << 20}, {"global", 256 << 20}} {
		tag, err := tx.Exec(ctx, `INSERT INTO media.quotas AS q(scope,window_start,bytes) VALUES($1,$2,$3)
			ON CONFLICT(scope,window_start) DO UPDATE SET bytes=q.bytes+excluded.bytes WHERE q.bytes+excluded.bytes<=$4`,
			limit.scope, now.Truncate(10*time.Minute), u.Size, limit.max)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return ErrLimited
		}
	}
	return nil
}

func Reserve(ctx context.Context, tx pgx.Tx, user string, u Upload) (Reservation, error) {
	current, err := Lookup(ctx, tx, user, u.ID, &u)
	if !errors.Is(err, ErrNotFound) {
		return Reservation{Receipt: current}, err
	}
	if err := u.Capacity.reserve(ctx, tx, u.Volume); err != nil {
		return Reservation{}, err
	}
	if err := charge(ctx, tx, user, u); err != nil {
		return Reservation{}, err
	}
	var r Reservation
	err = tx.QueryRow(ctx, `INSERT INTO media.images(owner_id,upload_id,purpose,target_activity_id,input_digest,input_bytes,object_key,state,expires_at)
		VALUES($1,$2,$3,NULLIF($4,'')::uuid,$5,$6,gen_random_uuid()::text,'processing',clock_timestamp()+interval '5 minutes')
		RETURNING id::text,object_key`, user, u.ID, u.Purpose, u.Target, u.Digest, u.Size).Scan(&r.Receipt.ImageID, &r.Key)
	return r, err
}

func Complete(ctx context.Context, tx pgx.Tx, user, id string, picture Picture) (Receipt, error) {
	r := Receipt{ImageID: id, State: "ready", Width: picture.Width, Height: picture.Height, Bytes: len(picture.Data), ContentType: picture.Type}
	err := tx.QueryRow(ctx, `UPDATE media.images SET state='ready',width=$3,height=$4,bytes=$5,content_type=$6,expires_at=clock_timestamp()+interval '1 hour'
		WHERE id=$1 AND owner_id=$2 AND state='processing' AND expires_at>clock_timestamp() RETURNING expires_at`,
		id, user, r.Width, r.Height, r.Bytes, r.ContentType).Scan(&r.ExpiresAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return Receipt{}, ErrConflict
	}
	return r, err
}

func Abandon(ctx context.Context, tx pgx.Tx, user, id string) error {
	var state string
	err := tx.QueryRow(ctx, `SELECT state FROM media.images WHERE owner_id=$1 AND upload_id=$2 FOR UPDATE`, user, id).Scan(&state)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	switch state {
	case "bound":
		return ErrConflict
	case "deleted", "deleting":
		return nil
	}
	// A cancelled processor may still have a write in flight until its lease ends.
	// 已取消的任务在处理期限内仍可能完成文件写入。
	_, err = tx.Exec(ctx, `WITH queued AS (
		UPDATE media.images SET state='deleting', expires_at=NULL WHERE owner_id=$1 AND upload_id=$2 RETURNING object_key,created_at)
		INSERT INTO media.deletions(object_key,next_attempt_at) SELECT object_key,
		CASE WHEN $3 THEN created_at+interval '5 minutes' ELSE clock_timestamp() END FROM queued`, user, id, state == "processing")
	return err
}
