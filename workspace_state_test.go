package main

import (
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"testing"
)

func chdirForTest(t *testing.T, dir string) {
	t.Helper()
	previous, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chdir(dir); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := os.Chdir(previous); err != nil {
			t.Errorf("restore working directory: %v", err)
		}
	})
}

func TestShouldWatchWorkspaceDirSkipsAppOwnedDirs(t *testing.T) {
	for _, path := range []string{
		filepath.Join("project", ".mervcode"),
		filepath.Join("project", "logs"),
		filepath.Join("project", "node_modules"),
		filepath.Join("project", "build"),
	} {
		if shouldWatchWorkspaceDir(path) {
			t.Errorf("shouldWatchWorkspaceDir(%q) = true, want false", path)
		}
	}
	for _, path := range []string{
		filepath.Join("project", "src"),
		filepath.Join("project", "docs"),
	} {
		if !shouldWatchWorkspaceDir(path) {
			t.Errorf("shouldWatchWorkspaceDir(%q) = false, want true", path)
		}
	}
}

func TestReadWorkspaceRegistryRecoversFromTrailingFragment(t *testing.T) {
	root := t.TempDir()
	chdirForTest(t, root)

	stateDir := filepath.Join(root, ".mervcode")
	if err := os.MkdirAll(stateDir, 0o755); err != nil {
		t.Fatal(err)
	}
	// A complete document followed by the tail of a second, truncated one -
	// exactly what the old non-atomic read-modify-write could leave behind.
	corrupt := `{
  "version": 1,
  "projects": {
    "/work/demo": {
      "rootPath": "/work/demo",
      "name": "demo",
      "tabs": [],
      "openDirs": []
    }
  }
}
8-07T17:58:57Z"
    }
  }
}
`
	if err := os.WriteFile(filepath.Join(stateDir, "workspaces.json"), []byte(corrupt), 0o644); err != nil {
		t.Fatal(err)
	}

	registry, err := readWorkspaceRegistry()
	if err != nil {
		t.Fatalf("readWorkspaceRegistry: %v", err)
	}
	if _, ok := registry.Projects["/work/demo"]; !ok {
		t.Fatalf("complete leading document was not recovered: %+v", registry.Projects)
	}
}

func TestReadWorkspaceRegistryBacksUpUnreadableFile(t *testing.T) {
	root := t.TempDir()
	chdirForTest(t, root)

	stateDir := filepath.Join(root, ".mervcode")
	if err := os.MkdirAll(stateDir, 0o755); err != nil {
		t.Fatal(err)
	}
	statePath := filepath.Join(stateDir, "workspaces.json")
	if err := os.WriteFile(statePath, []byte("not json at all"), 0o644); err != nil {
		t.Fatal(err)
	}

	registry, err := readWorkspaceRegistry()
	if err != nil {
		t.Fatalf("readWorkspaceRegistry should recover, got %v", err)
	}
	if len(registry.Projects) != 0 {
		t.Fatalf("expected empty registry, got %+v", registry.Projects)
	}
	if _, err := os.Stat(statePath); !os.IsNotExist(err) {
		t.Fatalf("corrupt registry was not moved aside (stat err = %v)", err)
	}
	backups, err := filepath.Glob(statePath + ".corrupt-*")
	if err != nil {
		t.Fatal(err)
	}
	if len(backups) != 1 {
		t.Fatalf("expected one .corrupt backup, got %v", backups)
	}
}

func TestProjectWorkspaceStatePreservesOpenDirOrder(t *testing.T) {
	root := t.TempDir()
	chdirForTest(t, root)

	projectDir := filepath.Join(root, "project")
	if err := os.MkdirAll(projectDir, 0o755); err != nil {
		t.Fatal(err)
	}
	zeta := filepath.Join(projectDir, "zeta")
	alpha := filepath.Join(projectDir, "alpha")

	app := NewApp()
	if err := app.SaveProjectWorkspaceState(ProjectWorkspaceState{
		RootPath: projectDir,
		Name:     "project",
		OpenDirs: []string{zeta, alpha, zeta},
	}); err != nil {
		t.Fatalf("SaveProjectWorkspaceState: %v", err)
	}

	state, err := app.LoadProjectWorkspaceState(projectDir)
	if err != nil {
		t.Fatalf("LoadProjectWorkspaceState: %v", err)
	}
	want := []string{zeta, alpha}
	if len(state.OpenDirs) != len(want) {
		t.Fatalf("OpenDirs = %v, want %v", state.OpenDirs, want)
	}
	for i := range want {
		if state.OpenDirs[i] != want[i] {
			t.Fatalf("OpenDirs = %v, want %v", state.OpenDirs, want)
		}
	}
}

func TestSaveProjectWorkspaceStateSerializesConcurrentWrites(t *testing.T) {
	root := t.TempDir()
	chdirForTest(t, root)

	const projects = 8
	dirs := make([]string, projects)
	for i := 0; i < projects; i++ {
		dir := filepath.Join(root, fmt.Sprintf("project-%d", i))
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
		dirs[i] = dir
	}

	app := NewApp()
	var wg sync.WaitGroup
	errs := make(chan error, projects)
	for _, dir := range dirs {
		wg.Add(1)
		go func(dir string) {
			defer wg.Done()
			if err := app.SaveProjectWorkspaceState(ProjectWorkspaceState{
				RootPath: dir,
				Name:     filepath.Base(dir),
			}); err != nil {
				errs <- err
			}
		}(dir)
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Errorf("SaveProjectWorkspaceState: %v", err)
	}

	registry, err := readWorkspaceRegistry()
	if err != nil {
		t.Fatalf("readWorkspaceRegistry: %v", err)
	}
	if len(registry.Projects) != projects {
		t.Fatalf("lost concurrent saves: got %d projects, want %d", len(registry.Projects), projects)
	}
	for _, dir := range dirs {
		if _, ok := registry.Projects[dir]; !ok {
			t.Errorf("missing project %s after concurrent saves", dir)
		}
	}
}

func TestProjectWorkspaceStateRoundTripsEditorState(t *testing.T) {
	root := t.TempDir()
	chdirForTest(t, root)

	projectDir := filepath.Join(root, "project")
	if err := os.MkdirAll(projectDir, 0o755); err != nil {
		t.Fatal(err)
	}
	editor := filepath.Join(projectDir, "main.go")

	app := NewApp()
	if err := app.SaveProjectWorkspaceState(ProjectWorkspaceState{
		RootPath: projectDir,
		Name:     "project",
		EditorState: map[string]WorkspaceEditorState{
			editor: {
				Line:   42,
				Column: 7,
				Selection: &WorkspaceSelection{
					StartLineNumber: 40,
					StartColumn:     2,
					EndLineNumber:   44,
					EndColumn:       9,
				},
				ScrollTop:  312.5,
				ScrollLeft: 12,
			},
		},
	}); err != nil {
		t.Fatalf("SaveProjectWorkspaceState: %v", err)
	}

	state, err := app.LoadProjectWorkspaceState(projectDir)
	if err != nil {
		t.Fatalf("LoadProjectWorkspaceState: %v", err)
	}
	got, ok := state.EditorState[editor]
	if !ok {
		t.Fatalf("EditorState is missing %q: %#v", editor, state.EditorState)
	}
	if got.Line != 42 || got.Column != 7 || got.ScrollTop != 312.5 || got.ScrollLeft != 12 {
		t.Fatalf("editor state = %+v, want line 42 col 7 scroll 312.5/12", got)
	}
	want := WorkspaceSelection{StartLineNumber: 40, StartColumn: 2, EndLineNumber: 44, EndColumn: 9}
	if got.Selection == nil || *got.Selection != want {
		t.Fatalf("selection = %+v, want %+v", got.Selection, want)
	}
}

func TestNormalizeProjectWorkspaceStateDropsUnusableEditorState(t *testing.T) {
	root := t.TempDir()
	project := newProjectWorkspaceState(root)
	project.EditorState = map[string]WorkspaceEditorState{
		filepath.Join(root, "ok.go"):        {Line: 3, Column: 4},
		filepath.Join(root, "no-cursor.go"): {Line: 0, Column: 0},
		filepath.Join(root, "collapsed.go"): {Line: 5, Column: 1, Selection: &WorkspaceSelection{
			StartLineNumber: 5, StartColumn: 1, EndLineNumber: 5, EndColumn: 1,
		}},
		filepath.Join(root, "bad-range.go"): {Line: 5, Column: 1, Selection: &WorkspaceSelection{
			StartLineNumber: 0, StartColumn: 0, EndLineNumber: 2, EndColumn: 2,
		}},
		filepath.Join(root, "scrolled.go"): {Line: 9, Column: 2, ScrollTop: -4, ScrollLeft: -1},
		"":                                 {Line: 1, Column: 1},
	}
	normalizeProjectWorkspaceState(project, root)

	if _, ok := project.EditorState[filepath.Join(root, "no-cursor.go")]; ok {
		t.Error("an entry without a cursor survived normalization")
	}
	if _, ok := project.EditorState[""]; ok {
		t.Error("an entry with an empty path survived normalization")
	}
	if got := project.EditorState[filepath.Join(root, "collapsed.go")]; got.Selection != nil {
		t.Errorf("a collapsed selection survived: %+v", got.Selection)
	}
	if got := project.EditorState[filepath.Join(root, "bad-range.go")]; got.Selection != nil {
		t.Errorf("an out-of-range selection survived: %+v", got.Selection)
	}
	if got := project.EditorState[filepath.Join(root, "scrolled.go")]; got.ScrollTop != 0 || got.ScrollLeft != 0 {
		t.Errorf("a negative scroll offset survived: %+v", got)
	}
	if got := project.EditorState[filepath.Join(root, "ok.go")]; got.Line != 3 || got.Column != 4 {
		t.Errorf("a valid entry became %+v, want line 3 col 4", got)
	}
}
