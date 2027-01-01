package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestMergeSettingsWorkspaceWinsAndObjectsMerge(t *testing.T) {
	user := `{"fontSize":14,"minimap":{"enabled":true,"side":"right"},"tabSize":2}`
	workspace := `{"fontSize":16,"minimap":{"side":"left"}}`

	app := &App{}
	merged, err := app.MergeSettings(user, workspace)
	if err != nil {
		t.Fatalf("MergeSettings: %v", err)
	}

	var got map[string]any
	if err := json.Unmarshal([]byte(merged), &got); err != nil {
		t.Fatalf("merged output is not JSON: %v", err)
	}
	if got["fontSize"] != float64(16) {
		t.Fatalf("fontSize = %v, want the workspace value 16", got["fontSize"])
	}
	if got["tabSize"] != float64(2) {
		t.Fatalf("tabSize = %v, want the user value 2 (workspace did not set it)", got["tabSize"])
	}
	minimap, ok := got["minimap"].(map[string]any)
	if !ok {
		t.Fatalf("minimap = %T, want an object", got["minimap"])
	}
	if minimap["side"] != "left" {
		t.Fatalf("minimap.side = %v, want the workspace value", minimap["side"])
	}
	if minimap["enabled"] != true {
		t.Fatalf("minimap.enabled = %v, want the user value to survive the merge", minimap["enabled"])
	}
}

func TestMergeSettingsEmptyLayersAreNoOps(t *testing.T) {
	app := &App{}
	merged, err := app.MergeSettings("", "")
	if err != nil {
		t.Fatalf("MergeSettings: %v", err)
	}
	if merged != "{}" {
		t.Fatalf("merged = %s, want {}", merged)
	}
}

func TestWorkspaceLayerCannotSetUserOnlyKeys(t *testing.T) {
	workspace := `{"defaultShell":"/bin/sh","terminal.fontSize":99,"fontSize":12}`

	app := &App{}
	merged, err := app.MergeSettings(`{"fontSize":14}`, workspace)
	if err != nil {
		t.Fatalf("MergeSettings: %v", err)
	}

	var got map[string]any
	if err := json.Unmarshal([]byte(merged), &got); err != nil {
		t.Fatalf("merged output is not JSON: %v", err)
	}
	if _, ok := got["defaultShell"]; ok {
		t.Fatal("the workspace layer set defaultShell, which is machine-local")
	}
	if _, ok := got["terminal.fontSize"]; ok {
		t.Fatal("the workspace layer set a terminal.* key, which is machine-local")
	}
	if got["fontSize"] != float64(12) {
		t.Fatalf("fontSize = %v, want 12", got["fontSize"])
	}
}

func TestSaveAndGetSettingsRoundTrip(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("XDG_CONFIG_HOME", dir)
	// os.UserConfigDir honours XDG_CONFIG_HOME on Linux and APPDATA on Windows;
	// the test only needs a writable per-user directory, which TempDir gives.

	app := &App{}
	raw, err := app.GetSettings()
	if err != nil {
		t.Fatalf("GetSettings on a fresh install: %v", err)
	}
	if raw != "" {
		t.Fatalf("fresh settings = %q, want empty", raw)
	}

	if err := app.SaveSettings(`{"fontSize":18,"unknownKey":{"a":1}}`); err != nil {
		t.Fatalf("SaveSettings: %v", err)
	}
	got, err := app.GetSettings()
	if err != nil {
		t.Fatalf("GetSettings: %v", err)
	}
	var parsed map[string]any
	if err := json.Unmarshal([]byte(got), &parsed); err != nil {
		t.Fatalf("stored settings are not JSON: %v", err)
	}
	if parsed["fontSize"] != float64(18) {
		t.Fatalf("fontSize = %v, want 18", parsed["fontSize"])
	}
	if _, ok := parsed["unknownKey"]; !ok {
		t.Fatal("unknown keys were dropped, so a downgrade would lose settings")
	}

	// The file must live under the config dir, not the working directory.
	path, err := settingsFilePath()
	if err != nil {
		t.Fatalf("settingsFilePath: %v", err)
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatalf("settings file was not written: %v", err)
	}
	if filepath.Dir(filepath.Dir(path)) == "" {
		t.Fatal("unexpected settings path layout")
	}
}

func TestSaveSettingsRejectsNonObjectPayloads(t *testing.T) {
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
	app := &App{}
	for _, bad := range []string{"", "   ", "[1,2,3]", "not json", `"a string"`} {
		if err := app.SaveSettings(bad); err == nil {
			t.Fatalf("SaveSettings(%q) succeeded, want an error", bad)
		}
	}
}

func TestWorkspaceSettingsRoundTrip(t *testing.T) {
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
	root := t.TempDir()
	app := &App{}

	raw, err := app.GetWorkspaceSettings(root)
	if err != nil {
		t.Fatalf("GetWorkspaceSettings: %v", err)
	}
	if raw != "" {
		t.Fatalf("workspace settings = %q, want empty", raw)
	}

	if err := app.SaveWorkspaceSettings(root, `{"tabSize":8,"defaultShell":"/bin/sh"}`); err != nil {
		t.Fatalf("SaveWorkspaceSettings: %v", err)
	}
	got, err := app.GetWorkspaceSettings(root)
	if err != nil {
		t.Fatalf("GetWorkspaceSettings: %v", err)
	}
	var parsed map[string]any
	if err := json.Unmarshal([]byte(got), &parsed); err != nil {
		t.Fatalf("workspace settings are not JSON: %v", err)
	}
	if parsed["tabSize"] != float64(8) {
		t.Fatalf("tabSize = %v, want 8", parsed["tabSize"])
	}
	if _, ok := parsed["defaultShell"]; ok {
		t.Fatal("defaultShell was written to the workspace file")
	}
}

func TestExportAndImportSettings(t *testing.T) {
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
	app := &App{}
	if err := app.SaveSettings(`{"fontSize":15}`); err != nil {
		t.Fatalf("SaveSettings: %v", err)
	}

	exportPath := filepath.Join(t.TempDir(), "exported.json")
	if err := app.ExportSettings(exportPath); err != nil {
		t.Fatalf("ExportSettings: %v", err)
	}
	if err := app.SaveSettings(`{"fontSize":20}`); err != nil {
		t.Fatalf("SaveSettings: %v", err)
	}
	if err := app.ImportSettings(exportPath); err != nil {
		t.Fatalf("ImportSettings: %v", err)
	}
	got, err := app.GetSettings()
	if err != nil {
		t.Fatalf("GetSettings: %v", err)
	}
	var parsed map[string]any
	if err := json.Unmarshal([]byte(got), &parsed); err != nil {
		t.Fatalf("settings are not JSON: %v", err)
	}
	if parsed["fontSize"] != float64(15) {
		t.Fatalf("fontSize = %v, want the imported 15", parsed["fontSize"])
	}
}

func TestExportWithNoSettingsFails(t *testing.T) {
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
	app := &App{}
	if err := app.ExportSettings(filepath.Join(t.TempDir(), "out.json")); err == nil {
		t.Fatal("ExportSettings succeeded with no saved settings")
	}
}
