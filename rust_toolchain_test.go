package main

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func isolateRustTestConfig(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	home := t.TempDir()
	originalHome, _ := os.UserHomeDir()
	if runtime.GOOS == "windows" {
		if profile := os.Getenv("USERPROFILE"); profile != "" {
			originalHome = profile
		}
	}
	// Keep rustup/cargo's real homes available so rustup shims can resolve
	// the active toolchain while HOME itself stays isolated.
	if os.Getenv("RUSTUP_HOME") == "" && originalHome != "" {
		if candidate := filepath.Join(originalHome, ".rustup"); dirExists(candidate) {
			t.Setenv("RUSTUP_HOME", candidate)
		}
	}
	if os.Getenv("CARGO_HOME") == "" && originalHome != "" {
		if candidate := filepath.Join(originalHome, ".cargo"); dirExists(candidate) {
			t.Setenv("CARGO_HOME", candidate)
		}
	}
	t.Setenv("XDG_CONFIG_HOME", dir)
	t.Setenv("HOME", home)
	t.Setenv("RUSTUP_TOOLCHAIN", "")
	if runtime.GOOS == "windows" {
		t.Setenv("AppData", dir)
		t.Setenv("USERPROFILE", home)
	}
	invalidateRustCache()
	t.Cleanup(invalidateRustCache)
	return dir
}

func writeRustTestFile(t *testing.T, path, content string, perm os.FileMode) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatalf("mkdir for %s: %v", path, err)
	}
	if err := os.WriteFile(path, []byte(content), perm); err != nil {
		t.Fatalf("write %s: %v", path, err)
	}
}

func requireUnixFakeRustScripts(t *testing.T) {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("fake shell-script Rust toolchains are not executable on Windows")
	}
}

func writeFakeRustScript(t *testing.T, dir, name, script string) string {
	t.Helper()
	path := filepath.Join(dir, name)
	writeRustTestFile(t, path, "#!/bin/sh\n"+script+"\n", 0o755)
	return path
}

func fakeRustInstall(t *testing.T, dir string) (rustc, cargo, rustup, analyzer, rustfmt string) {
	t.Helper()
	rustc = writeFakeRustScript(t, dir, "rustc", `case "$1" in
  --version) echo 'rustc 1.88.0 (fake 2025-01-01)'; echo 'host: x86_64-test'; echo 'release: 1.88.0' ;;
  --print) echo '/fake/sysroot' ;;
  *) exit 0 ;;
esac`)
	cargo = writeFakeRustScript(t, dir, "cargo", `case "$1" in
  --version) echo 'cargo 1.88.0 (fake 2025-01-01)' ;;
  clippy)
    if [ "$2" = "--version" ]; then echo 'clippy 0.1.88 (fake 2025-01-01)'; fi ;;
  *) echo 'cargo ok' ;;
esac`)
	rustup = writeFakeRustScript(t, dir, "rustup", `echo 'rustup 1.28.0 (fake 2025-01-01)'`)
	analyzer = writeFakeRustScript(t, dir, "rust-analyzer", `echo 'rust-analyzer 0.3.2000 (fake 2025-01-01)'`)
	rustfmt = writeFakeRustScript(t, dir, "rustfmt", `echo 'rustfmt 1.8.0-stable (fake 2025-01-01)'`)
	return
}

func TestRustToolchainRegistryAndProjectRoot(t *testing.T) {
	isolateRustTestConfig(t)
	tc := GetToolchain("rust")
	if tc == nil || tc.LSP == nil || tc.Formatter == nil || tc.Linter == nil {
		t.Fatalf("rust toolchain is not fully registered: %+v", tc)
	}
	if tc.LSP.Command != "rust-analyzer" || tc.Formatter.Command != "rustfmt" || tc.Linter.Command != "clippy" {
		t.Fatalf("unexpected rust tool commands: lsp=%q formatter=%q linter=%q", tc.LSP.Command, tc.Formatter.Command, tc.Linter.Command)
	}
	for _, marker := range []string{"Cargo.toml", "Cargo.lock", ".cargo/config.toml"} {
		if !containsEntry(tc.Markers, marker) {
			t.Errorf("rust markers missing %q: %v", marker, tc.Markers)
		}
	}
	if canonicalToolchainLang("rust") != "rust" {
		t.Fatalf("canonicalToolchainLang(rust) = %q", canonicalToolchainLang("rust"))
	}

	project := t.TempDir()
	writeRustTestFile(t, filepath.Join(project, "Cargo.toml"), "[package]\nname = \"demo\"\nversion = \"0.1.0\"\nedition = \"2021\"\n", 0o644)
	src := filepath.Join(project, "src", "main.rs")
	writeRustTestFile(t, src, "fn main() {}\n", 0o644)
	root, err := (&App{}).ResolveProjectRoot("rust", src, "")
	if err != nil {
		t.Fatalf("ResolveProjectRoot(rust): %v", err)
	}
	if root != project {
		t.Fatalf("ResolveProjectRoot(rust) = %q, want %q", root, project)
	}
}

func TestRustConfigRoundTripAndValidation(t *testing.T) {
	isolateRustTestConfig(t)
	app := &App{}
	cfg := app.GetRustConfig()
	if cfg.DefaultProfile != "debug" {
		t.Fatalf("default profile = %q, want debug", cfg.DefaultProfile)
	}
	cfg.DefaultProfile = "release"
	cfg.Offline = true
	cfg.Locked = true
	cfg.Target = "x86_64-unknown-linux-gnu"
	cfg.Toolchain = "stable"
	if _, err := app.SetRustConfig(cfg); err != nil {
		t.Fatalf("SetRustConfig(valid): %v", err)
	}
	got := app.GetRustConfig()
	if got.DefaultProfile != "release" || !got.Offline || !got.Locked || got.Target != cfg.Target || got.Toolchain != "stable" {
		t.Fatalf("config did not round-trip: %+v", got)
	}
	bad := RustConfig{CargoPath: filepath.Join(t.TempDir(), "does-not-exist")}
	if _, err := app.SetRustConfig(bad); err == nil {
		t.Fatal("SetRustConfig accepted a nonexistent tool path")
	}
	bad.Target = "-bad target"
	if _, err := app.SetRustConfig(bad); err == nil {
		t.Fatal("SetRustConfig accepted an invalid target")
	}
}

func TestRustFakeEnvironmentReportsBrokenAnalyzerShim(t *testing.T) {
	requireUnixFakeRustScripts(t)
	isolateRustTestConfig(t)
	dir := t.TempDir()
	rustc, cargo, rustup, analyzer, rustfmt := fakeRustInstall(t, dir)
	// rustup installs a shim for rust-analyzer even when the component is
	// missing. Running it fails; the shim file existing must not count as
	// installed/functional.
	writeRustTestFile(t, analyzer, "#!/bin/sh\necho \"error: Unknown binary 'rust-analyzer' in official toolchain\" >&2\nexit 1\n", 0o755)
	// clippy also reports a missing component through cargo clippy.
	cargoBrokenClippy := writeFakeRustScript(t, filepath.Join(dir, "broken-clippy"), "cargo", `case "$1" in
  --version) echo 'cargo 1.88.0 (fake 2025-01-01)' ;;
  clippy) echo 'error: no such command: clippy' >&2; exit 1 ;;
  *) exit 0 ;;
esac`)
	app := &App{}
	env, err := app.SetRustConfig(RustConfig{
		RustcPath:    rustc,
		CargoPath:    cargoBrokenClippy,
		RustupPath:   rustup,
		AnalyzerPath: analyzer,
		RustfmtPath:  rustfmt,
	})
	if err != nil {
		t.Fatalf("SetRustConfig: %v", err)
	}
	if env.Selected == nil || !env.Selected.Functional {
		t.Fatalf("expected functional rust installation: %+v", env.Selected)
	}
	if env.Selected.Version != "1.88.0" {
		t.Fatalf("rust version = %q, want 1.88.0", env.Selected.Version)
	}
	byID := map[string]RustToolStatus{}
	for _, tool := range env.Tools {
		byID[tool.ID] = tool
	}
	if tool := byID["rust-analyzer"]; !tool.Installed || tool.Functional || tool.Error == "" {
		t.Fatalf("broken rust-analyzer shim misreported: %+v", tool)
	}
	if tool := byID["clippy"]; !tool.Installed || tool.Functional || tool.Error == "" {
		t.Fatalf("missing clippy component misreported: %+v", tool)
	}
	if tool := byID["rustfmt"]; !tool.Functional {
		t.Fatalf("rustfmt should be functional: %+v", tool)
	}

	status, err := app.CheckLanguageTools("rust")
	if err != nil {
		t.Fatalf("CheckLanguageTools(rust): %v", err)
	}
	if !status.LanguageInstalled {
		t.Fatalf("language should be installed: %+v", status)
	}
	if status.ToolsInstalled {
		t.Fatalf("tools should not be reported installed: %+v", status)
	}
	if !containsEntry(status.MissingTools, "rust-analyzer") {
		t.Fatalf("rust-analyzer missing from missingTools: %+v", status)
	}
	if containsEntry(status.MissingTools, "rustfmt") {
		t.Fatalf("functional rustfmt reported missing: %+v", status)
	}
	if !containsEntry(status.OptionalMissingTools, "clippy") {
		t.Fatalf("clippy missing from optionalMissingTools: %+v", status)
	}
	if !status.AutoInstallable {
		t.Fatalf("rustup is functional, so component install should be auto-installable: %+v", status)
	}
	_ = cargo
}

func TestRustMissingRustupIsNotAutoInstallable(t *testing.T) {
	requireUnixFakeRustScripts(t)
	isolateRustTestConfig(t)
	dir := t.TempDir()
	rustc, cargo, _, analyzer, rustfmt := fakeRustInstall(t, dir)
	// Replace analyzer with broken shim and remove rustup from PATH by using
	// custom tool paths while clearing PATH.
	writeRustTestFile(t, analyzer, "#!/bin/sh\necho 'missing rust-analyzer' >&2\nexit 1\n", 0o755)
	t.Setenv("PATH", t.TempDir())
	t.Setenv("CARGO_HOME", t.TempDir())
	invalidateRustCache()
	app := &App{}
	if _, err := app.SetRustConfig(RustConfig{
		RustcPath:    rustc,
		CargoPath:    cargo,
		AnalyzerPath: analyzer,
		RustfmtPath:  rustfmt,
	}); err != nil {
		t.Fatalf("SetRustConfig: %v", err)
	}
	status, err := app.CheckLanguageTools("rust")
	if err != nil {
		t.Fatalf("CheckLanguageTools(rust): %v", err)
	}
	if !status.LanguageInstalled {
		t.Fatalf("rustc/cargo are functional; language should be installed: %+v", status)
	}
	if status.ToolsInstalled || !containsEntry(status.MissingTools, "rust-analyzer") {
		t.Fatalf("missing analyzer not reported: %+v", status)
	}
	if status.AutoInstallable {
		t.Fatalf("missing rustup must not be auto-installable: %+v", status)
	}
	if status.InstallHint == "" || !strings.Contains(status.InstallHint, "rustup") {
		t.Fatalf("expected actionable rustup guidance, got %q", status.InstallHint)
	}
	if err := app.InstallTools("rust"); err == nil {
		t.Fatal("InstallTools(rust) succeeded without a working rustup")
	}
}

func TestRustLSPResolutionAndInitializationOptions(t *testing.T) {
	requireUnixFakeRustScripts(t)
	isolateRustTestConfig(t)
	dir := t.TempDir()
	rustc, cargo, rustup, analyzer, rustfmt := fakeRustInstall(t, dir)
	app := &App{}
	if _, err := app.SetRustConfig(RustConfig{
		RustcPath:      rustc,
		CargoPath:      cargo,
		RustupPath:     rustup,
		AnalyzerPath:   analyzer,
		RustfmtPath:    rustfmt,
		DefaultProfile: "debug",
		Target:         "x86_64-unknown-linux-gnu",
		Toolchain:      "stable",
		Offline:        true,
		Locked:         true,
		Features:       []string{"zeta", "alpha"},
	}); err != nil {
		t.Fatalf("SetRustConfig: %v", err)
	}

	cmd, args, env, err := ResolveRustLSP(context.Background(), t.TempDir())
	if err != nil {
		t.Fatalf("ResolveRustLSP: %v", err)
	}
	if cmd != analyzer || len(args) != 0 {
		t.Fatalf("ResolveRustLSP = %q %v, want %q", cmd, args, analyzer)
	}
	joinedEnv := strings.Join(env, "\n")
	for _, want := range []string{"RUSTUP_TOOLCHAIN=stable", "CARGO_NET_OFFLINE=true"} {
		if !strings.Contains(joinedEnv, want) {
			t.Fatalf("ResolveRustLSP env missing %q: %v", want, env)
		}
	}

	profile, err := app.GetLanguageProfile("rust", t.TempDir())
	if err != nil {
		t.Fatalf("GetLanguageProfile(rust): %v", err)
	}
	if profile == nil || profile.InitializationOptions == nil {
		t.Fatalf("missing Rust initializationOptions: %+v", profile)
	}
	opts := profile.InitializationOptions
	if opts["checkOnSave"] != true {
		t.Fatalf("checkOnSave = %v, want true", opts["checkOnSave"])
	}
	check, _ := opts["check"].(map[string]any)
	if check["command"] != "clippy" {
		t.Fatalf("check.command = %v, want clippy when clippy is functional", check["command"])
	}
	cargoOpts, _ := opts["cargo"].(map[string]any)
	if cargoOpts["target"] != "x86_64-unknown-linux-gnu" {
		t.Fatalf("cargo.target = %v", cargoOpts["target"])
	}
	features, _ := cargoOpts["features"].([]string)
	if len(features) != 2 || features[0] != "alpha" || features[1] != "zeta" {
		t.Fatalf("cargo.features = %#v, want sorted [alpha zeta]", cargoOpts["features"])
	}
	extraEnv, _ := cargoOpts["extraEnv"].(map[string]any)
	if extraEnv["CARGO_NET_OFFLINE"] != "true" || extraEnv["RUSTUP_TOOLCHAIN"] != "stable" {
		t.Fatalf("cargo.extraEnv = %#v", extraEnv)
	}
	extraArgs, _ := cargoOpts["extraArgs"].([]string)
	if len(extraArgs) != 2 || extraArgs[0] != "--offline" || extraArgs[1] != "--locked" {
		t.Fatalf("cargo.extraArgs = %#v", cargoOpts["extraArgs"])
	}

	// A broken rust-analyzer shim must fail resolution with actionable guidance.
	brokenAnalyzer := writeFakeRustScript(t, t.TempDir(), "rust-analyzer", `echo 'error: Unknown binary rust-analyzer' >&2; exit 1`)
	if _, err := app.SetRustConfig(RustConfig{
		RustcPath:    rustc,
		CargoPath:    cargo,
		RustupPath:   rustup,
		AnalyzerPath: brokenAnalyzer,
		RustfmtPath:  rustfmt,
	}); err != nil {
		t.Fatalf("SetRustConfig(broken analyzer): %v", err)
	}
	if _, _, _, err := ResolveRustLSP(context.Background(), t.TempDir()); err == nil || !strings.Contains(err.Error(), "rustup component add rust-analyzer") {
		t.Fatalf("ResolveRustLSP(broken analyzer) = %v, want actionable component hint", err)
	}
}

func TestRustCreateProjectInvalidatesEnvironmentCache(t *testing.T) {
	isolateRustTestConfig(t)
	app := &App{}
	dest := filepath.Join(t.TempDir(), "cached_project")
	before := app.RustEnvironment(dest)
	if before.Project != nil {
		t.Fatalf("missing project should not have project info: %+v", before.Project)
	}
	if _, err := app.RustCreateProject(dest, "binary", "cached_project"); err != nil {
		t.Fatalf("RustCreateProject: %v", err)
	}
	after := app.RustEnvironment(dest)
	if after.Project == nil {
		t.Fatal("RustEnvironment returned stale cached environment without project info")
	}
	if after.Project.Error != "" || after.Project.PackageName != "cached_project" {
		t.Fatalf("unexpected project info after create: %+v", after.Project)
	}
}

func TestParseCargoClippyJSONFiltersFile(t *testing.T) {
	target := "/project/src/main.rs"
	output := strings.Join([]string{
		`{"reason":"compiler-artifact","package_id":"demo 0.1.0"}`,
		`{"reason":"compiler-message","message":{"level":"warning","message":"unused variable: ` + "`x`" + `","code":{"code":"unused_variables"},"spans":[{"file_name":"src/main.rs","line_start":4,"column_start":9,"is_primary":true}]}}`,
		`{"reason":"compiler-message","message":{"level":"error","message":"mismatched types","code":{"code":"E0308"},"spans":[{"file_name":"src/lib.rs","line_start":2,"column_start":3,"is_primary":true}]}}`,
	}, "\n")
	diags, err := parseCargoClippyJSON([]byte(output), target)
	if err != nil {
		t.Fatalf("parseCargoClippyJSON: %v", err)
	}
	if len(diags) != 1 {
		t.Fatalf("expected 1 diagnostic for target file, got %d: %+v", len(diags), diags)
	}
	d := diags[0]
	if d.Severity != "warning" || d.Line != 4 || d.Column != 9 || d.RuleID != "unused_variables" || !strings.Contains(d.Message, "unused variable") {
		t.Fatalf("unexpected diagnostic: %+v", d)
	}
}

func TestParseCargoPrettyDiagnostics(t *testing.T) {
	output := strings.Join([]string{
		"   Compiling demo v0.1.0 (/tmp/demo)",
		"warning: unused variable: `x`",
		" --> src/main.rs:3:9",
		"  |",
		"error[E0425]: cannot find value `y` in this scope",
		" --> src/lib.rs:7:13",
		"  |",
		"error: could not compile `demo` (bin \"demo\") due to 1 previous error",
		"warning: build failed, waiting for other jobs to finish...",
	}, "\n")
	diags := parseCargoPrettyDiagnostics(output, "/tmp/demo")
	if len(diags) != 2 {
		t.Fatalf("expected 2 diagnostics, got %d: %+v", len(diags), diags)
	}
	if diags[0].Severity != "warning" || diags[0].Line != 3 || diags[0].Column != 9 {
		t.Fatalf("unexpected warning diagnostic: %+v", diags[0])
	}
	if diags[1].Severity != "error" || diags[1].Line != 7 || diags[1].RuleID != "E0425" {
		t.Fatalf("unexpected error diagnostic: %+v", diags[1])
	}
	if filepath.Base(diags[1].Message) == "" {
		t.Fatalf("diagnostic message missing: %+v", diags[1])
	}
}

func TestRustProjectInfoInvalidManifest(t *testing.T) {
	isolateRustTestConfig(t)
	app := &App{}
	empty := t.TempDir()
	info, err := app.RustProjectInfo(empty)
	if err != nil {
		t.Fatalf("RustProjectInfo(empty): %v", err)
	}
	if info.Error == "" || !strings.Contains(strings.ToLower(info.Error), "cargo.toml") {
		t.Fatalf("missing Cargo.toml not explained: %+v", info)
	}
	if _, err := app.RustBuild(empty, "", "debug", ""); err == nil || !strings.Contains(strings.ToLower(err.Error()), "cargo.toml") {
		t.Fatalf("RustBuild without Cargo.toml = %v", err)
	}

	project := t.TempDir()
	writeRustTestFile(t, filepath.Join(project, "Cargo.toml"), "[package\nname = broken\n", 0o644)
	info, err = app.RustProjectInfo(project)
	if err != nil {
		t.Fatalf("RustProjectInfo(invalid): %v", err)
	}
	if info.Error == "" {
		t.Fatalf("invalid manifest was not reported: %+v", info)
	}
}

func TestRustActionInputValidation(t *testing.T) {
	isolateRustTestConfig(t)
	app := &App{}
	project := t.TempDir()
	writeRustTestFile(t, filepath.Join(project, "Cargo.toml"), "[package]\nname = \"demo\"\nversion = \"0.1.0\"\nedition = \"2021\"\n", 0o644)
	if _, err := app.RustBuild(project, "-bad", "debug", ""); err == nil {
		t.Fatal("RustBuild accepted an invalid package name")
	}
	if _, err := app.RustBuild(project, "", "debug", "--target"); err == nil {
		t.Fatal("RustBuild accepted an invalid target")
	}
	if _, err := app.RustBuild(project, "", "weird", ""); err == nil {
		t.Fatal("RustBuild accepted an invalid profile")
	}
	if _, err := app.RustAddDependency(RustDependencyRequest{Root: project, Name: "../bad"}); err == nil {
		t.Fatal("RustAddDependency accepted an invalid crate name")
	}
	if _, err := app.RustCreateProject(filepath.Join(project, "nested"), "binary", "bad name"); err == nil {
		t.Fatal("RustCreateProject accepted an invalid package name")
	}
	if _, err := app.RustCreateProject(project, "binary", "demo"); err == nil {
		t.Fatal("RustCreateProject overwrote a non-empty directory")
	}
}

func TestRustTemplatesAndValidation(t *testing.T) {
	isolateRustTestConfig(t)
	app := &App{}
	kinds := []string{"binary", "cli", "library", "workspace", "multi-module"}
	for _, kind := range kinds {
		root := filepath.Join(t.TempDir(), "demo")
		res, err := app.RustCreateProject(root, kind, "demo")
		if err != nil {
			t.Fatalf("RustCreateProject(%s): %v", kind, err)
		}
		if !res.Success || !fileExists(filepath.Join(root, "Cargo.toml")) {
			t.Fatalf("template %s not created: %+v", kind, res)
		}
		switch kind {
		case "binary", "cli", "multi-module":
			if !fileExists(filepath.Join(root, "src", "main.rs")) {
				t.Errorf("%s missing src/main.rs", kind)
			}
		case "library":
			if !fileExists(filepath.Join(root, "src", "lib.rs")) {
				t.Errorf("library missing src/lib.rs")
			}
		case "workspace":
			if !fileExists(filepath.Join(root, "crates", "app", "Cargo.toml")) || !fileExists(filepath.Join(root, "crates", "core", "Cargo.toml")) {
				t.Errorf("workspace members missing")
			}
		}
	}
	if _, err := app.RustCreateProject(filepath.Join(t.TempDir(), "x"), "unknown", "demo"); err == nil {
		t.Fatal("RustCreateProject accepted unknown kind")
	}
}

func TestRustRealWorkflow(t *testing.T) {
	isolateRustTestConfig(t)
	app := &App{}
	env := app.RustEnvironment("")
	if env.Selected == nil || !env.Selected.Functional {
		t.Skipf("Rust is not installed on this machine: %s", env.Error)
	}
	if _, err := resolveRustToolBinary("rustc", ""); err != nil {
		t.Skipf("rustc unavailable: %v", err)
	}

	base := t.TempDir()
	// binary: build, check, format, clippy, clean.
	binDir := filepath.Join(base, "hello-binary")
	if _, err := app.RustCreateProject(binDir, "binary", "hello_binary"); err != nil {
		t.Fatalf("create binary: %v", err)
	}
	if res, err := app.RustCheck(binDir, "", "debug", ""); err != nil || !res.Success {
		t.Fatalf("RustCheck binary: %v, result=%+v", err, res)
	}
	if res, err := app.RustBuild(binDir, "", "debug", ""); err != nil || !res.Success {
		t.Fatalf("RustBuild binary: %v, result=%+v", err, res)
	}
	if res, err := app.RustRun(binDir, "", "debug", "", nil); err != nil || !res.Success || !strings.Contains(res.Output, "Hello, world!") {
		t.Fatalf("RustRun binary: %v, result=%+v", err, res)
	}
	if res, err := app.RustTest(binDir, "", "debug", ""); err != nil || !res.Success {
		t.Fatalf("RustTest binary: %v, result=%+v", err, res)
	}
	if res, err := app.RustClippy(binDir, "", "debug", ""); err != nil || !res.Success {
		t.Fatalf("RustClippy binary: %v, result=%+v", err, res)
	}
	if res, err := app.RustFormat(binDir); err != nil || !res.Success {
		t.Fatalf("RustFormat binary: %v, result=%+v", err, res)
	}
	mainFile := filepath.Join(binDir, "src", "main.rs")
	unformatted := "fn main(){println!(\"Hello, world!\");}\n"
	formatted, err := app.FormatDocument("rust", mainFile, unformatted)
	if err != nil {
		t.Fatalf("FormatDocument(rust): %v", err)
	}
	if !strings.Contains(formatted, "fn main()") || !strings.Contains(formatted, "\n") {
		t.Fatalf("unexpected formatted Rust output: %q", formatted)
	}
	if res, err := app.RustClean(binDir, ""); err != nil || !res.Success {
		t.Fatalf("RustClean binary: %v, result=%+v", err, res)
	}

	// cli: real run args.
	cliDir := filepath.Join(base, "hello-cli")
	if _, err := app.RustCreateProject(cliDir, "cli", "hello_cli"); err != nil {
		t.Fatalf("create cli: %v", err)
	}
	if res, err := app.RustRun(cliDir, "", "debug", "", []string{"--name", "Rust"}); err != nil || !res.Success || !strings.Contains(res.Output, "Hello, Rust!") {
		t.Fatalf("RustRun cli: %v, result=%+v", err, res)
	}

	// library: tests.
	libDir := filepath.Join(base, "hello-lib")
	if _, err := app.RustCreateProject(libDir, "library", "hello_lib"); err != nil {
		t.Fatalf("create library: %v", err)
	}
	if res, err := app.RustTest(libDir, "", "debug", ""); err != nil || !res.Success {
		t.Fatalf("RustTest library: %v, result=%+v", err, res)
	}

	// workspace: metadata, package selection, build/run/test.
	wsDir := filepath.Join(base, "hello-workspace")
	if _, err := app.RustCreateProject(wsDir, "workspace", "hello_workspace"); err != nil {
		t.Fatalf("create workspace: %v", err)
	}
	info, err := app.RustProjectInfo(wsDir)
	if err != nil {
		t.Fatalf("RustProjectInfo(workspace): %v", err)
	}
	if info.Error != "" || !info.Workspace || len(info.Packages) != 2 {
		t.Fatalf("workspace metadata unexpected: %+v", info)
	}
	if res, err := app.RustBuild(wsDir, "hello_workspace-app", "debug", ""); err != nil || !res.Success {
		t.Fatalf("RustBuild workspace app: %v, result=%+v", err, res)
	}
	if res, err := app.RustRun(wsDir, "hello_workspace-app", "debug", "", nil); err != nil || !res.Success || !strings.Contains(res.Output, "Hello from workspace") {
		t.Fatalf("RustRun workspace app: %v, result=%+v", err, res)
	}
	if res, err := app.RustTest(wsDir, "", "debug", ""); err != nil || !res.Success {
		t.Fatalf("RustTest workspace: %v, result=%+v", err, res)
	}

	// multi-module: build/test.
	multiDir := filepath.Join(base, "hello-multi")
	if _, err := app.RustCreateProject(multiDir, "multi-module", "hello_multi"); err != nil {
		t.Fatalf("create multi-module: %v", err)
	}
	if res, err := app.RustTest(multiDir, "", "debug", ""); err != nil || !res.Success {
		t.Fatalf("RustTest multi-module: %v, result=%+v", err, res)
	}

	// dependency management against a local path crate (no network).
	depDir := filepath.Join(base, "local-dep")
	if _, err := app.RustCreateProject(depDir, "library", "local_dep"); err != nil {
		t.Fatalf("create local dep: %v", err)
	}
	depApp := filepath.Join(base, "dep-app")
	if _, err := app.RustCreateProject(depApp, "binary", "dep_app"); err != nil {
		t.Fatalf("create dep app: %v", err)
	}
	if env := app.RustEnvironment(depApp); env.Project == nil || env.Project.Error != "" {
		t.Fatalf("prime dependency project cache: %+v", env.Project)
	}
	if _, err := app.RustAddDependency(RustDependencyRequest{Root: depApp, Path: depDir, Name: "local_dep"}); err != nil {
		t.Fatalf("RustAddDependency(path): %v", err)
	}
	manifest, _ := os.ReadFile(filepath.Join(depApp, "Cargo.toml"))
	if !strings.Contains(string(manifest), "local_dep") {
		t.Fatalf("dependency not added to Cargo.toml:\n%s", manifest)
	}
	if env := app.RustEnvironment(depApp); env.Project == nil || !containsEntry(env.Project.Dependencies, "local_dep") {
		t.Fatalf("environment cache not refreshed after add dependency: %+v", env.Project)
	}
	if _, err := app.RustRemoveDependency(depApp, "", "local_dep", false); err != nil {
		t.Fatalf("RustRemoveDependency: %v", err)
	}
	if env := app.RustEnvironment(depApp); env.Project == nil || containsEntry(env.Project.Dependencies, "local_dep") {
		t.Fatalf("environment cache not refreshed after remove dependency: %+v", env.Project)
	}

	// offline missing dependency behavior: fail clearly and quickly.
	offlineDir := filepath.Join(base, "offline-missing")
	if _, err := app.RustCreateProject(offlineDir, "binary", "offline_missing"); err != nil {
		t.Fatalf("create offline project: %v", err)
	}
	writeRustTestFile(t, filepath.Join(offlineDir, "Cargo.toml"), "[package]\nname = \"offline_missing\"\nversion = \"0.1.0\"\nedition = \"2021\"\n\n[dependencies]\nthis_crate_does_not_exist_mervcode = \"99.0.0\"\n", 0o644)
	cfg := app.GetRustConfig()
	cfg.Offline = true
	if _, err := app.SetRustConfig(cfg); err != nil {
		t.Fatalf("SetRustConfig(offline): %v", err)
	}
	start := time.Now()
	if _, err := app.RustCheck(offlineDir, "", "debug", ""); err == nil {
		t.Fatal("RustCheck succeeded with an un-fetched dependency in offline mode")
	}
	if time.Since(start) > 30*time.Second {
		t.Fatalf("offline failure took too long: %s", time.Since(start))
	}
	cfg.Offline = false
	if _, err := app.SetRustConfig(cfg); err != nil {
		t.Fatalf("restore config: %v", err)
	}
}

func TestRustRunCancellation(t *testing.T) {
	isolateRustTestConfig(t)
	app := &App{}
	env := app.RustEnvironment("")
	if env.Selected == nil || !env.Selected.Functional {
		t.Skipf("Rust is not installed on this machine: %s", env.Error)
	}
	dir := filepath.Join(t.TempDir(), "cancel-demo")
	if _, err := app.RustCreateProject(dir, "binary", "cancel_demo"); err != nil {
		t.Fatalf("create project: %v", err)
	}
	writeRustTestFile(t, filepath.Join(dir, "src", "main.rs"), "fn main() {\n    loop {\n        std::thread::sleep(std::time::Duration::from_millis(50));\n    }\n}\n", 0o644)
	done := make(chan error, 1)
	go func() {
		_, err := app.RustRun(dir, "", "debug", "", nil)
		done <- err
	}()
	deadline := time.Now().Add(20 * time.Second)
	for {
		rustRunsMu.Lock()
		active := len(rustRuns) > 0
		rustRunsMu.Unlock()
		if active {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("RustRun never registered an active run")
		}
		time.Sleep(25 * time.Millisecond)
	}
	time.Sleep(250 * time.Millisecond)
	app.StopAllRustRuns()
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("cancelled RustRun returned nil error")
		}
		if !strings.Contains(strings.ToLower(err.Error()), "cancel") {
			t.Fatalf("cancellation error not reported clearly: %v", err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("cancelled RustRun did not stop promptly")
	}
}
