package main

import (
	"encoding/xml"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// A plain MervCode Java project has no build file, which leaves JDTLS with an
// invisible project. The Eclipse metadata gives it a real project model without
// a Maven/Gradle import.
func TestEnsureJVMEclipseProjectModelWritesMetadata(t *testing.T) {
	root := t.TempDir()
	chdirForTest(t, root)
	app := NewApp()

	parent := filepath.Join(root, "projects")
	if err := os.MkdirAll(parent, 0o755); err != nil {
		t.Fatal(err)
	}
	summary, err := app.CreateProject(ProjectTypeJava, "demo-app", parent)
	if err != nil {
		t.Fatal(err)
	}

	if err := ensureJVMEclipseProjectModel(summary.RootPath); err != nil {
		t.Fatalf("ensureJVMEclipseProjectModel: %v", err)
	}

	project, err := os.ReadFile(filepath.Join(summary.RootPath, ".project"))
	if err != nil {
		t.Fatalf("read .project: %v", err)
	}
	for _, want := range []string{"<name>demo-app</name>", "org.eclipse.jdt.core.javanature", "org.eclipse.jdt.core.javabuilder", generatedJVMHeader} {
		if !strings.Contains(string(project), want) {
			t.Errorf(".project missing %q:\n%s", want, project)
		}
	}

	classpath, err := os.ReadFile(filepath.Join(summary.RootPath, ".classpath"))
	if err != nil {
		t.Fatalf("read .classpath: %v", err)
	}
	for _, want := range []string{`kind="src" path="."`, `org.eclipse.jdt.launching.JRE_CONTAINER`, `kind="output" path="build/classes/java/main"`} {
		if !strings.Contains(string(classpath), want) {
			t.Errorf(".classpath missing %q:\n%s", want, classpath)
		}
	}

	// Both files have to be well-formed XML: JDTLS reads them with a real
	// parser, and a typo would surface as an unimportable project.
	for _, name := range []string{".project", ".classpath"} {
		data, err := os.ReadFile(filepath.Join(summary.RootPath, name))
		if err != nil {
			t.Fatal(err)
		}
		var parsed any
		if err := xml.Unmarshal(data, &parsed); err != nil {
			t.Errorf("%s is not well-formed XML: %v\n%s", name, err, data)
		}
	}

	// Idempotent: a second call must not rewrite the files, because JDTLS
	// treats a changed build file as a reason to re-import the project.
	before, err := os.ReadFile(filepath.Join(summary.RootPath, ".project"))
	if err != nil {
		t.Fatal(err)
	}
	if err := ensureJVMEclipseProjectModel(summary.RootPath); err != nil {
		t.Fatal(err)
	}
	after, err := os.ReadFile(filepath.Join(summary.RootPath, ".project"))
	if err != nil {
		t.Fatal(err)
	}
	if string(before) != string(after) {
		t.Error("second call rewrote .project")
	}
}

func TestEnsureJVMEclipseProjectModelUsesConventionalSourceFolders(t *testing.T) {
	root := t.TempDir()
	chdirForTest(t, root)
	app := NewApp()

	parent := filepath.Join(root, "projects")
	if err := os.MkdirAll(parent, 0o755); err != nil {
		t.Fatal(err)
	}
	summary, err := app.CreateProject(ProjectTypeKotlin, "demo", parent)
	if err != nil {
		t.Fatal(err)
	}
	src := filepath.Join(summary.RootPath, "src", "main", "kotlin")
	if err := os.MkdirAll(src, 0o755); err != nil {
		t.Fatal(err)
	}

	if err := ensureJVMEclipseProjectModel(summary.RootPath); err != nil {
		t.Fatal(err)
	}
	classpath, err := os.ReadFile(filepath.Join(summary.RootPath, ".classpath"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(classpath), `kind="src" path="src/main/kotlin"`) {
		t.Errorf(".classpath should list the conventional source folder:\n%s", classpath)
	}
	if strings.Contains(string(classpath), `path="."`) {
		t.Errorf(".classpath should not use the project root when src/main/kotlin exists:\n%s", classpath)
	}
}

func TestEnsureJVMEclipseProjectModelLeavesOtherProjectsAlone(t *testing.T) {
	root := t.TempDir()
	chdirForTest(t, root)
	app := NewApp()

	parent := filepath.Join(root, "projects")
	if err := os.MkdirAll(parent, 0o755); err != nil {
		t.Fatal(err)
	}

	// A Maven project keeps its own model.
	maven, err := app.CreateProject(ProjectTypeJava, "maven-app", parent)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(maven.RootPath, "pom.xml"), []byte("<project/>"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := ensureJVMEclipseProjectModel(maven.RootPath); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(maven.RootPath, ".project")); err == nil {
		t.Error("a Maven project got a generated .project")
	}

	// A hand-written .project is never overwritten.
	plain, err := app.CreateProject(ProjectTypeJava, "plain-app", parent)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(plain.RootPath, ".project"), []byte("<projectDescription/>"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := ensureJVMEclipseProjectModel(plain.RootPath); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(plain.RootPath, ".project"))
	if err != nil {
		t.Fatal(err)
	}
	if string(data) != "<projectDescription/>" {
		t.Errorf("hand-written .project was overwritten: %s", data)
	}

	// A folder that is not a MervCode Java/Kotlin project is left untouched.
	stranger := filepath.Join(root, "stranger")
	if err := os.MkdirAll(stranger, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(stranger, "Main.java"), []byte("class Main {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := ensureJVMEclipseProjectModel(stranger); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(stranger, ".project")); err == nil {
		t.Error("a folder that is not a MervCode project got a .project")
	}
}

func TestJVMSourceRoots(t *testing.T) {
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, "Main.java"), []byte("class Main {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	roots, err := jvmSourceRoots(root)
	if err != nil {
		t.Fatal(err)
	}
	if len(roots) != 1 || roots[0] != "." {
		t.Fatalf("jvmSourceRoots(default package) = %v, want [.]", roots)
	}

	empty := t.TempDir()
	roots, err = jvmSourceRoots(empty)
	if err != nil {
		t.Fatal(err)
	}
	if len(roots) != 0 {
		t.Fatalf("jvmSourceRoots(empty) = %v, want none", roots)
	}
}
