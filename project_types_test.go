package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCreateProjectScaffoldsEachPredefinedType(t *testing.T) {
	root := t.TempDir()
	chdirForTest(t, root)
	parent := filepath.Join(root, "projects")
	if err := os.MkdirAll(parent, 0o755); err != nil {
		t.Fatal(err)
	}

	cases := []struct {
		projectType string
		name        string
		wantFiles   []string
		wantInFile  map[string]string
	}{
		{
			projectType: ProjectTypeGo,
			name:        "hello world",
			wantFiles:   []string{"go.mod", "main.go"},
			wantInFile:  map[string]string{"go.mod": "module hello-world", "main.go": "Hello from hello world!"},
		},
		{
			projectType: ProjectTypeJava,
			name:        "demo-app",
			wantFiles:   []string{"Main.java"},
			wantInFile:  map[string]string{"Main.java": "public class DemoApp"},
		},
		{
			projectType: ProjectTypeKotlin,
			name:        "demo",
			wantFiles:   []string{"Main.kt"},
			wantInFile:  map[string]string{"Main.kt": "fun main()"},
		},
		{
			projectType: ProjectTypeAndroid,
			name:        "My App",
			wantFiles: []string{
				"settings.gradle.kts",
				"build.gradle.kts",
				filepath.Join("app", "build.gradle.kts"),
				filepath.Join("app", "src", "main", "AndroidManifest.xml"),
				filepath.Join("app", "src", "main", "java", "com", "example", "myapp", "MainActivity.kt"),
			},
			wantInFile: map[string]string{
				filepath.Join("app", "src", "main", "java", "com", "example", "myapp", "MainActivity.kt"): "package com.example.myapp",
				"settings.gradle.kts": "rootProject.name = \"My App\"",
			},
		},
	}

	app := NewApp()
	for _, testCase := range cases {
		summary, err := app.CreateProject(testCase.projectType, testCase.name, parent)
		if err != nil {
			t.Fatalf("CreateProject(%q): %v", testCase.projectType, err)
		}
		if summary.Type != testCase.projectType {
			t.Errorf("CreateProject(%q) type = %q", testCase.projectType, summary.Type)
		}
		if summary.RootPath != filepath.Join(parent, sanitizeFolderName(testCase.name)) {
			t.Errorf("CreateProject(%q) root = %q", testCase.projectType, summary.RootPath)
		}
		for _, rel := range testCase.wantFiles {
			data, err := os.ReadFile(filepath.Join(summary.RootPath, rel))
			if err != nil {
				t.Errorf("CreateProject(%q) is missing %s: %v", testCase.projectType, rel, err)
				continue
			}
			for needle, want := range testCase.wantInFile {
				if rel != needle {
					continue
				}
				if !strings.Contains(string(data), want) {
					t.Errorf("%s of %q does not contain %q:\n%s", rel, testCase.projectType, want, data)
				}
			}
		}

		state, err := app.LoadProjectWorkspaceState(summary.RootPath)
		if err != nil {
			t.Fatalf("LoadProjectWorkspaceState: %v", err)
		}
		if state.ProjectType != testCase.projectType {
			t.Errorf("saved project type = %q, want %q", state.ProjectType, testCase.projectType)
		}
	}
}

func TestCreateProjectRejectsBadInput(t *testing.T) {
	root := t.TempDir()
	chdirForTest(t, root)
	app := NewApp()

	if _, err := app.CreateProject("rust", "x", root); err == nil {
		t.Error("an unknown project type was accepted")
	}
	if _, err := app.CreateProject(ProjectTypeGo, "  ", root); err == nil {
		t.Error("an empty name was accepted")
	}
	if _, err := app.CreateProject(ProjectTypeGo, "../escape", root); err != nil {
		t.Fatalf("CreateProject with a traversal name: %v", err)
	}
	// The name is sanitized into a folder inside parent, never outside it.
	if _, err := os.Stat(filepath.Join(root, "..", "escape")); err == nil {
		t.Error("project escaped the parent directory")
	}
	if _, err := app.CreateProject(ProjectTypeGo, "escape", root); err == nil {
		t.Error("creating a project over an existing folder was accepted")
	}
}

func TestDetectProjectTypeReadsMarkerFiles(t *testing.T) {
	root := t.TempDir()
	chdirForTest(t, root)
	app := NewApp()

	write := func(rel string) {
		t.Helper()
		target := filepath.Join(root, rel)
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(target, []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	if got := detectProjectType(root); got != "" {
		t.Errorf("empty folder detected as %q, want generic", got)
	}

	write("go.mod")
	if got := detectProjectType(root); got != ProjectTypeGo {
		t.Errorf("go.mod detected as %q, want %q", got, ProjectTypeGo)
	}
	if err := os.Remove(filepath.Join(root, "go.mod")); err != nil {
		t.Fatal(err)
	}

	write(filepath.Join("app", "src", "main", "AndroidManifest.xml"))
	write("settings.gradle.kts")
	if got := detectProjectType(root); got != ProjectTypeAndroid {
		t.Errorf("android project detected as %q, want %q", got, ProjectTypeAndroid)
	}
	if err := os.RemoveAll(filepath.Join(root, "app")); err != nil {
		t.Fatal(err)
	}

	write("Main.kt")
	if got := detectProjectType(root); got != ProjectTypeKotlin {
		t.Errorf("kotlin file detected as %q, want %q", got, ProjectTypeKotlin)
	}
	if err := os.Remove(filepath.Join(root, "Main.kt")); err != nil {
		t.Fatal(err)
	}

	write("Main.java")
	if got := detectProjectType(root); got != ProjectTypeJava {
		t.Errorf("java file detected as %q, want %q", got, ProjectTypeJava)
	}

	if _, err := app.DetectProjectType(filepath.Join(root, "missing")); err == nil {
		t.Error("DetectProjectType accepted a folder that does not exist")
	}
}

func TestSetProjectTypeKeepsTheRestOfTheProjectState(t *testing.T) {
	root := t.TempDir()
	chdirForTest(t, root)
	projectDir := filepath.Join(root, "project")
	if err := os.MkdirAll(projectDir, 0o755); err != nil {
		t.Fatal(err)
	}

	app := NewApp()
	if err := app.SaveProjectWorkspaceState(ProjectWorkspaceState{
		RootPath: projectDir,
		Name:     "project",
		Tabs:     []WorkspaceFileTab{{Name: "a.go", Path: filepath.Join(projectDir, "a.go"), IsDir: false}},
		OpenDirs: []string{filepath.Join(projectDir, "src")},
		EditorState: map[string]WorkspaceEditorState{
			filepath.Join(projectDir, "a.go"): {Line: 12, Column: 3},
		},
	}); err != nil {
		t.Fatalf("SaveProjectWorkspaceState: %v", err)
	}

	if err := app.SetProjectType(projectDir, "Go"); err != nil {
		t.Fatalf("SetProjectType: %v", err)
	}
	state, err := app.LoadProjectWorkspaceState(projectDir)
	if err != nil {
		t.Fatalf("LoadProjectWorkspaceState: %v", err)
	}
	if state.ProjectType != ProjectTypeGo {
		t.Errorf("ProjectType = %q, want %q", state.ProjectType, ProjectTypeGo)
	}
	if len(state.Tabs) != 1 || len(state.OpenDirs) != 1 || len(state.EditorState) != 1 {
		t.Errorf("SetProjectType dropped saved state: tabs=%v dirs=%v editor=%v",
			state.Tabs, state.OpenDirs, state.EditorState)
	}

	// An unknown type clears it instead of storing garbage.
	if err := app.SetProjectType(projectDir, "rust"); err != nil {
		t.Fatalf("SetProjectType: %v", err)
	}
	if state, err := app.LoadProjectWorkspaceState(projectDir); err != nil {
		t.Fatal(err)
	} else if state.ProjectType != "" {
		t.Errorf("ProjectType = %q after clearing, want empty", state.ProjectType)
	}
}

func TestListProjectsIsNewestFirstWithTypes(t *testing.T) {
	root := t.TempDir()
	chdirForTest(t, root)
	app := NewApp()

	for _, name := range []string{"alpha", "beta"} {
		if _, err := app.CreateProject(ProjectTypeKotlin, name, root); err != nil {
			t.Fatalf("CreateProject(%s): %v", name, err)
		}
	}
	projects, err := app.ListProjects()
	if err != nil {
		t.Fatalf("ListProjects: %v", err)
	}
	if len(projects) != 2 {
		t.Fatalf("ListProjects returned %d projects, want 2", len(projects))
	}
	byName := map[string]ProjectSummary{}
	for _, project := range projects {
		byName[project.Name] = project
	}
	if byName["alpha"].Type != ProjectTypeKotlin || byName["beta"].Type != ProjectTypeKotlin {
		t.Errorf("created projects lost their type: %+v", projects)
	}

	// Ordering is by last-opened time, newest first. Two projects created in
	// the same second tie, so pin explicit timestamps to test the sort itself.
	registry := &WorkspaceRegistry{
		Version: workspaceStateVersion,
		Projects: map[string]*ProjectWorkspaceState{
			"/work/old":    {RootPath: "/work/old", Name: "old", ProjectType: ProjectTypeGo, UpdatedAt: "2026-01-01T10:00:00Z"},
			"/work/new":    {RootPath: "/work/new", Name: "new", ProjectType: ProjectTypeAndroid, UpdatedAt: "2026-06-01T10:00:00Z"},
			"/work/middle": {RootPath: "/work/middle", Name: "middle", UpdatedAt: "2026-03-01T10:00:00Z"},
		},
	}
	if err := writeWorkspaceRegistryUnlocked(registry); err != nil {
		t.Fatalf("writeWorkspaceRegistryUnlocked: %v", err)
	}

	projects, err = app.ListProjects()
	if err != nil {
		t.Fatalf("ListProjects: %v", err)
	}
	var order []string
	for _, project := range projects {
		order = append(order, project.Name)
	}
	if want := []string{"new", "middle", "old"}; strings.Join(order, ",") != strings.Join(want, ",") {
		t.Errorf("ListProjects order = %v, want %v", order, want)
	}
	if projects[0].Type != ProjectTypeAndroid {
		t.Errorf("newest project type = %q, want %q", projects[0].Type, ProjectTypeAndroid)
	}
	// A project saved before types existed comes back as a plain folder.
	if projects[1].Type != "" {
		t.Errorf("untyped project type = %q, want empty", projects[1].Type)
	}
	if projects[2].Type != ProjectTypeGo {
		t.Errorf("oldest project type = %q, want %q", projects[2].Type, ProjectTypeGo)
	}
}
