package main

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// TestAuditGoEnvironmentLocal exercises Go detection against the machine's real
// toolchain: version, GOROOT, stdlib source, module/workspace status, and tool
// resolution. It is a normal (fast, offline) test.
func TestAuditGoEnvironmentLocal(t *testing.T) {
	cfg := loadGoConfig()
	env := buildGoEnvironment(cfg, "")
	if env.Selected == nil {
		if env.Error != "" {
			t.Skipf("no functional Go installation on this machine: %s", env.Error)
		}
		t.Skip("no functional Go installation on this machine")
	}
	if env.Selected.Version == "" {
		t.Fatalf("selected Go has empty version: %+v", env.Selected)
	}
	if env.GOROOT == "" || !dirExists(filepath.Join(env.GOROOT, "src")) {
		t.Fatalf("GOROOT/src missing: %q", env.GOROOT)
	}
	if !env.Stdlib.Available {
		t.Fatalf("stdlib not detected: %+v", env.Stdlib)
	}
	if env.GOOS == "" || env.GOARCH == "" {
		t.Fatalf("GOOS/GOARCH not probed: %+v", env)
	}
	foundGofmt := false
	for _, tool := range env.Tools {
		switch tool.ID {
		case goToolGofmt:
			foundGofmt = tool.Functional
		case goToolGopls:
			// gopls may legitimately be missing; if present it must run.
			if tool.Installed && tool.Version == "" {
				t.Errorf("gopls reported installed without a version: %+v", tool)
			}
		}
	}
	if !foundGofmt {
		t.Errorf("gofmt was not detected as functional; tools=%+v", env.Tools)
	}
}

// TestAuditGoModuleDetection verifies module metadata parsing on a temporary
// module, without touching the repository.
func TestAuditGoModuleDetection(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "go.mod"), []byte("module example.com/audit\n\ngo 1.22\n\ntoolchain go1.24.4\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(dir, "cmd"), 0o755); err != nil {
		t.Fatal(err)
	}
	mod := inspectGoModule(dir)
	if mod == nil {
		t.Fatal("inspectGoModule returned nil for a valid go.mod")
	}
	if mod.Path != "example.com/audit" || mod.GoVersion != "1.22" || mod.Toolchain != "go1.24.4" {
		t.Fatalf("unexpected module metadata: %+v", mod)
	}
	if len(mod.Dirs) != 1 || mod.Dirs[0] != "cmd" {
		t.Fatalf("cmd dir not detected: %+v", mod)
	}
}

// TestAuditGoDiagnosticsParser covers the compiler-output parser used by project
// actions.
func TestAuditGoDiagnosticsParser(t *testing.T) {
	out := "main.go:12:5: undefined: foo\nmain.go:13:1: warning: unused\nnot a diagnostic\n"
	diags := parseGoDiagnostics(out, "/tmp/project")
	if len(diags) != 2 {
		t.Fatalf("expected 2 diagnostics, got %d: %+v", len(diags), diags)
	}
	if diags[0].Line != 12 || diags[0].Column != 5 || diags[0].Severity != "error" {
		t.Fatalf("unexpected first diagnostic: %+v", diags[0])
	}
	if diags[1].Severity != "warning" {
		t.Fatalf("warning not detected: %+v", diags[1])
	}
}

// TestAuditKotlinComponentDetection ensures an installed Kotlin compiler is
// recognised independently of the bundled language server.
func TestAuditKotlinComponentDetection(t *testing.T) {
	installed, path, version := detectKotlinCompiler()
	env := detectKotlinEnvironment()
	if installed {
		if path == "" || version == "" {
			t.Fatalf("kotlinc detected but path/version empty: path=%q version=%q", path, version)
		}
		if !env.Compiler.Functional {
			t.Fatalf("compiler component should be functional: %+v", env.Compiler)
		}
	} else if env.Compiler.Installed {
		t.Fatalf("compiler marked installed but detectKotlinCompiler returned false: %+v", env.Compiler)
	}
	// The compiler must never be considered missing just because the LSP is
	// absent; the two are independent components.
	if env.Language.Installed != (env.Language.Path != "") {
		t.Fatalf("language server status inconsistent: %+v", env.Language)
	}
}

// TestAuditManagedGoInstall is opt-in because it downloads an official Go
// distribution. It validates checksum verification, extraction, post-install
// binary verification, and selection against a throwaway config dir.
//
//	MERVCODE_AUDIT_GO_INSTALL=1 go test -run TestAuditManagedGoInstall -v
func TestAuditManagedGoInstall(t *testing.T) {
	if os.Getenv("MERVCODE_AUDIT_GO_INSTALL") != "1" {
		t.Skip("set MERVCODE_AUDIT_GO_INSTALL=1 to run the managed Go install audit")
	}
	version := strings.TrimSpace(os.Getenv("MERVCODE_AUDIT_GO_VERSION"))
	if version == "" {
		version = "1.24.4"
	}
	configDir := t.TempDir()
	t.Setenv("XDG_CONFIG_HOME", configDir)
	if runtime.GOOS == "windows" {
		t.Setenv("AppData", configDir)
	}
	if runtime.GOOS == "darwin" {
		t.Setenv("HOME", configDir)
	}
	t.Setenv("GOTOOLCHAIN", "local")

	app := &App{}
	env, err := app.GoInstall(version)
	if err != nil {
		t.Fatalf("GoInstall(%s): %v", version, err)
	}
	if env.Selected == nil || env.Selected.Version != version || !env.Selected.Managed {
		t.Fatalf("managed install not selected/verified: %+v", env.Selected)
	}
	if env.GOROOT == "" || !dirExists(filepath.Join(env.GOROOT, "src")) {
		t.Fatalf("managed install has no GOROOT/src: %+v", env.Stdlib)
	}
	if !env.Stdlib.Available {
		t.Fatalf("managed install stdlib unavailable: %+v", env.Stdlib)
	}
}

// TestAuditGoToolVersionSelection covers the resolver that keeps tool installs
// compatible with the selected Go toolchain (gopls@latest can require a newer
// Go than the user has selected).
func TestAuditGoToolVersionSelection(t *testing.T) {
	candidates := []goToolCandidate{
		{Version: "v0.25.0", GoVersion: "1.27.0"},
		{Version: "v0.23.0", GoVersion: "1.26.0"},
		{Version: "v0.21.0", GoVersion: "1.25"},
		{Version: "v0.20.0", GoVersion: "1.24.2"},
		{Version: "v0.18.0", GoVersion: "1.23.4"},
	}
	cases := []struct {
		goVersion string
		want      string
		wantOK    bool
	}{
		{"1.24.4", "v0.20.0", true},
		{"go1.24.4", "v0.20.0", true},
		{"1.25.0", "v0.21.0", true},
		{"1.27.1", "v0.25.0", true},
		{"1.22.0", "", false},
	}
	for _, tc := range cases {
		got, ok := selectCompatibleGoToolVersion(tc.goVersion, candidates)
		if got != tc.want || ok != tc.wantOK {
			t.Errorf("select(%s) = (%q,%v), want (%q,%v)", tc.goVersion, got, ok, tc.want, tc.wantOK)
		}
	}
}

func TestAuditParseGoModGoDirective(t *testing.T) {
	if got := parseGoModGoDirective("module x\n\ngo 1.22.3\n\ntoolchain go1.24.4\n"); got != "1.22.3" {
		t.Fatalf("go directive = %q, want 1.22.3", got)
	}
	if got := parseGoModGoDirective("module x\n"); got != "" {
		t.Fatalf("missing go directive = %q, want empty", got)
	}
	for _, stable := range []string{"v0.20.0", "v1.2.3"} {
		if !isStableGoSemver(stable) {
			t.Errorf("%q should be stable", stable)
		}
	}
	for _, unstable := range []string{"v0.25.0-pre.1", "v0.0.0-20240101000000-abcdef", "latest"} {
		if isStableGoSemver(unstable) {
			t.Errorf("%q should not be stable", unstable)
		}
	}
}

// TestAuditGolangciTypecheckNormalization ensures compiler failures reported
// through golangci-lint's synthetic "typecheck" issue land on the real source
// line instead of line 1 with a multiline blob.
func TestAuditGolangciTypecheckNormalization(t *testing.T) {
	output := []byte(`{"Issues":[{"FromLinter":"typecheck","Text":": # example.com/x\n./main.go:6:2: declared and not used: x\n./main.go:8:4: undefined: y","Severity":"","Pos":{"Filename":"main.go","Line":1,"Column":0}}]}`)
	diags, err := parseGolangciLintJSON(output, "/tmp/x/main.go")
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if len(diags) != 2 {
		t.Fatalf("got %d diagnostics, want 2: %+v", len(diags), diags)
	}
	if diags[0].Line != 6 || diags[0].Column != 2 || diags[0].Severity != "error" || diags[0].Message != "declared and not used: x" {
		t.Fatalf("first diagnostic = %+v", diags[0])
	}
	if diags[1].Line != 8 || diags[1].Message != "undefined: y" {
		t.Fatalf("second diagnostic = %+v", diags[1])
	}

	// A normal structured issue must still pass through unchanged.
	normal := []byte(`{"Issues":[{"FromLinter":"errcheck","Text":"Error return value is not checked","Severity":"warning","Pos":{"Filename":"main.go","Line":3,"Column":5}}]}`)
	diags, err = parseGolangciLintJSON(normal, "/tmp/x/main.go")
	if err != nil || len(diags) != 1 {
		t.Fatalf("normal parse = %+v, %v", diags, err)
	}
	if diags[0].Line != 3 || diags[0].Column != 5 || diags[0].RuleID != "errcheck" {
		t.Fatalf("normal diagnostic = %+v", diags[0])
	}
}

func TestAuditGoReleaseArchiveSelection(t *testing.T) {
	release := goRelease{
		Version: "go1.24.4",
		Files: []goReleaseFile{
			{Filename: "go1.24.4.src.tar.gz", OS: "linux", Arch: goPlatformArch(), Kind: "source"},
			{Filename: "go1.24.4.other.tar.gz", OS: "plan9", Arch: goPlatformArch(), Kind: "archive"},
			{Filename: "go1.24.4.match.tar.gz", OS: runtime.GOOS, Arch: goPlatformArch(), Kind: "archive", SHA256: strings.Repeat("a", 64)},
		},
	}
	file, err := goArchiveForRelease(release)
	if err != nil {
		t.Fatalf("select archive: %v", err)
	}
	if file.Filename != "go1.24.4.match.tar.gz" {
		t.Fatalf("selected %q, want go1.24.4.match.tar.gz", file.Filename)
	}

	if _, err := findGoRelease([]goRelease{release}, "1.24.4"); err != nil {
		t.Fatalf("find release: %v", err)
	}
	if _, err := findGoRelease([]goRelease{release}, "1.25.0"); err == nil {
		t.Fatal("unknown version should fail")
	}

	missing := goRelease{Version: "go1.24.4", Files: []goReleaseFile{{OS: "plan9", Arch: goPlatformArch(), Kind: "archive"}}}
	if _, err := goArchiveForRelease(missing); err == nil {
		t.Fatal("missing platform archive should fail")
	}
}
