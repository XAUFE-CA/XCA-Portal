package media

import (
	"bytes"
	"encoding/binary"
	"errors"
	"hash/crc32"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"testing"
)

func testPNG(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	img.SetNRGBA(0, 0, color.NRGBA{R: 200, B: 100, A: 100})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func chunk(kind string, data []byte) []byte {
	buf := make([]byte, 12+len(data))
	binary.BigEndian.PutUint32(buf, uint32(len(data)))
	copy(buf[4:], kind)
	copy(buf[8:], data)
	binary.BigEndian.PutUint32(buf[8+len(data):], crc32.ChecksumIEEE(buf[4:8+len(data)]))
	return buf
}

func TestReencodeDropsMetadataAndPreservesTransparency(t *testing.T) {
	original := testPNG(t, 16, 9)
	meta := []byte("Comment\x00private-device")
	data := bytes.Join([][]byte{original[:33], chunk("tEXt", meta), original[33:]}, nil)
	in, err := Inspect(data, "image/png", Gallery)
	if err != nil {
		t.Fatal(err)
	}
	out, err := in.Encode()
	if err != nil || bytes.Contains(out.Data, meta) || out.Type != "image/webp" || len(out.Data) > MaxBytes {
		t.Fatalf("PNG to WebP: %v", err)
	}
	got, format, err := image.Decode(bytes.NewReader(out.Data))
	if err != nil || format != "webp" || got.Bounds() != image.Rect(0, 0, 16, 9) {
		t.Fatalf("invalid WebP from PNG: %v", err)
	}
	if _, _, _, a := got.At(0, 0).RGBA(); a != 100*257 {
		t.Fatal("partial transparency changed")
	}
	if _, _, _, a := got.At(1, 0).RGBA(); a != 0 {
		t.Fatal("fully transparent pixel changed")
	}
	var jpg bytes.Buffer
	if err := jpeg.Encode(&jpg, got, nil); err != nil {
		t.Fatal(err)
	}
	app := append([]byte{0xff, 0xe1, 0, byte(len(meta) + 2)}, meta...)
	data = bytes.Join([][]byte{jpg.Bytes()[:2], app, jpg.Bytes()[2:]}, nil)
	in, err = Inspect(data, "image/jpeg", Gallery)
	if err != nil {
		t.Fatal(err)
	}
	out, err = in.Encode()
	if err != nil || bytes.Contains(out.Data, meta) || out.Type != "image/webp" || len(out.Data) > MaxBytes {
		t.Fatalf("JPEG to WebP: %v", err)
	}
	got, format, err = image.Decode(bytes.NewReader(out.Data))
	if err != nil || format != "webp" || got.Bounds() != image.Rect(0, 0, 16, 9) {
		t.Fatalf("invalid WebP from JPEG: %v", err)
	}
	if _, _, _, a := got.At(0, 0).RGBA(); a != 65535 {
		t.Fatal("opaque image gained transparency")
	}
	if _, err := Inspect(bytes.Repeat(data, 2), "image/jpeg", Gallery); !errors.Is(err, ErrInvalid) {
		t.Fatal("accepted multiple JPEGs")
	}
}

func TestImageEnvelope(t *testing.T) {
	data := testPNG(t, 16, 9)
	large := testPNG(t, 1600, 900)
	if _, err := Inspect(large, "image/png", Activity); err != nil {
		t.Fatal(err)
	}
	if _, err := Inspect(testPNG(t, 1280, 720), "image/png", Gallery); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name string
		body []byte
		kind string
		want error
	}{
		{"mismatched", data, "image/jpeg", ErrFormat},
		{"unsupported", []byte("<svg></svg>"), "image/svg+xml", ErrFormat},
		{"truncated", data[:len(data)-1], "image/png", ErrInvalid},
		{"multiple", bytes.Repeat(data, 2), "image/png", ErrInvalid},
		{"animated", bytes.Join([][]byte{data[:33], chunk("acTL", []byte{0, 0, 0, 2, 0, 0, 0, 0}), data[33:]}, nil), "image/png", ErrInvalid},
		{"oversized", large, "image/png", ErrInvalid},
		{"wrong ratio", testPNG(t, 16, 16), "image/png", ErrInvalid},
		{"byte cap", make([]byte, MaxBytes+1), "image/png", ErrTooLarge},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := Inspect(tc.body, tc.kind, Gallery); !errors.Is(err, tc.want) {
				t.Fatalf("got %v", err)
			}
		})
	}
	data[len(data)-16] ^= 1
	input, err := Inspect(data, "image/png", Gallery)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = input.Encode(); !errors.Is(err, ErrInvalid) {
		t.Fatal("accepted corrupt pixel data")
	}
}
