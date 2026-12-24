package config

import (
	"path/filepath"
	"strconv"
	"strings"
)

type MediaConfig struct {
	Root                                     string
	BudgetBytes, MinFreeBytes, MinFreeInodes int64
	Gallery, Activity                        bool
}

func loadMedia(c *Config, lookup func(string) (string, bool)) error {
	m := &c.Media
	for _, flag := range []struct {
		name  string
		value *bool
	}{
		{"GALLERY_UPLOADS_ENABLED", &m.Gallery},
		{"ACTIVITY_UPLOADS_ENABLED", &m.Activity},
	} {
		switch value(lookup, flag.name, "false") {
		case "true":
			*flag.value = true
		case "false":
		default:
			return invalid(flag.name)
		}
	}
	m.Root = value(lookup, "MEDIA_ROOT", "")
	if m.Root == "" && !m.Gallery && !m.Activity {
		return nil
	}
	clean := filepath.Clean(m.Root)
	if !filepath.IsAbs(clean) || strings.TrimSpace(m.Root) != m.Root || filepath.Dir(clean) == clean {
		return invalid("MEDIA_ROOT")
	}
	m.Root = clean
	for _, setting := range []struct {
		key, fallback string
		scale         int64
		dest          *int64
	}{
		{"MEDIA_BUDGET_MIB", "10240", 1 << 20, &m.BudgetBytes},
		{"MEDIA_MIN_FREE_MIB", "1024", 1 << 20, &m.MinFreeBytes},
		{"MEDIA_MIN_FREE_INODES", "4096", 1, &m.MinFreeInodes},
	} {
		raw := value(lookup, setting.key, setting.fallback)
		n, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || n < 1 || n > 99999999 || strconv.FormatInt(n, 10) != raw {
			return invalid(setting.key)
		}
		*setting.dest = n * setting.scale
	}
	return nil
}
