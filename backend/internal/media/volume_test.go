package media

import (
	"errors"
	"io"
	"io/fs"
	"testing"
)

func TestPrivateVolumeExclusiveCreation(t *testing.T) {
	v := Volume(t.TempDir())
	key := "1d797d86-108d-4da8-899d-bf672c161090"
	if err := v.Put("../outside", []byte("original")); !errors.Is(err, fs.ErrInvalid) {
		t.Fatalf("invalid key: %v", err)
	}
	if err := v.Put(key, []byte("original")); err != nil {
		t.Fatal(err)
	}
	if err := v.Put(key, []byte("replaced")); !errors.Is(err, fs.ErrExist) {
		t.Fatalf("overwrote object: %v", err)
	}
	if _, err := v.Open(Object{Key: key, Bytes: 7}); !errors.Is(err, fs.ErrInvalid) {
		t.Fatalf("accepted mismatched size: %v", err)
	}
	file, err := v.Open(Object{Key: key, Bytes: 8})
	if err != nil {
		t.Fatal(err)
	}
	got, err := io.ReadAll(file)
	file.Close()
	if err != nil || string(got) != "original" {
		t.Fatalf("wrong contents: %v", err)
	}
	for range 2 {
		if err := v.remove(key); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := v.Open(Object{Key: key, Bytes: 8}); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("file still visible: %v", err)
	}
}
