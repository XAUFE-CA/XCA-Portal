package config

import (
	"path/filepath"
	"strings"
)

type MediaConfig struct {
	Root              string
	Gallery, Activity bool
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
	return nil
}
