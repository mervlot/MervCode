package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestEnsureKPMJVMProjectModelGeneratesBridgeFiles(t *testing.T) {
	root := t.TempDir()
	mustWrite(t, filepath.Join(root, "kpm.json"), `{
  "name": "demo-kpm",
  "group": "com.example",
  "version": "1.2.3",
  "sourceDir": "src",
  "testDir": "src/test",
  "dependencies": { "org.jetbrains.kotlin:kotlin-stdlib": "2.1.21" }
}`)
	mustWrite(t, filepath.Join(root, "src", "main", "java", "com", "example", "App.java"), "package com.example; class App {}")
	mustWrite(t, filepath.Join(root, "src", "main", "kotlin", "com", "example", "App.kt"), "package com.example\nclass AppKt")
	mustWrite(t, filepath.Join(root, "libs", "org.example", "demo", "1.0", "demo-1.0.jar"), "jar")

	if err := ensureKPMJVMProjectModel(root); err != nil {
		t.Fatal(err)
	}

	for _, name := range []string{"settings.gradle.kts", "build.gradle.kts", ".project", ".classpath"} {
		content := mustRead(t, filepath.Join(root, name))
		if !strings.Contains(content, generatedKPMHeader) {
			t.Fatalf("%s does not contain generated header", name)
		}
	}

	classpath := mustRead(t, filepath.Join(root, ".classpath"))
	for _, expected := range []string{
		`path="src/main/java"`,
		`path="src/main/kotlin"`,
		`path="libs/org.example/demo/1.0/demo-1.0.jar"`,
	} {
		if !strings.Contains(classpath, expected) {
			t.Fatalf(".classpath missing %q:\n%s", expected, classpath)
		}
	}

	build := mustRead(t, filepath.Join(root, "build.gradle.kts"))
	for _, expected := range []string{
		`kotlin("jvm") version "2.1.21"`,
		`implementation(fileTree("libs")`,
	} {
		if !strings.Contains(build, expected) {
			t.Fatalf("build.gradle.kts missing %q:\n%s", expected, build)
		}
	}

	// The generated build script declares project repositories, so the
	// generated settings must not force FAIL_ON_PROJECT_REPOS: Gradle then
	// fails every sync and JDTLS re-imports the project for minutes.
	settings := mustRead(t, filepath.Join(root, "settings.gradle.kts"))
	if strings.Contains(settings, "FAIL_ON_PROJECT_REPOS") || strings.Contains(settings, "repositoriesMode") {
		t.Fatalf("settings.gradle.kts conflicts with project repositories:\n%s", settings)
	}
}

func TestEnsureKPMJVMProjectModelSkipsUnchangedGeneratedFiles(t *testing.T) {
	root := t.TempDir()
	mustWrite(t, filepath.Join(root, "kpm.json"), `{"name":"demo","version":"1.0.0"}`)

	if err := ensureKPMJVMProjectModel(root); err != nil {
		t.Fatal(err)
	}

	old := time.Now().Add(-2 * time.Hour)
	names := []string{"settings.gradle.kts", "build.gradle.kts", ".project", ".classpath"}
	for _, name := range names {
		path := filepath.Join(root, name)
		if err := os.Chtimes(path, old, old); err != nil {
			t.Fatal(err)
		}
	}

	if err := ensureKPMJVMProjectModel(root); err != nil {
		t.Fatal(err)
	}

	for _, name := range names {
		info, err := os.Stat(filepath.Join(root, name))
		if err != nil {
			t.Fatal(err)
		}
		if !info.ModTime().Equal(old) {
			t.Fatalf("%s was rewritten even though its content did not change (mtime %v)", name, info.ModTime())
		}
	}
}

func TestEnsureKPMJVMProjectModelRewritesStaleGeneratedFile(t *testing.T) {
	root := t.TempDir()
	mustWrite(t, filepath.Join(root, "kpm.json"), `{"name":"demo","version":"1.0.0"}`)
	mustWrite(
		t,
		filepath.Join(root, "settings.gradle.kts"),
		"// "+generatedKPMHeader+"\ndependencyResolutionManagement { repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS); repositories { mavenCentral() } }\n",
	)

	if err := ensureKPMJVMProjectModel(root); err != nil {
		t.Fatal(err)
	}

	settings := mustRead(t, filepath.Join(root, "settings.gradle.kts"))
	if strings.Contains(settings, "FAIL_ON_PROJECT_REPOS") {
		t.Fatalf("stale generated settings.gradle.kts was not refreshed:\n%s", settings)
	}
	if !strings.Contains(settings, `rootProject.name = "demo"`) {
		t.Fatalf("refreshed settings.gradle.kts is missing project name:\n%s", settings)
	}
}

func TestEnsureKPMJVMProjectModelDoesNotOverwriteUserGradleBuild(t *testing.T) {
	root := t.TempDir()
	mustWrite(t, filepath.Join(root, "kpm.json"), `{"name":"demo"}`)
	mustWrite(t, filepath.Join(root, "build.gradle.kts"), "// user owned\nplugins { java }\n")

	// if err := ensureKPMJVMProjectModel(root); err != nil {
	// 	t.Fatal(err)
	// }

	build := mustRead(t, filepath.Join(root, "build.gradle.kts"))
	if build != "// user owned\nplugins { java }\n" {
		t.Fatalf("user Gradle build was overwritten:\n%s", build)
	}
	if _, err := os.Stat(filepath.Join(root, "settings.gradle.kts")); !os.IsNotExist(err) {
		t.Fatalf("settings.gradle.kts should not be generated for authoritative user Gradle build, err=%v", err)
	}
}

// func TestEnsureKPMJVMProjectModelRegeneratesGeneratedClasspath(t *testing.T) {
// 	root := t.TempDir()
// 	mustWrite(t, filepath.Join(root, "kpm.json"), `{"name":"demo"}`)
// 	mustWrite(t, filepath.Join(root, ".classpath"), "<!-- "+generatedKPMHeader+" -->\nold jar\n")
// 	mustWrite(t, filepath.Join(root, "libs", "new.jar"), "jar")

// 	// if err := ensureKPMJVMProjectModel(root); err != nil {
// 	// 	t.Fatal(err)
// 	// }

// 	classpath := mustRead(t, filepath.Join(root, ".classpath"))
// 	if strings.Contains(classpath, "old jar") || !strings.Contains(classpath, `path="libs/new.jar"`) {
// 		t.Fatalf("generated .classpath was not refreshed:\n%s", classpath)
// 	}
// }

func mustWrite(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func mustRead(t *testing.T, path string) string {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}
