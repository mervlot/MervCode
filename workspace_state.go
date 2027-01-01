package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"time"
)

// SaveProjectWorkspaceState does a read-modify-write of a single shared
// registry file. Without serialization, concurrent saves raced and could
// interleave partial data into workspaces.json - the file has been observed
// containing one complete JSON document followed by a truncated fragment.
var workspaceRegistryMu sync.RWMutex

const workspaceStateVersion = 1

type WorkspaceRegistry struct {
	Version        int                               `json:"version"`
	LastOpenedRoot string                            `json:"lastOpenedRoot,omitempty"`
	Projects       map[string]*ProjectWorkspaceState `json:"projects"`
}

type ProjectWorkspaceState struct {
	RootPath   string                             `json:"rootPath"`
	Name       string                             `json:"name"`
	ActivePath string                             `json:"activePath,omitempty"`
	Tabs       []WorkspaceFileTab                 `json:"tabs"`
	OpenDirs   []string                           `json:"openDirs"`
	Toolchains map[string]WorkspaceToolchainState `json:"toolchains"`
	// EditorState is the per-file cursor, primary selection and scroll
	// offset, keyed by absolute path, so reopening a file (or restarting the
	// app) lands where the user left off instead of at line 1.
	EditorState map[string]WorkspaceEditorState `json:"editorState,omitempty"`
	// ProjectType is one of the predefined project types (see project_types.go);
	// empty means a plain folder. It decides which toolchain panel the sidebar
	// shows and is what the project picker lists.
	ProjectType string `json:"projectType,omitempty"`
	UpdatedAt   string `json:"updatedAt"`
}

type WorkspaceEditorState struct {
	Line       int                 `json:"line"`
	Column     int                 `json:"column"`
	Selection  *WorkspaceSelection `json:"selection,omitempty"`
	ScrollTop  float64             `json:"scrollTop,omitempty"`
	ScrollLeft float64             `json:"scrollLeft,omitempty"`
}

type WorkspaceSelection struct {
	StartLineNumber int `json:"startLineNumber"`
	StartColumn     int `json:"startColumn"`
	EndLineNumber   int `json:"endLineNumber"`
	EndColumn       int `json:"endColumn"`
}

type WorkspaceFileTab struct {
	Name     string `json:"name"`
	Path     string `json:"path"`
	Content  string `json:"content,omitempty"`
	Category string `json:"category,omitempty"`
	IsDir    bool   `json:"isDir"`
}

type WorkspaceToolchainState struct {
	Language  string   `json:"language"`
	LSP       string   `json:"lsp,omitempty"`
	Formatter string   `json:"formatter,omitempty"`
	Linter    string   `json:"linter,omitempty"`
	Markers   []string `json:"markers,omitempty"`
}

type RecentProject struct {
	RootPath  string `json:"rootPath"`
	Name      string `json:"name"`
	UpdatedAt string `json:"updatedAt"`
}

func (a *App) LoadWorkspaceRegistry() (*WorkspaceRegistry, error) {
	registry, err := readWorkspaceRegistry()
	if err != nil {
		return nil, err
	}
	return registry, nil
}

func (a *App) ListRecentProjects() ([]RecentProject, error) {
	registry, err := readWorkspaceRegistry()
	if err != nil {
		return nil, err
	}

	projects := make([]RecentProject, 0, len(registry.Projects))
	for _, project := range registry.Projects {
		projects = append(projects, RecentProject{
			RootPath:  project.RootPath,
			Name:      project.Name,
			UpdatedAt: project.UpdatedAt,
		})
	}
	sort.Slice(projects, func(i, j int) bool {
		return projects[i].UpdatedAt > projects[j].UpdatedAt
	})
	return projects, nil
}

func (a *App) LoadProjectWorkspaceState(rootPath string) (*ProjectWorkspaceState, error) {
	rootPath, err := absoluteDirectory(rootPath)
	if err != nil {
		return nil, err
	}

	registry, err := readWorkspaceRegistry()
	if err != nil {
		return nil, err
	}

	if project, ok := registry.Projects[rootPath]; ok {
		normalizeProjectWorkspaceState(project, rootPath)
		return project, nil
	}

	project := newProjectWorkspaceState(rootPath)
	return project, nil
}

func (a *App) SaveProjectWorkspaceState(project ProjectWorkspaceState) error {
	rootPath, err := absoluteDirectory(project.RootPath)
	if err != nil {
		return err
	}

	// Hold the write lock across the whole read-modify-write so two saves
	// cannot drop each other's project entry.
	workspaceRegistryMu.Lock()
	defer workspaceRegistryMu.Unlock()

	registry, err := readWorkspaceRegistryUnlocked()
	if err != nil {
		return err
	}

	normalizeProjectWorkspaceState(&project, rootPath)
	project.UpdatedAt = time.Now().UTC().Format(time.RFC3339)

	registry.LastOpenedRoot = rootPath
	registry.Projects[rootPath] = &project

	return writeWorkspaceRegistryUnlocked(registry)
}

func workspaceStatePath() (string, error) {
	cwd, err := os.Getwd()
	if err != nil {
		return "", err
	}
	return filepath.Join(cwd, ".mervcode", "workspaces.json"), nil
}

func readWorkspaceRegistry() (*WorkspaceRegistry, error) {
	workspaceRegistryMu.RLock()
	defer workspaceRegistryMu.RUnlock()
	return readWorkspaceRegistryUnlocked()
}

func readWorkspaceRegistryUnlocked() (*WorkspaceRegistry, error) {
	path, err := workspaceStatePath()
	if err != nil {
		return nil, err
	}

	registry := newWorkspaceRegistry()

	data, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return registry, nil
		}
		return nil, fmt.Errorf("read workspace registry: %w", err)
	}
	if len(data) == 0 {
		return registry, nil
	}

	// Decode a single value rather than requiring the whole file to be valid
	// JSON. Older builds wrote the registry non-atomically and could leave a
	// second, truncated document after a complete one; the first document is
	// still exactly the state the app needs.
	if err := json.NewDecoder(bytes.NewReader(data)).Decode(registry); err != nil {
		corruptPath := fmt.Sprintf("%s.corrupt-%d", path, time.Now().Unix())
		if renameErr := os.Rename(path, corruptPath); renameErr != nil {
			log.Printf("[workspace] unreadable registry at %s (backup failed: %v): %v", path, renameErr, err)
		} else {
			log.Printf("[workspace] unreadable registry moved to %s: %v", corruptPath, err)
		}
		return newWorkspaceRegistry(), nil
	}
	if registry.Version == 0 {
		registry.Version = workspaceStateVersion
	}
	if registry.Projects == nil {
		registry.Projects = map[string]*ProjectWorkspaceState{}
	}
	for root, project := range registry.Projects {
		normalizeProjectWorkspaceState(project, root)
	}
	return registry, nil
}

func newWorkspaceRegistry() *WorkspaceRegistry {
	return &WorkspaceRegistry{
		Version:  workspaceStateVersion,
		Projects: map[string]*ProjectWorkspaceState{},
	}
}

func writeWorkspaceRegistryUnlocked(registry *WorkspaceRegistry) error {
	path, err := workspaceStatePath()
	if err != nil {
		return err
	}
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("create workspace registry directory: %w", err)
	}
	registry.Version = workspaceStateVersion
	if registry.Projects == nil {
		registry.Projects = map[string]*ProjectWorkspaceState{}
	}

	data, err := json.MarshalIndent(registry, "", "  ")
	if err != nil {
		return fmt.Errorf("encode workspace registry: %w", err)
	}
	data = append(data, '\n')

	return writeFileAtomic(path, data, 0o644)
}

// writeFileAtomic writes data to a temp file next to path and renames it
// into place. A crash or a second writer can never leave a half-written
// registry behind.
func writeFileAtomic(path string, data []byte, perm os.FileMode) error {
	dir := filepath.Dir(path)
	tmp, err := os.CreateTemp(dir, ".workspaces-*.tmp")
	if err != nil {
		return fmt.Errorf("create workspace registry temp file: %w", err)
	}
	tmpPath := tmp.Name()
	defer func() {
		_ = os.Remove(tmpPath)
	}()

	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return fmt.Errorf("write workspace registry temp file: %w", err)
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return fmt.Errorf("sync workspace registry temp file: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("close workspace registry temp file: %w", err)
	}
	if err := os.Chmod(tmpPath, perm); err != nil {
		return fmt.Errorf("set workspace registry permissions: %w", err)
	}
	if err := os.Rename(tmpPath, path); err != nil {
		return fmt.Errorf("replace workspace registry: %w", err)
	}
	return nil
}

func newProjectWorkspaceState(rootPath string) *ProjectWorkspaceState {
	project := &ProjectWorkspaceState{RootPath: rootPath}
	normalizeProjectWorkspaceState(project, rootPath)
	return project
}

func normalizeProjectWorkspaceState(project *ProjectWorkspaceState, rootPath string) {
	project.RootPath = filepath.Clean(rootPath)
	if project.Name == "" {
		project.Name = filepath.Base(project.RootPath)
		if project.Name == "." || project.Name == string(filepath.Separator) {
			project.Name = project.RootPath
		}
	}
	if project.Tabs == nil {
		project.Tabs = []WorkspaceFileTab{}
	}
	if project.OpenDirs == nil {
		project.OpenDirs = []string{}
	}
	project.OpenDirs = normalizePathList(project.OpenDirs)
	if project.Toolchains == nil {
		project.Toolchains = defaultWorkspaceToolchains()
	} else {
		defaults := defaultWorkspaceToolchains()
		for lang, state := range defaults {
			if _, ok := project.Toolchains[lang]; !ok {
				project.Toolchains[lang] = state
			}
		}
	}
	if project.UpdatedAt == "" {
		project.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
	}
	project.EditorState = normalizeEditorState(project.EditorState)
	project.ProjectType = normalizeProjectType(project.ProjectType)
}

// normalizeEditorState drops entries that could not restore anywhere useful
// (no cursor, non-positive coordinates, a collapsed or out-of-range selection)
// so a hand-edited or older registry can never put the editor in a bad state.
func normalizeEditorState(state map[string]WorkspaceEditorState) map[string]WorkspaceEditorState {
	out := make(map[string]WorkspaceEditorState, len(state))
	for path, entry := range state {
		if path == "" || entry.Line < 1 || entry.Column < 1 {
			continue
		}
		if entry.Selection != nil {
			selection := *entry.Selection
			usable := selection.StartLineNumber >= 1 && selection.StartColumn >= 1 &&
				selection.EndLineNumber >= 1 && selection.EndColumn >= 1
			collapsed := selection.StartLineNumber == selection.EndLineNumber &&
				selection.StartColumn == selection.EndColumn
			if usable && !collapsed {
				entry.Selection = &selection
			} else {
				// A collapsed selection is just the cursor, which Line/Column
				// already carry; an unusable one is dropped rather than clamped.
				entry.Selection = nil
			}
		}
		if entry.ScrollTop < 0 {
			entry.ScrollTop = 0
		}
		if entry.ScrollLeft < 0 {
			entry.ScrollLeft = 0
		}
		out[filepath.Clean(path)] = entry
	}
	return out
}

func normalizePathList(paths []string) []string {
	seen := map[string]bool{}
	out := make([]string, 0, len(paths))
	for _, path := range paths {
		if path == "" {
			continue
		}
		path = filepath.Clean(path)
		if seen[path] {
			continue
		}
		seen[path] = true
		out = append(out, path)
	}
	// Preserve the order folders were opened in so the saved tree state
	// restores exactly as the user left it instead of being re-sorted.
	return out
}

func defaultWorkspaceToolchains() map[string]WorkspaceToolchainState {
	out := make(map[string]WorkspaceToolchainState, len(toolchains))
	for lang, tc := range toolchains {
		state := WorkspaceToolchainState{
			Language: lang,
			Markers:  append([]string{}, tc.Markers...),
		}
		if tc.LSP != nil {
			state.LSP = tc.LSP.Command
		}
		if tc.Formatter != nil {
			state.Formatter = tc.Formatter.Command
		}
		if tc.Linter != nil {
			state.Linter = tc.Linter.Command
		}
		out[lang] = state
	}
	return out
}
