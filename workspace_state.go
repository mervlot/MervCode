package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"time"
)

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
	UpdatedAt  string                             `json:"updatedAt"`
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

	registry, err := readWorkspaceRegistry()
	if err != nil {
		return err
	}

	normalizeProjectWorkspaceState(&project, rootPath)
	project.UpdatedAt = time.Now().UTC().Format(time.RFC3339)

	registry.LastOpenedRoot = rootPath
	registry.Projects[rootPath] = &project

	return writeWorkspaceRegistry(registry)
}

func workspaceStatePath() (string, error) {
	cwd, err := os.Getwd()
	if err != nil {
		return "", err
	}
	return filepath.Join(cwd, ".mervcode", "workspaces.json"), nil
}

func readWorkspaceRegistry() (*WorkspaceRegistry, error) {
	path, err := workspaceStatePath()
	if err != nil {
		return nil, err
	}

	registry := &WorkspaceRegistry{
		Version:  workspaceStateVersion,
		Projects: map[string]*ProjectWorkspaceState{},
	}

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

	if err := json.Unmarshal(data, registry); err != nil {
		return nil, fmt.Errorf("parse workspace registry: %w", err)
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

func writeWorkspaceRegistry(registry *WorkspaceRegistry) error {
	path, err := workspaceStatePath()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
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
	return os.WriteFile(path, data, 0o644)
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
	sort.Strings(out)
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
