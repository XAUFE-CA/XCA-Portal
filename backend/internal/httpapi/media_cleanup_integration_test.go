//go:build integration

package httpapi

import (
	"bytes"
	"os"
	"testing"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/media"
)

func TestMediaLateWriteRecovery(t *testing.T) {
	f := mediaSetup(t)
	ctx := t.Context()
	v := media.Volume(f.cfg.Media.Root)
	body := samplePNG(t, 100)
	dead := receiptID(t, f.check(t, f.author, f.user, "PUT", covers+firstUpload, body, 201))
	live := receiptID(t, f.check(t, f.author, f.user, "PUT", covers+nextUpload, body, 201))
	var key string
	if err := f.pool.QueryRow(ctx, `SELECT object_key FROM media.images WHERE id=$1`, dead).Scan(&key); err != nil {
		t.Fatal(err)
	}
	f.check(t, f.author, f.user, "DELETE", uploads+firstUpload, nil, 204)
	done := make(chan error, 2)
	for range 2 {
		go func() { done <- v.Cleanup(ctx, f.pool) }()
	}
	f.check(t, f.author, f.user, "POST", projectsPath, submission(live), 200)
	for range 2 {
		if err := <-done; err != nil {
			t.Fatal(err)
		}
	}
	// A private object restored after deletion must not be read or left on disk indefinitely.
	// 已删除文件迟到或从备份重现时，既不可读取，也不能永久遗留。
	if err := v.Put(key, body); err != nil {
		t.Fatal(err)
	}
	if err := v.Put(firstUpload, body); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		go func() { done <- v.Reconcile(ctx, f.pool, f.cfg.DependencyTimeout) }()
	}
	for range 2 {
		if err := <-done; err != nil {
			t.Fatal(err)
		}
	}
	f.check(t, f.author, "", "GET", images+dead, nil, 404)
	if err := v.Cleanup(ctx, f.pool); err != nil {
		t.Fatal(err)
	}
	f.check(t, f.author, "", "GET", images+live, nil, 200)
	files, err := os.ReadDir(string(v))
	if err != nil || len(files) != 2 {
		t.Fatal("expected the bound file and the unowned file")
	}
	other, err := os.ReadFile(string(v) + "/" + firstUpload)
	if err != nil || !bytes.Equal(other, body) {
		t.Fatal("unowned object changed")
	}
}
