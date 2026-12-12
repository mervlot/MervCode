package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// ── JDK discovery helpers ───────────────────────────────────────────────────

func TestParseJavaMajor(t *testing.T) {
	cases := map[string]int{
		"1.8.0_382":  8,
		"11.0.22":    11,
		"17.0.9":     17,
		"21.0.13+2":  21,
		"25-ea":      25,
		"23.0.1.9":   23,
		"":           0,
		"not-a-jdk":  0,
		"1.8.0_45-x": 8,
	}
	for input, want := range cases {
		if got := parseJavaMajor(input); got != want {
			t.Errorf("parseJavaMajor(%q) = %d, want %d", input, got, want)
		}
	}
}

func TestJDKRunRankPrefersSupportedRange(t *testing.T) {
	supported := jdkRunRank(JDKInfo{Major: 21})
	newer := jdkRunRank(JDKInfo{Major: 30})
	old := jdkRunRank(JDKInfo{Major: 8})
	if !(supported < newer && newer < old) {
		t.Fatalf("unexpected ordering: 21=%d, 30=%d, 8=%d", supported, newer, old)
	}
	// 11 must still be a usable runtime even though it is not preferred.
	if jdkRunRank(JDKInfo{Major: 11}) >= jdkRunRank(JDKInfo{Major: 8}) {
		t.Fatal("Java 11 should rank better than Java 8")
	}
}

func TestMergeEnvReplacesExistingKey(t *testing.T) {
	base := []string{"JAVA_HOME=/old", "PATH=/bin", "KEEP=1"}
	merged := mergeEnv(base, []string{"JAVA_HOME=/new", "EXTRA=yes"})

	count := 0
	for _, entry := range merged {
		if strings.HasPrefix(entry, "JAVA_HOME=") {
			count++
			if entry != "JAVA_HOME=/new" {
				t.Fatalf("JAVA_HOME override lost: %q", entry)
			}
		}
	}
	if count != 1 {
		t.Fatalf("expected exactly one JAVA_HOME entry, got %d (%v)", count, merged)
	}
	if merged[0] != "JAVA_HOME=/new" {
		t.Fatalf("override should keep the original position, got %v", merged)
	}
	if !containsEntry(merged, "KEEP=1") || !containsEntry(merged, "EXTRA=yes") {
		t.Fatalf("merge lost entries: %v", merged)
	}
}

func containsEntry(env []string, want string) bool {
	for _, entry := range env {
		if entry == want {
			return true
		}
	}
	return false
}

func TestGradleJavaHomeFromProperties(t *testing.T) {
	root := t.TempDir()
	mustWrite(t, filepath.Join(root, "gradle.properties"), strings.Join([]string{
		"# comment",
		"org.gradle.jvmargs=-Xmx2g",
		`org.gradle.java.home=C\:/Program Files/Java/jdk-21`,
	}, "\n"))
	if got := gradleJavaHomeFromProperties(root); got != "C:/Program Files/Java/jdk-21" {
		t.Fatalf("gradleJavaHomeFromProperties = %q", got)
	}

	empty := t.TempDir()
	if got := gradleJavaHomeFromProperties(empty); got != "" {
		t.Fatalf("expected empty result for missing gradle.properties, got %q", got)
	}
}

func TestJVMConfigRoundTrip(t *testing.T) {
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
	t.Setenv("HOME", t.TempDir())
	cfg := JVMConfig{
		JDKPath:        "/opt/jdk-21",
		GradlePath:     "/opt/gradle/bin/gradle",
		KotlinLSPPath:  "/opt/kotlin-lsp",
		GradleUserHome: "/tmp/gradle-home",
		Offline:        true,
		KPMPath:        "/opt/kpm",
		KPMOffline:     true,
	}
	if err := saveJVMConfig(cfg); err != nil {
		t.Fatal(err)
	}
	got := loadJVMConfig()
	if got != cfg {
		t.Fatalf("round-trip mismatch: got %+v want %+v", got, cfg)
	}

	path, err := jvmConfigPath()
	if err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("jvm.json permissions = %o, want 600", info.Mode().Perm())
	}
}

// ── Gradle project model + diagnostics ─────────────────────────────────────

func TestDiscoverGradleModulesParsesIncludes(t *testing.T) {
	root := t.TempDir()
	mustWrite(t, filepath.Join(root, "settings.gradle.kts"), strings.Join([]string{
		`rootProject.name = "demo"`,
		`include(":app", ":lib:core")`,
		`include(":tools")`,
	}, "\n"))

	modules := discoverGradleModules(root)
	paths := map[string]bool{}
	for _, module := range modules {
		paths[module.Path] = true
		if module.Dir == "" || module.Name == "" {
			t.Fatalf("module has empty fields: %+v", module)
		}
	}
	for _, want := range []string{":", ":app", ":lib:core", ":tools"} {
		if !paths[want] {
			t.Errorf("missing module %q in %v", want, paths)
		}
	}
}

func TestClassifyGradleOutput(t *testing.T) {
	cases := []struct {
		name   string
		output string
		exit   int
		kind   string
	}{
		{"dependency", "FAILURE: Could not resolve all files for configuration ':compileClasspath'.", 1, "dependency"},
		{"jdk", "No matching toolchains found for the requested specification.", 1, "jdk"},
		{"gradle-jdk", "Unsupported class file major version 69", 1, "gradle-version"},
		{"network", "Could not get https://repo.maven.apache.org/maven2/... Connection timed out", 1, "network"},
		{"build-script", "Script compilation error: unresolved reference: foo", 1, "build-script"},
		{"task", "Execution failed for task ':app:compileJava'.", 1, "task"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			errors := classifyGradleOutput(tc.output, tc.exit, false, false)
			found := false
			for _, e := range errors {
				if e.Kind == tc.kind && e.Message != "" {
					found = true
				}
			}
			if !found {
				t.Fatalf("expected %q in %+v", tc.kind, errors)
			}
		})
	}

	timeout := classifyGradleOutput("", 0, true, false)
	if len(timeout) == 0 || timeout[0].Kind != "timeout" {
		t.Fatalf("expected timeout classification, got %+v", timeout)
	}
	cancelled := classifyGradleOutput("", 130, false, true)
	if len(cancelled) == 0 || cancelled[0].Kind != "cancelled" {
		t.Fatalf("expected cancelled classification, got %+v", cancelled)
	}
}

// ── Kotlin LSP layout ──────────────────────────────────────────────────────

func TestKotlinLSPEntrypoint(t *testing.T) {
	root := t.TempDir()
	if _, err := kotlinLSPEntrypoint(root); err == nil {
		t.Fatal("expected error for empty distribution")
	}
	mustWrite(t, filepath.Join(root, "bin", "intellij-server"), "#!/bin/sh\n")
	entry, err := kotlinLSPEntrypoint(root)
	if err != nil {
		t.Fatal(err)
	}
	if entry != filepath.Join(root, "bin", "intellij-server") {
		t.Fatalf("entrypoint = %q", entry)
	}
}

func TestKotlinLSPJBRDetection(t *testing.T) {
	root := t.TempDir()
	jbr := kotlinLSPJBRDir(root)
	if got := kotlinLSPJavaExecutable(jbr); got != "" {
		t.Fatalf("expected no JBR, got %q", got)
	}
	mustWrite(t, filepath.Join(jbr, "bin", javaExecutableName()), "#!/bin/sh\n")
	if got := kotlinLSPJavaExecutable(jbr); got == "" {
		t.Fatal("bundled JBR java not detected")
	}
}

func TestKotlinWorkspaceDirIsStablePerProject(t *testing.T) {
	t.Setenv("XDG_CACHE_HOME", t.TempDir())
	t.Setenv("HOME", t.TempDir())
	a, err := kotlinWorkspaceDir("/tmp/project-a")
	if err != nil {
		t.Fatal(err)
	}
	b, err := kotlinWorkspaceDir("/tmp/project-a")
	if err != nil {
		t.Fatal(err)
	}
	c, err := kotlinWorkspaceDir("/tmp/project-b")
	if err != nil {
		t.Fatal(err)
	}
	if a != b {
		t.Fatalf("workspace dir is not stable: %q vs %q", a, b)
	}
	if a == c {
		t.Fatalf("different projects share a workspace dir: %q", a)
	}
	if info, err := os.Stat(a); err != nil || !info.IsDir() {
		t.Fatalf("workspace dir was not created: %v", err)
	}
}

// ── ktlint output ──────────────────────────────────────────────────────────

func TestParseKtlintJSON(t *testing.T) {
	raw := []byte(`Some ktlint banner
[
  {
    "file": "/tmp/App.kt",
    "errors": [
      {"line": 3, "column": 5, "rule": "standard:no-wildcard-imports", "message": "Wildcard import"}
    ]
  }
]`)
	diagnostics, err := parseKtlintJSON(raw, "/tmp/App.kt")
	if err != nil {
		t.Fatal(err)
	}
	if len(diagnostics) != 1 {
		t.Fatalf("got %d diagnostics, want 1", len(diagnostics))
	}
	d := diagnostics[0]
	if d.Line != 3 || d.Column != 5 || d.RuleID != "standard:no-wildcard-imports" || d.Severity != "warning" {
		t.Fatalf("unexpected diagnostic: %+v", d)
	}

	if _, err := parseKtlintJSON([]byte("no json here"), "/tmp/App.kt"); err == nil {
		t.Fatal("expected error when no JSON array is present")
	}
}
