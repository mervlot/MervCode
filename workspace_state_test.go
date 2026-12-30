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
