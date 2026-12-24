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
	if cfg.Media.BudgetBytes != 10<<30 || cfg.Media.MinFreeBytes != 1<<30 || cfg.Media.MinFreeInodes != 4096 {
		t.Fatal("unexpected capacity defaults")
	}
	for _, key := range []string{"MEDIA_BUDGET_MIB", "MEDIA_MIN_FREE_MIB", "MEDIA_MIN_FREE_INODES"} {
		env[key] = "0"
		if _, err := loadMap(env); err == nil {
			t.Fatal("accepted zero", key)
		}
		delete(env, key)
	}
	env["ACTIVITY_UPLOADS_ENABLED"] = "on"
	if _, err := loadMap(env); err == nil {
		t.Fatal("accepted invalid switch")
	}
}
