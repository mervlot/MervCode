package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// fixtureRoot returns the absolute path of a checked-in JVM fixture.
func fixtureRoot(t *testing.T, name string) string {
	t.Helper()
	wd, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	root := filepath.Join(wd, "testdata", "jvm", name)
	if info, err := os.Stat(root); err != nil || !info.IsDir() {
		t.Fatalf("fixture %q missing at %s", name, root)
	}
	return root
}

// copyFixture copies a fixture into a temporary directory so tests can mutate
// it without touching the repository.
func copyFixture(t *testing.T, name string) string {
	t.Helper()
	src := fixtureRoot(t, name)
	dst := t.TempDir()
	if err := os.CopyFS(dst, os.DirFS(src)); err != nil {
		t.Fatalf("copy fixture %q: %v", name, err)
	}
	return dst
}

// isolateJVMRuntime points HOME/XDG dirs at a temporary directory so tests do
// not observe the developer's Gradle install, JDK preference or KPM cache.
func isolateJVMRuntime(t *testing.T) {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", filepath.Join(home, ".config"))
	t.Setenv("XDG_CACHE_HOME", filepath.Join(home, ".cache"))
	t.Setenv("XDG_DATA_HOME", filepath.Join(home, ".local", "share"))
}

func TestGradleFixturesAreDetected(t *testing.T) {
	isolateJVMRuntime(t)
	for _, name := range []string{"java-app", "kotlin-app", "multi-module"} {
		root := fixtureRoot(t, name)
		if !hasGradleProject(root) {
			t.Errorf("%s: hasGradleProject = false", name)
		}
		modules := discoverGradleModules(root)
		if len(modules) == 0 || modules[0].Path != ":" {
			t.Errorf("%s: root module missing: %+v", name, modules)
		}
	}

	modules := discoverGradleModules(fixtureRoot(t, "multi-module"))
	paths := map[string]bool{}
	for _, m := range modules {
		paths[m.Path] = true
	}
	for _, want := range []string{":", ":lib", ":app"} {
		if !paths[want] {
			t.Errorf("multi-module: missing %q in %v", want, paths)
		}
	}
}

func TestGradleWrapperTakesPrecedence(t *testing.T) {
	isolateJVMRuntime(t)
	root := copyFixture(t, "java-app")
	wrapper := filepath.Join(root, "gradlew")
	mustWrite(t, wrapper, "#!/bin/sh\nexit 0\n")
	if err := os.Chmod(wrapper, 0o755); err != nil {
		t.Fatal(err)
	}

	status := detectGradle(root)
	if !status.Available || status.Source != "wrapper" {
		t.Fatalf("expected wrapper source, got %+v", status)
	}
	if status.Command != wrapper {
		t.Fatalf("command = %q, want %q", status.Command, wrapper)
	}
	if status.Wrapper != wrapper {
		t.Fatalf("wrapper = %q, want %q", status.Wrapper, wrapper)
	}
}

func TestGradleConfiguredPathFallback(t *testing.T) {
	isolateJVMRuntime(t)
	root := copyFixture(t, "java-app")
	fake := filepath.Join(t.TempDir(), gradleExecutableName())
	mustWrite(t, fake, "#!/bin/sh\nexit 0\n")

	if err := saveJVMConfig(JVMConfig{GradlePath: fake}); err != nil {
		t.Fatal(err)
	}
	status := detectGradle(root)
	if !status.Available || status.Source != "configured" || status.Command != fake {
		t.Fatalf("expected configured fallback, got %+v", status)
	}

	if err := saveJVMConfig(JVMConfig{GradlePath: filepath.Join(t.TempDir(), "missing")}); err != nil {
		t.Fatal(err)
	}
	status = detectGradle(root)
	if status.Available && status.Source == "configured" {
		t.Fatalf("missing configured path must not be used: %+v", status)
	}
	if status.Error == "" {
		t.Fatal("expected an error for a missing configured Gradle")
	}
}

func TestGradleManagedInstallDetection(t *testing.T) {
	isolateJVMRuntime(t)
	home, err := os.UserHomeDir()
	if err != nil {
		t.Fatal(err)
	}
	bin := filepath.Join(home, ".local", "share", "MervCode", "gradle", "gradle-9.9.4", "bin", gradleExecutableName())
	mustWrite(t, bin, "#!/bin/sh\nexit 0\n")

	versions := managedGradleVersions()
	if len(versions) != 1 || versions[0] != "9.9.4" {
		t.Fatalf("managedGradleVersions = %v", versions)
	}
	status := detectGradle(fixtureRoot(t, "java-app"))
	if !status.Available || status.Source != "managed" || status.Command != bin {
		t.Fatalf("expected managed Gradle, got %+v", status)
	}
}

func TestKPMFixtureGeneratesJVMBridge(t *testing.T) {
	root := copyFixture(t, "kpm-java")
	manifestBefore := mustRead(t, filepath.Join(root, "kpm.json"))

	if err := ensureKPMJVMProjectModel(root); err != nil {
		t.Fatal(err)
	}
	manifestAfter := mustRead(t, filepath.Join(root, "kpm.json"))
	if manifestBefore != manifestAfter {
		t.Fatal("ensureKPMJVMProjectModel modified kpm.json")
	}

	classpath := mustRead(t, filepath.Join(root, ".classpath"))
	for _, want := range []string{
		`path="src/main/java"`,
		`kind="src"`,
		"org.eclipse.jdt.launching.JRE_CONTAINER",
	} {
		if !strings.Contains(classpath, want) {
			t.Errorf(".classpath missing %q:\n%s", want, classpath)
		}
	}
	build := mustRead(t, filepath.Join(root, "build.gradle.kts"))
	if !strings.Contains(build, generatedKPMHeader) {
		t.Fatal("build.gradle.kts missing generated marker")
	}
	if !strings.Contains(build, "fileTree(\"libs\")") {
		t.Errorf("build.gradle.kts does not wire libs/:\n%s", build)
	}

	// Running again must be idempotent and must not remove user content.
	if err := ensureKPMJVMProjectModel(root); err != nil {
		t.Fatal(err)
	}
	if again := mustRead(t, filepath.Join(root, ".classpath")); again != classpath {
		t.Fatal("bridge generation is not idempotent")
	}
}
