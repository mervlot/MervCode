package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

// Settings persistence.
//
// Settings used to live only in the webview's localStorage, which the backend
// cannot see: they could not be exported, they were per-webview-profile, and
// there was no way to have per-project overrides. They now live in a JSON file
// under the user's config directory, with an optional workspace layer at
// <root>/.mervcode/settings.json merged over it - the same layering VS Code
// uses (user settings, then workspace settings; objects merge, scalars
// replace). See docs/AUDIT_SUGGESTIONS.md §4 and the user/workspace settings
// docs referenced there.
const (
	settingsFileName      = "settings.json"
	settingsDirName       = "mervcode"
	workspaceSettingsDir  = ".mervcode"
	latestSchemaVersion   = 1
	settingsMaxBytes      = 1 << 20 // 1 MB is far beyond any real settings file
	userOnlySettingPrefix = "terminal."
)

var settingsMu sync.Mutex

// settingsFilePath is the user-level settings file.
func settingsFilePath() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, settingsDirName, settingsFileName), nil
}

// workspaceSettingsPath is the optional per-project override file.
func workspaceSettingsPath(root string) (string, error) {
	root = strings.TrimSpace(root)
	if root == "" {
		return "", errors.New("a workspace root is required for workspace settings")
	}
	abs, err := filepath.Abs(root)
	if err != nil {
		return "", err
	}
	return filepath.Join(abs, workspaceSettingsDir, settingsFileName), nil
}

// readSettingsFile returns the file's contents, or "" when it does not exist.
func readSettingsFile(path string) (string, error) {
	info, err := os.Stat(path)
	if err != nil {
		if os.IsNotExist(err) {
			return "", nil
		}
		return "", err
	}
	if info.Size() > settingsMaxBytes {
		return "", fmt.Errorf("settings file %s is too large (%d bytes)", path, info.Size())
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}
	return string(data), nil
}

// writeSettingsFile writes atomically: a temp file in the same directory plus a
// rename, so a crash mid-write can never leave a truncated settings file that
// the next launch fails to parse.
func writeSettingsFile(path, contents string) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".settings-*.json")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	defer func() { _ = os.Remove(tmpName) }()

	if _, err := tmp.WriteString(contents); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmpName, path)
}

// GetSettings returns the user-level settings JSON, or an empty string when
// nothing has been saved yet.
func (a *App) GetSettings() (string, error) {
	settingsMu.Lock()
	defer settingsMu.Unlock()

	path, err := settingsFilePath()
	if err != nil {
		return "", err
	}
	return readSettingsFile(path)
}

// SaveSettings stores the user-level settings JSON. The payload is validated as
// a JSON object and pretty-printed; unknown keys are preserved so a downgrade
// never destroys settings.
func (a *App) SaveSettings(raw string) error {
	settingsMu.Lock()
	defer settingsMu.Unlock()

	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return errors.New("settings payload is empty")
	}
	var parsed map[string]any
	if err := json.Unmarshal([]byte(trimmed), &parsed); err != nil {
		return fmt.Errorf("settings payload is not a JSON object: %w", err)
	}
	out, err := json.MarshalIndent(parsed, "", "  ")
	if err != nil {
		return err
	}
	path, err := settingsFilePath()
	if err != nil {
		return err
	}
	return writeSettingsFile(path, string(out)+"\n")
}

// GetWorkspaceSettings returns the workspace layer for root, or "" when the
// project has none.
func (a *App) GetWorkspaceSettings(root string) (string, error) {
	settingsMu.Lock()
	defer settingsMu.Unlock()

	path, err := workspaceSettingsPath(root)
	if err != nil {
		return "", err
	}
	return readSettingsFile(path)
}

// SaveWorkspaceSettings writes the workspace layer. Keys the workspace must not
// be able to set (paths to executables, the terminal shell) are dropped: a
// repository you open must not be able to choose which binary MervCode runs.
func (a *App) SaveWorkspaceSettings(root, raw string) error {
	settingsMu.Lock()
	defer settingsMu.Unlock()

	path, err := workspaceSettingsPath(root)
	if err != nil {
		return err
	}
	parsed, err := parseSettingsObject(raw)
	if err != nil {
		return err
	}
	dropUserOnlySettings(parsed)
	out, err := json.MarshalIndent(parsed, "", "  ")
	if err != nil {
		return err
	}
	return writeSettingsFile(path, string(out)+"\n")
}

// MergeSettings combines the user and workspace layers: workspace values win,
// objects merge key by key, and user-only keys are ignored in the workspace
// layer. An empty layer on either side is a no-op.
func (a *App) MergeSettings(userRaw, workspaceRaw string) (string, error) {
	user, err := parseSettingsObject(userRaw)
	if err != nil {
		return "", fmt.Errorf("user settings: %w", err)
	}
	workspace, err := parseSettingsObject(workspaceRaw)
	if err != nil {
		return "", fmt.Errorf("workspace settings: %w", err)
	}
	dropUserOnlySettings(workspace)
	merged := mergeObjects(user, workspace)
	out, err := json.MarshalIndent(merged, "", "  ")
	if err != nil {
		return "", err
	}
	return string(out), nil
}

// ExportSettings writes the user settings to path (the frontend's "Export").
func (a *App) ExportSettings(path string) error {
	raw, err := a.GetSettings()
	if err != nil {
		return err
	}
	if strings.TrimSpace(raw) == "" {
		return errors.New("there are no saved settings to export")
	}
	return writeSettingsFile(path, raw)
}

// ImportSettings replaces the user settings with the file at path.
func (a *App) ImportSettings(path string) error {
	raw, err := readSettingsFile(path)
	if err != nil {
		return err
	}
	return a.SaveSettings(raw)
}

func parseSettingsObject(raw string) (map[string]any, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return map[string]any{}, nil
	}
	var parsed map[string]any
	if err := json.Unmarshal([]byte(trimmed), &parsed); err != nil {
		return nil, err
	}
	if parsed == nil {
		return map[string]any{}, nil
	}
	return parsed, nil
}

// mergeObjects deep-merges b over a: scalars and arrays from b replace a's,
// nested objects merge recursively. This mirrors VS Code's rule that object
// settings combine across scopes while everything else is overridden.
func mergeObjects(a, b map[string]any) map[string]any {
	out := make(map[string]any, len(a)+len(b))
	for k, v := range a {
		out[k] = v
	}
	for k, v := range b {
		if existing, ok := out[k]; ok {
			left, leftOK := existing.(map[string]any)
			right, rightOK := v.(map[string]any)
			if leftOK && rightOK {
				out[k] = mergeObjects(left, right)
				continue
			}
		}
		out[k] = v
	}
	return out
}

// dropUserOnlySettings removes keys a workspace layer is not allowed to set.
// Paths to executables and the terminal shell are machine-local decisions.
func dropUserOnlySettings(settings map[string]any) {
	for key := range settings {
		if key == "defaultShell" || strings.HasPrefix(key, userOnlySettingPrefix) {
			delete(settings, key)
		}
	}
}
