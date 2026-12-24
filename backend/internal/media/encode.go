package media

import (
	"bytes"
	"encoding/binary"
	"errors"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"net/http"

	"github.com/gen2brain/vpx/webp"
)

const (
	Gallery  = "gallery-thumbnail"
	Activity = "activity-cover"
	MaxBytes = 768 << 10
)

var (
	ErrFormat   = errors.New("unsupported image type")
	ErrInvalid  = errors.New("invalid image data or dimensions")
	ErrTooLarge = errors.New("encoded image too large")
)

type Picture struct {
	Data          []byte
	Type          string
	Width, Height int
}

// DecodeConfig reads only the header. Reject oversized allocations before touching pixels.
// 先读取文件头并检查尺寸，避免为超大图片分配像素缓冲。
func Inspect(data []byte, declared, purpose string) (Picture, error) {
	if len(data) > MaxBytes {
		return Picture{}, ErrTooLarge
	}
	if (declared != "image/jpeg" && declared != "image/png") || http.DetectContentType(data) != declared {
		return Picture{}, ErrFormat
	}
	if declared == "image/png" && !singlePNG(data) || declared == "image/jpeg" && !singleJPEG(data) {
		return Picture{}, ErrInvalid
	}
	config, format, err := image.DecodeConfig(bytes.NewReader(data))
	w, h := config.Width, config.Height
	maxWidth := 1280
	if purpose == Activity {
		maxWidth = 1600
	}
	if err != nil || "image/"+format != declared || w < 16 || h < 9 || w > maxWidth || h > maxWidth*9/16 || w*9 != h*16 {
		return Picture{}, ErrInvalid
	}
	return Picture{data, declared, w, h}, nil
}

// PNG readers can silently ignore animation chunks and bytes after the first image.
// PNG 解码器可能忽略动画数据块和首张图片后的附加内容。
func singlePNG(data []byte) bool {
	for i := 8; i+12 <= len(data); {
		size := binary.BigEndian.Uint32(data[i:])
		if size > uint32(len(data)-i-12) {
			return false
		}
		switch string(data[i+4 : i+8]) {
		case "acTL", "fcTL", "fdAT":
			return false
		case "IEND":
			return size == 0 && i+12 == len(data)
		}
		i += int(size) + 12
	}
	return false
}

// Skip length-delimited segments, including EXIF thumbnails, and stop at the first real EOI.
// 跳过按长度分段的内容（包括相机缩略图），只接受首个图像结束标记位于文件末尾的图片。
func singleJPEG(data []byte) bool {
	for i := 2; i < len(data); {
		skip := bytes.IndexByte(data[i:], 0xff)
		if skip == -1 {
			return false
		}
		i += skip
		for i < len(data) && data[i] == 0xff {
			i++
		}
		if i == len(data) {
			return false
		}
		marker := data[i]
		i++
		switch {
		case marker == 0xd9:
			return i == len(data)
		case marker == 0xd8:
			return false
		case marker == 0 || marker >= 0xd0 && marker <= 0xd7:
			continue
		}
		if i+2 > len(data) {
			return false
		}
		n := int(binary.BigEndian.Uint16(data[i:]))
		if n < 2 || i+n > len(data) {
			return false
		}
		i += n
	}
	return false
}

type cappedBuffer struct{ bytes.Buffer }

func (b *cappedBuffer) Write(data []byte) (int, error) {
	if len(data) > MaxBytes-b.Len() {
		return 0, ErrTooLarge
	}
	return b.Buffer.Write(data)
}

func (input Picture) Encode() (Picture, error) {
	img, format, err := image.Decode(bytes.NewReader(input.Data))
	if err != nil || "image/"+format != input.Type || img.Bounds().Dx() != input.Width || img.Bounds().Dy() != input.Height {
		return Picture{}, ErrInvalid
	}
	// Prefer lossless WebP for PNG. Lowering color quality never discards the alpha plane.
	// PNG 优先转为无损 WebP。降低颜色质量时仍无损保留透明度。
	var out cappedBuffer
	if format == "png" {
		err = webp.Encode(&out, img, webp.EncodeOptions{Lossless: true})
	}
	if format != "png" || errors.Is(err, ErrTooLarge) {
		for _, quality := range []int{88, 78, 66, 50} {
			out.Reset()
			err = webp.Encode(&out, img, webp.EncodeOptions{Quality: quality, Method: webp.DefaultMethod, Threads: 1})
			if !errors.Is(err, ErrTooLarge) {
				break
			}
		}
	}
	if err != nil {
		return Picture{}, err
	}
	cfg, err := webp.DecodeConfig(bytes.NewReader(out.Bytes()))
	if err != nil || cfg.Width != input.Width || cfg.Height != input.Height {
		return Picture{}, ErrInvalid
	}
	input.Data, input.Type = out.Bytes(), "image/webp"
	return input, nil
}
