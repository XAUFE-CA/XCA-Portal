package config

import "testing"

func TestPrivateMediaConfiguration(t *testing.T) {
	env := testEnv()
	if cfg, err := loadMap(env); err != nil || cfg.Media != (MediaConfig{}) {
		t.Fatal("uploads must be opt-in")
	}
	env["GALLERY_UPLOADS_ENABLED"] = "true"
	for _, root := range []string{"", "public", "./images"} {
		env["MEDIA_ROOT"] = root
		if _, err := loadMap(env); err == nil {
			t.Fatal("accepted non-absolute media root")
		}
	}
	env["MEDIA_ROOT"] = t.TempDir()
	cfg, err := loadMap(env)
	if err != nil || !cfg.Media.Gallery || cfg.Media.Activity || cfg.Media.Root != env["MEDIA_ROOT"] {
		t.Fatal("invalid gallery switch")
	}
	env["GALLERY_UPLOADS_ENABLED"] = "false"
	env["ACTIVITY_UPLOADS_ENABLED"] = "true"
	cfg, err = loadMap(env)
	if err != nil || cfg.Media.Gallery || !cfg.Media.Activity {
		t.Fatal("invalid activity switch")
	}
	env["ACTIVITY_UPLOADS_ENABLED"] = "on"
	if _, err := loadMap(env); err == nil {
		t.Fatal("accepted invalid switch")
	}
}
