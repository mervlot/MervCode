package main

import (
	"archive/tar"
	"archive/zip"
	"compress/gzip"
	"context"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

// isolateCppTestConfig redirects the user config directory (and home/Go bin
// lookups) to a temp dir so tests never read or modify the real MervCode
// toolchain registry or cpp.json.
func isolateCppTestConfig(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	home := t.TempDir()
	t.Setenv("XDG_CONFIG_HOME", dir)
	t.Setenv("HOME", home)
	t.Setenv("GOBIN", "")
	t.Setenv("GOPATH", "")
	if runtime.GOOS == "windows" {
		t.Setenv("AppData", dir)
		t.Setenv("USERPROFILE", home)
	}
	return dir
}

func requireUnixFakeScripts(t *testing.T) {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("fake shell-script toolchains are not executable on Windows")
	}
}

func writeCppTestFile(t *testing.T, path, content string, perm os.FileMode) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatalf("mkdir for %s: %v", path, err)
	}
	if err := os.WriteFile(path, []byte(content), perm); err != nil {
		t.Fatalf("write %s: %v", path, err)
	}
}

func writeFakeCppCompiler(t *testing.T, dir, name, version string) string {
	t.Helper()
	path := filepath.Join(dir, name)
	script := fmt.Sprintf(`#!/bin/sh
case "$1" in
  --version) echo '%s' ;;
  -dumpmachine) echo 'x86_64-test' ;;
  *) echo '%s' ;;
esac
exit 0
`, version, version)
	writeCppTestFile(t, path, script, 0o755)
	return path
}

func writeFakeCppTool(t *testing.T, dir, name, output string) string {
	t.Helper()
	path := filepath.Join(dir, name)
	script := fmt.Sprintf("#!/bin/sh\necho '%s'\nexit 0\n", output)
	writeCppTestFile(t, path, script, 0o755)
	return path
}

func buildManagedFakeGcc(t *testing.T) (string, string) {
	t.Helper()
	root, err := cppToolchainsRoot()
	if err != nil {
		t.Fatalf("cppToolchainsRoot: %v", err)
	}
	bin := filepath.Join(root, "gcc", "fake-gcc", "bin")
	writeFakeCppCompiler(t, bin, "g++", "g++ (GCC) 14.2.0")
	writeFakeCppCompiler(t, bin, "gcc", "gcc (GCC) 14.2.0")
	writeFakeCppTool(t, bin, "clangd", "clangd version 19.1.0")
	writeFakeCppTool(t, bin, "clang-format", "clang-format version 19.1.0")
	writeFakeCppTool(t, bin, "clang-tidy", "clang-tidy version 19.1.0")
	writeFakeCppTool(t, bin, "cmake", "cmake version 3.30.0")
	writeFakeCppTool(t, bin, "ninja", "1.12.1")
	writeFakeCppTool(t, bin, "nasm", "NASM version 2.16.01")
	writeFakeCppTool(t, bin, "make", "GNU Make 4.4")
	writeFakeCppTool(t, bin, "gdb", "GNU gdb (GDB) 15.2")
	return bin, "managed-gcc-" + sanitizeID(bin)
}

func TestParseClangTidyOutputFiltersTargetFile(t *testing.T) {
	output := strings.Join([]string{
		"/project/src/main.cpp:12:5: warning: use nullptr [modernize-use-nullptr]",
		"/project/include/header.h:44:9: warning: header warning [bugprone-x]",
		"/project/src/main.cpp:20:1: error: 'nope.h' file not found [clang-diagnostic-error]",
		"/project/src/main.cpp:21:2: note: declared here",
		"/project/src/main.cpp:22:3: remark: something useful [misc-remark]",
		"    1 | #include \"header.h\"",
		"C:\\proj\\src\\win.cpp:7:3: warning: windows path [check-win]",
		"src/rel.cpp:5:1: warning: relative path [check-rel]",
	}, "\n")

	diags, err := parseClangTidyOutput([]byte(output), "/project/src/main.cpp")
	if err != nil {
		t.Fatalf("parseClangTidyOutput: %v", err)
	}
	if len(diags) != 4 {
		t.Fatalf("got %d diagnostics, want 4: %+v", len(diags), diags)
	}
	want := []struct {
		sev  string
		line int
		col  int
		rule string
		msg  string
	}{
		{"warning", 12, 5, "modernize-use-nullptr", "use nullptr"},
		{"error", 20, 1, "clang-diagnostic-error", "'nope.h' file not found"},
		{"info", 21, 2, "", "declared here"},
		{"info", 22, 3, "misc-remark", "something useful"},
	}
	for i, w := range want {
		d := diags[i]
		if d.Severity != w.sev || d.Line != w.line || d.Column != w.col || d.RuleID != w.rule || d.Message != w.msg {
			t.Errorf("diag[%d] = %+v, want %+v", i, d, w)
		}
	}
	for _, d := range diags {
		if d.Line == 44 {
			t.Fatalf("header diagnostic leaked into target file: %+v", d)
		}
	}

	winDiags, err := parseClangTidyOutput([]byte(output), `C:\proj\src\win.cpp`)
	if err != nil {
		t.Fatalf("parse windows target: %v", err)
	}
	if len(winDiags) != 1 || winDiags[0].Line != 7 || winDiags[0].RuleID != "check-win" {
		t.Fatalf("windows target diags = %+v", winDiags)
	}

	relDiags, err := parseClangTidyOutput([]byte(output), "/project/src/rel.cpp")
	if err != nil {
		t.Fatalf("parse relative target: %v", err)
	}
	if len(relDiags) != 1 || relDiags[0].Line != 5 || relDiags[0].RuleID != "check-rel" {
		t.Fatalf("relative target diags = %+v", relDiags)
	}
}

func TestCppExtLanguageMapping(t *testing.T) {
	cases := map[string]string{
		".c": "c", ".h": "c", ".i": "c",
		".cpp": "cpp", ".cc": "cpp", ".cxx": "cpp", ".c++": "cpp", ".ii": "cpp",
		".hpp": "cpp", ".hh": "cpp", ".hxx": "cpp", ".h++": "cpp",
		".inl": "cpp", ".ipp": "cpp", ".tpp": "cpp",
		".txt": "", ".py": "",
	}
	for ext, want := range cases {
		if got := cppExtLanguage(ext); got != want {
			t.Errorf("cppExtLanguage(%q) = %q, want %q", ext, got, want)
		}
	}
	for _, ext := range []string{".h", ".hpp", ".hh", ".hxx", ".h++", ".inl", ".ipp", ".tpp"} {
		if !isCppHeaderExt(ext) {
			t.Errorf("isCppHeaderExt(%q) = false", ext)
		}
	}
	for _, ext := range []string{".c", ".cpp", ".cc"} {
		if isCppHeaderExt(ext) {
			t.Errorf("isCppHeaderExt(%q) = true", ext)
		}
	}
}

func TestProbeCppCompilerKindAndSiblingPairing(t *testing.T) {
	requireUnixFakeScripts(t)
	isolateCppTestConfig(t)
	bin := t.TempDir()

	clangxx := writeFakeCppCompiler(t, bin, "clang++", "clang version 19.1.0")
	clang := writeFakeCppCompiler(t, bin, "clang", "clang version 19.1.0")
	link := filepath.Join(bin, "c++")
	if err := os.Symlink(clangxx, link); err != nil {
		t.Fatalf("symlink c++: %v", err)
	}

	tc := probeCppCompiler("c++", link)
	if !tc.Available {
		t.Fatalf("probe clang++ symlink unavailable: %+v", tc)
	}
	if tc.Kind != "clang" {
		t.Fatalf("kind = %q, want clang (real path resolves to clang++): %+v", tc.Kind, tc)
	}
	if !strings.HasPrefix(tc.ID, "system-clang-") {
		t.Fatalf("id = %q, want system-clang-*", tc.ID)
	}
	if tc.CompilerCXX != link {
		t.Fatalf("CompilerCXX = %q, want %q", tc.CompilerCXX, link)
	}
	if tc.CompilerC != clang {
		t.Fatalf("CompilerC = %q, want sibling %q (not PATH lookup)", tc.CompilerC, clang)
	}
	if tc.Target != "x86_64-test" {
		t.Fatalf("target = %q", tc.Target)
	}

	gpp := writeFakeCppCompiler(t, bin, "g++", "g++ (GCC) 14.2.0")
	gcc := writeFakeCppCompiler(t, bin, "gcc", "gcc (GCC) 14.2.0")
	gtc := probeCppCompiler("g++", gpp)
	if !gtc.Available || gtc.Kind != "gcc" || gtc.CompilerC != gcc {
		t.Fatalf("GCC probe = %+v, want kind gcc paired with %s", gtc, gcc)
	}

	// A version banner identifying Clang wins over a non-clang filename.
	weird := writeFakeCppCompiler(t, bin, "weird-cxx-driver", "Apple clang version 16.0.0")
	wtc := probeCppCompiler("weird-cxx-driver", weird)
	if !wtc.Available || wtc.Kind != "clang" || !strings.HasPrefix(wtc.ID, "system-clang-") {
		t.Fatalf("version-based kind probe = %+v", wtc)
	}

	// Tools beside the compiler win over PATH lookups.
	writeFakeCppTool(t, bin, "clangd", "clangd near compiler")
	other := t.TempDir()
	writeFakeCppTool(t, other, "clangd", "clangd elsewhere")
	t.Setenv("PATH", other)
	near, err := resolveCppToolNear(bin, "clangd")
	if err != nil {
		t.Fatalf("resolveCppToolNear: %v", err)
	}
	if near != filepath.Join(bin, "clangd") {
		t.Fatalf("resolveCppToolNear = %q, want %q", near, filepath.Join(bin, "clangd"))
	}
}

func TestManagedToolchainDetectionAndResolution(t *testing.T) {
	requireUnixFakeScripts(t)
	isolateCppTestConfig(t)
	bin, id := buildManagedFakeGcc(t)
	t.Setenv("PATH", bin)
	cfg := CppConfig{SelectedToolchain: id, StandardC: "c17", StandardCXX: "c++20"}
	if err := saveCppConfig(cfg); err != nil {
		t.Fatalf("saveCppConfig: %v", err)
	}

	if got := cppBinDirByToolchainID(id); got != bin {
		t.Fatalf("cppBinDirByToolchainID(%q) = %q, want %q", id, got, bin)
	}
	if got, err := resolveCppTool("clang-format"); err != nil || got != filepath.Join(bin, "clang-format") {
		t.Fatalf("resolveCppTool(clang-format) = %q, %v", got, err)
	}

	// Recursive detection would blow the stack here when a toolchain is
	// selected; this call must return quickly with the managed toolchain.
	project := t.TempDir()
	buildDir := filepath.Join(project, "build")
	writeCppTestFile(t, filepath.Join(buildDir, "compile_commands.json"), "[]", 0o644)
	clangd, args, env, err := ResolveCppLSP(context.Background(), project)
	if err != nil {
		t.Fatalf("ResolveCppLSP: %v", err)
	}
	if clangd != filepath.Join(bin, "clangd") {
		t.Fatalf("clangd = %q, want %q", clangd, filepath.Join(bin, "clangd"))
	}
	joined := strings.Join(args, " ")
	if !strings.Contains(joined, "--compile-commands-dir="+buildDir) {
		t.Errorf("args missing compile commands dir %q: %v", buildDir, args)
	}
	if !strings.Contains(joined, "--query-driver=") {
		t.Errorf("args missing --query-driver: %v", args)
	}
	drivers := strings.Join(cppQueryDrivers(), ",")
	if !strings.Contains(drivers, filepath.ToSlash(filepath.Join(bin, "g++"))) {
		t.Errorf("query drivers missing explicit g++ path %q: %v", filepath.Join(bin, "g++"), drivers)
	}
	if !containsEntry(env, "CC="+filepath.Join(bin, "gcc")) {
		t.Errorf("env missing CC: %v", env)
	}
	if !containsEntry(env, "CXX="+filepath.Join(bin, "g++")) {
		t.Errorf("env missing CXX: %v", env)
	}
	if !hasEnvPrefix(env, "PATH=") || !strings.Contains(strings.Join(env, "\n"), "PATH="+bin) {
		t.Errorf("env missing PATH with managed bin: %v", env)
	}

	envInfo := (&App{}).CppEnvironment()
	if envInfo.SelectedID != id {
		t.Fatalf("CppEnvironment.SelectedID = %q, want %q (toolchains=%+v)", envInfo.SelectedID, id, envInfo.Toolchains)
	}
	if len(envInfo.Toolchains) != 1 {
		t.Fatalf("expected managed gcc deduped with system probe, got %d: %+v", len(envInfo.Toolchains), envInfo.Toolchains)
	}
	tc := envInfo.Toolchains[0]
	if !tc.Managed || !tc.Available || tc.Clangd != filepath.Join(bin, "clangd") ||
		tc.ClangFormat != filepath.Join(bin, "clang-format") ||
		tc.ClangTidy != filepath.Join(bin, "clang-tidy") ||
		tc.Debugger != filepath.Join(bin, "gdb") {
		t.Errorf("managed toolchain status incomplete: %+v", tc)
	}
	if envInfo.ClangdPath != filepath.Join(bin, "clangd") {
		t.Errorf("CppEnvironment.ClangdPath = %q", envInfo.ClangdPath)
	}
}

func hasEnvPrefix(env []string, prefix string) bool {
	for _, e := range env {
		if strings.HasPrefix(e, prefix) {
			return true
		}
	}
	return false
}

func TestResolveCppFormatterAndLinterArgs(t *testing.T) {
	requireUnixFakeScripts(t)
	isolateCppTestConfig(t)
	toolBin := t.TempDir()
	writeFakeCppTool(t, toolBin, "clang-format", "clang-format version 19.1.0")
	writeFakeCppTool(t, toolBin, "clang-tidy", "clang-tidy version 19.1.0")
	t.Setenv("PATH", toolBin)

	project := t.TempDir()
	writeCppTestFile(t, filepath.Join(project, "CMakeLists.txt"), "cmake_minimum_required(VERSION 3.20)\n", 0o644)
	src := filepath.Join(project, "src", "main.cpp")
	writeCppTestFile(t, src, "int main(){return 0;}\n", 0o644)
	dbDir := filepath.Join(project, "build")
	writeCppTestFile(t, filepath.Join(dbDir, "compile_commands.json"), "[]", 0o644)

	fmtBin, fmtArgs, err := ResolveCppFormatter(src)
	if err != nil {
		t.Fatalf("ResolveCppFormatter: %v", err)
	}
	if fmtBin != filepath.Join(toolBin, "clang-format") {
		t.Errorf("formatter bin = %q", fmtBin)
	}
	fmtJoined := strings.Join(fmtArgs, " ")
	if !strings.Contains(fmtJoined, "--style=file") || !strings.Contains(fmtJoined, "--fallback-style=LLVM") ||
		!strings.Contains(fmtJoined, "--assume-filename "+src) {
		t.Errorf("formatter args = %v", fmtArgs)
	}

	lintBin, lintArgs, err := ResolveCppLinter(src)
	if err != nil {
		t.Fatalf("ResolveCppLinter: %v", err)
	}
	if lintBin != filepath.Join(toolBin, "clang-tidy") {
		t.Errorf("linter bin = %q", lintBin)
	}
	if !containsEntry(lintArgs, src) || !containsEntry(lintArgs, "-p") || !containsEntry(lintArgs, dbDir) {
		t.Errorf("linter args missing -p dbDir: %v", lintArgs)
	}
	if strings.Contains(strings.Join(lintArgs, " "), "-std=") {
		t.Errorf("linter passed fallback -std even with compile database: %v", lintArgs)
	}

	// Relative compileCommandsDir resolves against the project root marker.
	project2 := t.TempDir()
	writeCppTestFile(t, filepath.Join(project2, "CMakeLists.txt"), "project(x)\n", 0o644)
	src2 := filepath.Join(project2, "src", "app.cpp")
	writeCppTestFile(t, src2, "int main(){return 0;}\n", 0o644)
	customDB := filepath.Join(project2, "custom-db")
	writeCppTestFile(t, filepath.Join(customDB, "compile_commands.json"), "[]", 0o644)
	if err := saveCppConfig(CppConfig{SelectedToolchain: "", CompileCommandsDir: "custom-db", StandardC: "c11", StandardCXX: "c++23"}); err != nil {
		t.Fatalf("save config: %v", err)
	}
	_, lintArgs2, err := ResolveCppLinter(src2)
	if err != nil {
		t.Fatalf("ResolveCppLinter project2: %v", err)
	}
	if !containsEntry(lintArgs2, "-p") || !containsEntry(lintArgs2, customDB) {
		t.Errorf("relative compileCommandsDir not resolved against project root: %v (want %s)", lintArgs2, customDB)
	}
	writeFakeCppTool(t, toolBin, "clangd", "clangd version 19.1.0")
	_, lspArgs, _, err := ResolveCppLSP(context.Background(), project2)
	if err != nil {
		t.Fatalf("ResolveCppLSP(project2): %v", err)
	}
	if !containsEntry(lspArgs, "--compile-commands-dir="+customDB) {
		t.Errorf("LSP args missing project-relative compileCommandsDir: %v (want %s)", lspArgs, customDB)
	}

	// Without a compilation database the configured fallback standard is used.
	project3 := t.TempDir()
	cfile := filepath.Join(project3, "foo.c")
	cppfile := filepath.Join(project3, "foo.cpp")
	writeCppTestFile(t, cfile, "int main(void){return 0;}\n", 0o644)
	writeCppTestFile(t, cppfile, "int main(){return 0;}\n", 0o644)
	_, cArgs, err := ResolveCppLinter(cfile)
	if err != nil {
		t.Fatalf("ResolveCppLinter cfile: %v", err)
	}
	if !strings.HasSuffix(strings.Join(cArgs, " "), "-- -std=c11") {
		t.Errorf("C fallback args = %v, want configured c11", cArgs)
	}
	_, cppArgs, err := ResolveCppLinter(cppfile)
	if err != nil {
		t.Fatalf("ResolveCppLinter cppfile: %v", err)
	}
	if !strings.HasSuffix(strings.Join(cppArgs, " "), "-- -std=c++23") {
		t.Errorf("C++ fallback args = %v, want configured c++23", cppArgs)
	}
	// .h has no compilation database: lint it as a C++ header (clangd's default
	// for headers), using the configured C++ standard.
	headerFile := filepath.Join(project3, "shared.h")
	writeCppTestFile(t, headerFile, "#pragma once\n", 0o644)
	_, hArgs, err := ResolveCppLinter(headerFile)
	if err != nil {
		t.Fatalf("ResolveCppLinter header: %v", err)
	}
	if !strings.HasSuffix(strings.Join(hArgs, " "), "-- -std=c++23 -x c++-header") {
		t.Errorf("header fallback args = %v, want -- -std=c++23 -x c++-header", hArgs)
	}
}

func TestCppConfigRoundTripAndDefaults(t *testing.T) {
	isolateCppTestConfig(t)
	defaults := loadCppConfig()
	if defaults.StandardC != "c17" || defaults.StandardCXX != "c++20" {
		t.Fatalf("default config = %+v", defaults)
	}
	app := &App{}
	cfg, err := app.SetCppConfig(CppConfig{
		SelectedToolchain:  "  managed-gcc-x  ",
		CompileCommandsDir: "  build  ",
		StandardC:          " ",
		StandardCXX:        "",
	})
	if err != nil {
		t.Fatalf("SetCppConfig: %v", err)
	}
	if cfg.SelectedToolchain != "managed-gcc-x" || cfg.CompileCommandsDir != "build" ||
		cfg.StandardC != "c17" || cfg.StandardCXX != "c++20" {
		t.Fatalf("normalized config = %+v", cfg)
	}
	loaded := app.GetCppConfig()
	if loaded != cfg {
		t.Fatalf("GetCppConfig = %+v, want %+v", loaded, cfg)
	}
	path, err := cppConfigPath()
	if err != nil {
		t.Fatalf("cppConfigPath: %v", err)
	}
	if _, err := os.Stat(path + ".tmp"); !os.IsNotExist(err) {
		t.Errorf("temporary config file left behind: %v", err)
	}
	// Raw JSON with missing standard fields picks up defaults.
	writeCppTestFile(t, path, `{"selectedToolchain":"abc"}`, 0o644)
	if got := loadCppConfig(); got.StandardC != "c17" || got.StandardCXX != "c++20" || got.SelectedToolchain != "abc" {
		t.Fatalf("load with partial JSON = %+v", got)
	}
}

func TestCppToolchainEnv(t *testing.T) {
	if env := cppToolchainEnv(nil); env != nil {
		t.Fatalf("nil toolchain env = %v", env)
	}
	t.Setenv("PATH", "/old/path")
	tc := &CppToolchainStatus{BinDir: "/opt/llvm/bin", CompilerC: "/opt/llvm/bin/clang", CompilerCXX: "/opt/llvm/bin/clang++"}
	env := cppToolchainEnv(tc)
	wantPath := "PATH=" + string(filepath.ListSeparator) + "/opt/llvm/bin" + string(filepath.ListSeparator) + "/old/path"
	_ = wantPath
	if len(env) != 3 {
		t.Fatalf("env = %v, want 3 entries", env)
	}
	if env[0] != "PATH=/opt/llvm/bin"+string(os.PathListSeparator)+"/old/path" {
		t.Errorf("PATH entry = %q", env[0])
	}
	if env[1] != "CC=/opt/llvm/bin/clang" || env[2] != "CXX=/opt/llvm/bin/clang++" {
		t.Errorf("CC/CXX entries = %q", env[1:])
	}
	t.Setenv("PATH", "")
	if env := cppToolchainEnv(tc); env[0] != "PATH=/opt/llvm/bin" {
		t.Errorf("PATH entry with empty inherited PATH = %q", env[0])
	}
}

func TestCppBuildAndRunSingleFile(t *testing.T) {
	if _, err := exec.LookPath("gcc"); err != nil {
		t.Skip("gcc not available")
	}
	if _, err := exec.LookPath("g++"); err != nil {
		t.Skip("g++ not available")
	}
	isolateCppTestConfig(t)
	app := &App{}
	project := t.TempDir()
	cfile := filepath.Join(project, "hello.c")
	cppfile := filepath.Join(project, "hello.cpp")
	header := filepath.Join(project, "hello.h")
	writeCppTestFile(t, cfile, "#include <stdio.h>\nint main(void){printf(\"hello-c\\n\");return 0;}\n", 0o644)
	writeCppTestFile(t, cppfile, "#include <iostream>\nint main(){std::cout << \"hello-cpp\\n\"; return 0;}\n", 0o644)
	writeCppTestFile(t, header, "#pragma once\nint x;\n", 0o644)

	res, err := app.CppBuildActiveFile(cfile)
	if err != nil {
		t.Fatalf("CppBuildActiveFile(.c): %v", err)
	}
	if !res.Success || res.Error != "" || res.Output != "" {
		t.Fatalf("C build result = %+v", res)
	}
	if !strings.HasSuffix(res.Binary, filepath.Join(".mervcode-build", "hello-c")) &&
		!strings.HasSuffix(res.Binary, filepath.Join(".mervcode-build", "hello-c"+exeName(""))) {
		t.Errorf("C binary path = %q", res.Binary)
	}
	if !strings.Contains(res.Command, "-std=c17") || !strings.Contains(res.Command, "-I"+project) {
		t.Errorf("C build command = %q", res.Command)
	}
	runRes, err := app.CppRunBinary(res.Binary)
	if err != nil {
		t.Fatalf("CppRunBinary: %v", err)
	}
	if !runRes.Success || !strings.Contains(runRes.Output, "hello-c") {
		t.Fatalf("C run result = %+v", runRes)
	}

	cppRes, err := app.CppBuildActiveFile(cppfile)
	if err != nil {
		t.Fatalf("CppBuildActiveFile(.cpp): %v", err)
	}
	if !cppRes.Success || cppRes.Output != "" {
		t.Fatalf("C++ build result = %+v", cppRes)
	}
	if !strings.Contains(cppRes.Command, "-std=c++20") {
		t.Errorf("C++ build command = %q", cppRes.Command)
	}
	if cppRes.Binary == res.Binary {
		t.Errorf("same-base .c and .cpp binaries collide: %q", cppRes.Binary)
	}
	runCpp, err := app.CppRunBinary(cppRes.Binary)
	if err != nil || !runCpp.Success || !strings.Contains(runCpp.Output, "hello-cpp") {
		t.Fatalf("C++ run result = %+v, err=%v", runCpp, err)
	}

	// Changing configured standard affects the build.
	if _, err := app.SetCppConfig(CppConfig{StandardC: "c11", StandardCXX: "c++17"}); err != nil {
		t.Fatalf("SetCppConfig: %v", err)
	}
	again, err := app.CppBuildActiveFile(cfile)
	if err != nil {
		t.Fatalf("rebuild .c: %v", err)
	}
	if !again.Success || !strings.Contains(again.Command, "-std=c11") {
		t.Fatalf("rebuild result = %+v", again)
	}

	if _, err := app.CppBuildActiveFile(header); err == nil || !strings.Contains(err.Error(), "header") {
		t.Errorf("header build error = %v, want header rejection", err)
	}
	txt := filepath.Join(project, "readme.txt")
	writeCppTestFile(t, txt, "hi\n", 0o644)
	if _, err := app.CppBuildActiveFile(txt); err == nil {
		t.Errorf("expected non-C/C++ file to be rejected")
	}
	if _, err := app.CppBuildActiveFile(filepath.Join(project, "missing.c")); err == nil {
		t.Errorf("expected missing source error")
	}

	bad := filepath.Join(project, "bad.c")
	writeCppTestFile(t, bad, "int main(void) { this is not C; }\n", 0o644)
	badRes, err := app.CppBuildActiveFile(bad)
	if err != nil {
		t.Fatalf("bad source build returned transport error: %v", err)
	}
	if badRes.Success || badRes.Error == "" || badRes.Output == "" {
		t.Fatalf("bad source result = %+v", badRes)
	}

	nonExec := filepath.Join(project, "not-executable")
	writeCppTestFile(t, nonExec, "hello\n", 0o644)
	if runtime.GOOS != "windows" {
		if _, err := app.CppRunBinary(nonExec); err == nil || !strings.Contains(err.Error(), "not an executable") {
			t.Errorf("non-executable run error = %v", err)
		}
	}
}

func TestCppCheckStatusManagedAndMissingTools(t *testing.T) {
	requireUnixFakeScripts(t)
	isolateCppTestConfig(t)
	bin, id := buildManagedFakeGcc(t)
	t.Setenv("PATH", bin)
	if err := saveCppConfig(CppConfig{SelectedToolchain: id, StandardC: "c17", StandardCXX: "c++20"}); err != nil {
		t.Fatalf("saveCppConfig: %v", err)
	}

	status, err := (&App{}).CheckLanguageTools("cpp")
	if err != nil {
		t.Fatalf("CheckLanguageTools: %v", err)
	}
	if !status.LanguageInstalled || !status.ToolsInstalled || len(status.MissingTools) != 0 {
		t.Fatalf("healthy status = %+v", status)
	}
	if len(status.OptionalMissingTools) != 0 {
		t.Errorf("unexpected optional missing tools: %v", status.OptionalMissingTools)
	}
	if status.RuntimePath != filepath.Join(bin, "g++") || !strings.Contains(status.RuntimeVersion, "GCC") {
		t.Errorf("runtime info = path %q version %q", status.RuntimePath, status.RuntimeVersion)
	}
	if status.AutoInstallable {
		t.Errorf("healthy toolchain should not report AutoInstallable")
	}

	// "c" is canonicalized to the shared cpp status.
	cStatus, err := (&App{}).CheckLanguageTools("c")
	if err != nil || !cStatus.LanguageInstalled || !cStatus.ToolsInstalled {
		t.Fatalf("CheckLanguageTools(c) = %+v, %v", cStatus, err)
	}

	if err := os.Remove(filepath.Join(bin, "clangd")); err != nil {
		t.Fatalf("remove clangd: %v", err)
	}
	status2 := cppCheckStatus()
	if status2.ToolsInstalled {
		t.Errorf("ToolsInstalled = true while clangd missing")
	}
	if len(status2.MissingTools) != 1 || status2.MissingTools[0] != "clangd" {
		t.Errorf("MissingTools = %v, want [clangd]", status2.MissingTools)
	}
	wantManaged := cppManagedPackageForTool("clangd") != nil
	if status2.AutoInstallable != wantManaged {
		t.Errorf("AutoInstallable = %v, want %v (managed clangd package availability)", status2.AutoInstallable, wantManaged)
	}
	if status2.InstallHint == "" {
		t.Errorf("expected install hint when clangd missing")
	}

	if !wantManaged {
		writeFakeCppTool(t, bin, "brew", "Homebrew 4.0")
		if status3 := cppCheckStatus(); !status3.AutoInstallable {
			t.Errorf("AutoInstallable = false despite viable brew installer: %+v", status3)
		}
	}
}

func TestCppStatusWithoutCompiler(t *testing.T) {
	requireUnixFakeScripts(t)
	isolateCppTestConfig(t)
	t.Setenv("PATH", t.TempDir())
	status := cppCheckStatus()
	if status.LanguageInstalled {
		t.Fatalf("LanguageInstalled = true with no compilers: %+v", status)
	}
	if status.ToolsInstalled {
		t.Fatalf("ToolsInstalled = true without language: %+v", status)
	}
	if len(status.MissingTools) == 0 || status.MissingTools[0] != "clangd" {
		t.Errorf("MissingTools = %v, want clangd", status.MissingTools)
	}
	if runtime.GOOS != "windows" && status.AutoInstallable {
		t.Errorf("AutoInstallable = true on non-Windows without installers")
	}
	if status.InstallHint == "" || status.InstallCommand == "" {
		t.Errorf("missing install guidance: %+v", status)
	}
}

func TestManagedCatalogPinnedChecksumsAndErrors(t *testing.T) {
	catalog := cppManagedCatalog()
	ids := map[string]bool{}
	pinned := map[string]string{
		"winlibs-gcc":                winLibsGCC1420UCRTSHA256,
		"llvm-mingw-clang":           llvmMingw20241015UCRTSHA256,
		"clangd-windows-amd64":       clangdWindowsWheelSHA256,
		"clang-format-windows-amd64": clangFormatWinWheelSHA256,
		"clang-tidy-windows-amd64":   clangTidyWinWheelSHA256,
		"cmake-windows-amd64":        cmakeWindowsWheelSHA256,
		"ninja-windows-amd64":        ninjaWindowsZipSHA256,
		"nasm-windows-amd64":         nasmWindowsZipSHA256,
		"clangd-linux-amd64":         clangdLinuxWheelSHA256,
		"clang-format-linux-amd64":   clangFormatLinuxWheelSHA256,
		"clang-tidy-linux-amd64":     clangTidyLinuxWheelSHA256,
		"cmake-linux-amd64":          cmakeLinuxWheelSHA256,
		"ninja-linux-amd64":          ninjaLinuxZipSHA256,
		"nasm-linux-amd64":           nasmLinuxSrcSHA256,
	}
	if len(catalog) != len(pinned) {
		t.Fatalf("catalog len = %d, want %d", len(catalog), len(pinned))
	}
	for _, pkg := range catalog {
		if pkg.ID == "" || ids[pkg.ID] {
			t.Errorf("empty or duplicate catalog id: %q", pkg.ID)
		}
		ids[pkg.ID] = true
		if !validSHA256Hex(pkg.SHA256) {
			t.Errorf("%s missing valid pinned SHA-256: %q", pkg.ID, pkg.SHA256)
		}
		if want, ok := pinned[pkg.ID]; !ok {
			t.Errorf("unexpected catalog id %q", pkg.ID)
		} else if pkg.SHA256 != want {
			t.Errorf("%s SHA-256 = %q, want pinned %q", pkg.ID, pkg.SHA256, want)
		}
		if !strings.HasPrefix(pkg.URL, "https://") {
			t.Errorf("%s URL not HTTPS: %q", pkg.ID, pkg.URL)
		}
		if pkg.Platform != "windows" && pkg.Platform != "linux" {
			t.Errorf("%s unexpected platform: %q", pkg.ID, pkg.Platform)
		}
		if pkg.Arch != "amd64" {
			t.Errorf("%s unexpected arch: %q", pkg.ID, pkg.Arch)
		}
		if pkg.ArchiveType != "zip" && pkg.ArchiveType != "tar.gz" {
			t.Errorf("%s unexpected archive type: %q", pkg.ID, pkg.ArchiveType)
		}
		if pkg.Category == "tool" || pkg.Tool != "" {
			if pkg.Kind != "tool" || pkg.Tool == "" {
				t.Errorf("%s tool package missing kind/tool: %+v", pkg.ID, pkg)
			}
			if pkg.Tool != "clangd" && pkg.Tool != "clang-format" && pkg.Tool != "clang-tidy" &&
				pkg.Tool != "cmake" && pkg.Tool != "ninja" && pkg.Tool != "nasm" {
				t.Errorf("%s unexpected tool %q", pkg.ID, pkg.Tool)
			}
		} else if pkg.Category != "toolchain" || (pkg.Kind != "gcc" && pkg.Kind != "clang") {
			t.Errorf("%s toolchain package metadata unexpected: %+v", pkg.ID, pkg)
		}
	}
	for id := range pinned {
		if !ids[id] {
			t.Errorf("catalog missing %q", id)
		}
	}

	// Host-filtered catalog must only expose the running OS/arch.
	hostCatalog := cppManagedCatalogForHost()
	for _, pkg := range hostCatalog {
		if pkg.Platform != runtime.GOOS || pkg.Arch != runtime.GOARCH {
			t.Errorf("host catalog leaked %s (%s/%s) on %s/%s", pkg.ID, pkg.Platform, pkg.Arch, runtime.GOOS, runtime.GOARCH)
		}
	}
	if runtime.GOARCH == "amd64" && (runtime.GOOS == "windows" || runtime.GOOS == "linux") {
		if len(hostCatalog) == 0 {
			t.Errorf("host catalog is empty for supported %s/%s", runtime.GOOS, runtime.GOARCH)
		}
		for _, tool := range []string{"clangd", "clang-format", "clang-tidy", "cmake", "ninja", "nasm"} {
			pkg := cppManagedPackageForTool(tool)
			if pkg == nil {
				t.Errorf("cppManagedPackageForTool(%q) = nil on %s/%s", tool, runtime.GOOS, runtime.GOARCH)
				continue
			}
			if pkg.Tool != tool || pkg.Platform != runtime.GOOS || pkg.Arch != runtime.GOARCH {
				t.Errorf("tool package for %s = %+v", tool, pkg)
			}
		}
	} else if cppManagedPackageForTool("clangd") != nil {
		t.Errorf("unexpected managed clangd package on unsupported host %s/%s", runtime.GOOS, runtime.GOARCH)
	}

	if validSHA256Hex("") || validSHA256Hex("abc") || validSHA256Hex(strings.Repeat("z", 64)) {
		t.Errorf("validSHA256Hex accepted invalid checksums")
	}
	app := &App{}
	if err := app.InstallManagedCppToolchain("does-not-exist"); err == nil {
		t.Errorf("expected unknown package error")
	}
	foreignID := "clangd-windows-amd64"
	foreignLabel := "windows"
	if runtime.GOOS == "windows" {
		foreignID = "clangd-linux-amd64"
		foreignLabel = "linux"
	}
	if err := app.InstallManagedCppToolchain(foreignID); err == nil || !strings.Contains(err.Error(), "is for "+foreignLabel) {
		t.Errorf("platform rejection error = %v", err)
	}
	dest := filepath.Join(t.TempDir(), "download.zip")
	if _, err := downloadFileWithProgress("http://example.com/tool.zip", dest, nil); err == nil || !strings.Contains(err.Error(), "non-HTTPS") {
		t.Errorf("non-HTTPS download error = %v", err)
	}
	if _, err := os.Stat(dest); !os.IsNotExist(err) {
		t.Errorf("partial file should not exist after rejected download: %v", err)
	}
}

type zipTestEntry struct {
	name    string
	content string
	mode    os.FileMode
}

func writeTestZip(t *testing.T, path string, entries []zipTestEntry) {
	t.Helper()
	f, err := os.Create(path)
	if err != nil {
		t.Fatalf("create zip: %v", err)
	}
	zw := zip.NewWriter(f)
	for _, e := range entries {
		h := &zip.FileHeader{Name: e.name, Method: zip.Deflate}
		h.SetMode(e.mode)
		w, err := zw.CreateHeader(h)
		if err != nil {
			t.Fatalf("create zip entry %s: %v", e.name, err)
		}
		if !e.mode.IsDir() {
			if _, err := io.WriteString(w, e.content); err != nil {
				t.Fatalf("write zip entry %s: %v", e.name, err)
			}
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("close zip: %v", err)
	}
	if err := f.Close(); err != nil {
		t.Fatalf("close zip file: %v", err)
	}
}

func TestExtractZipSafe(t *testing.T) {
	t.Run("valid archive preserves executable bit and sanitizes mode", func(t *testing.T) {
		archive := filepath.Join(t.TempDir(), "ok.zip")
		writeTestZip(t, archive, []zipTestEntry{
			{name: "toolchain/", mode: os.ModeDir | 0o755},
			{name: "toolchain/bin/", mode: os.ModeDir | 0o755},
			{name: "toolchain/bin/fake", content: "#!/bin/sh\necho hi\n", mode: 0o777},
			{name: "toolchain/include/header.h", content: "int x;\n", mode: 0o666},
		})
		dest := t.TempDir()
		if err := extractZipSafe(archive, dest); err != nil {
			t.Fatalf("extractZipSafe: %v", err)
		}
		fake := filepath.Join(dest, "toolchain", "bin", "fake")
		info, err := os.Stat(fake)
		if err != nil {
			t.Fatalf("stat fake: %v", err)
		}
		if runtime.GOOS != "windows" {
			if info.Mode().Perm() != 0o755 {
				t.Errorf("executable mode = %o, want 755", info.Mode().Perm())
			}
		}
		hdr, err := os.Stat(filepath.Join(dest, "toolchain", "include", "header.h"))
		if err != nil {
			t.Fatalf("stat header: %v", err)
		}
		if runtime.GOOS != "windows" && hdr.Mode().Perm() != 0o644 {
			t.Errorf("header mode = %o, want 644", hdr.Mode().Perm())
		}
		data, _ := os.ReadFile(fake)
		if string(data) != "#!/bin/sh\necho hi\n" {
			t.Errorf("fake content = %q", data)
		}
	})

	rejectCases := []struct {
		name  string
		entry zipTestEntry
	}{
		{"parent traversal", zipTestEntry{name: "../evil.txt", content: "bad", mode: 0o644}},
		{"nested traversal", zipTestEntry{name: "a/../../evil.txt", content: "bad", mode: 0o644}},
		{"absolute path", zipTestEntry{name: "/tmp/mervcode-evil.txt", content: "bad", mode: 0o644}},
		{"drive path", zipTestEntry{name: "C:/evil.txt", content: "bad", mode: 0o644}},
		{"backslash traversal", zipTestEntry{name: "..\\evil.txt", content: "bad", mode: 0o644}},
		{"symlink entry", zipTestEntry{name: "link", content: "/etc/passwd", mode: os.ModeSymlink | 0o777}},
		{"colon segment", zipTestEntry{name: "dir/stream:evil", content: "bad", mode: 0o644}},
	}
	for _, tc := range rejectCases {
		t.Run(tc.name, func(t *testing.T) {
			base := t.TempDir()
			archive := filepath.Join(base, "bad.zip")
			dest := filepath.Join(base, "dest")
			if err := os.MkdirAll(dest, 0o755); err != nil {
				t.Fatalf("mkdir dest: %v", err)
			}
			writeTestZip(t, archive, []zipTestEntry{tc.entry})
			if err := extractZipSafe(archive, dest); err == nil {
				t.Fatalf("expected extraction to reject %s", tc.entry.name)
			}
			if _, err := os.Stat(filepath.Join(base, "evil.txt")); !os.IsNotExist(err) {
				t.Errorf("traversal wrote outside destination")
			}
		})
	}
}

type tarTestEntry struct {
	name     string
	content  string
	mode     int64
	typeflag byte
	linkname string
}

func writeTestTarGz(t *testing.T, path string, entries []tarTestEntry) {
	t.Helper()
	f, err := os.Create(path)
	if err != nil {
		t.Fatalf("create tar.gz: %v", err)
	}
	gz := gzip.NewWriter(f)
	tw := tar.NewWriter(gz)
	for _, e := range entries {
		tf := e.typeflag
		if tf == 0 {
			tf = tar.TypeReg
		}
		hdr := &tar.Header{Name: e.name, Mode: e.mode, Typeflag: tf, Linkname: e.linkname}
		if tf == tar.TypeReg || tf == tar.TypeRegA {
			hdr.Size = int64(len(e.content))
		}
		if err := tw.WriteHeader(hdr); err != nil {
			t.Fatalf("write tar header %s: %v", e.name, err)
		}
		if hdr.Size > 0 {
			if _, err := io.WriteString(tw, e.content); err != nil {
				t.Fatalf("write tar content %s: %v", e.name, err)
			}
		}
	}
	if err := tw.Close(); err != nil {
		t.Fatalf("close tar: %v", err)
	}
	if err := gz.Close(); err != nil {
		t.Fatalf("close gzip: %v", err)
	}
	if err := f.Close(); err != nil {
		t.Fatalf("close tar.gz file: %v", err)
	}
}

func TestExtractTarGzSafe(t *testing.T) {
	t.Run("valid archive preserves executables and text files", func(t *testing.T) {
		archive := filepath.Join(t.TempDir(), "ok.tar.gz")
		writeTestTarGz(t, archive, []tarTestEntry{
			{name: "nasm-2.16.03/", mode: 0o755, typeflag: tar.TypeDir},
			{name: "nasm-2.16.03/configure", content: "#!/bin/sh\necho ok\n", mode: 0o755},
			{name: "nasm-2.16.03/README", content: "readme\n", mode: 0o644},
		})
		dest := t.TempDir()
		if err := extractTarGzSafe(archive, dest); err != nil {
			t.Fatalf("extractTarGzSafe: %v", err)
		}
		configure := filepath.Join(dest, "nasm-2.16.03", "configure")
		info, err := os.Stat(configure)
		if err != nil {
			t.Fatalf("stat configure: %v", err)
		}
		if runtime.GOOS != "windows" && info.Mode().Perm() != 0o755 {
			t.Errorf("configure mode = %o, want 755", info.Mode().Perm())
		}
		data, err := os.ReadFile(filepath.Join(dest, "nasm-2.16.03", "README"))
		if err != nil || string(data) != "readme\n" {
			t.Errorf("README = %q, %v", data, err)
		}
	})

	rejectCases := []struct {
		name  string
		entry tarTestEntry
	}{
		{"parent traversal", tarTestEntry{name: "../evil.txt", content: "bad", mode: 0o644}},
		{"nested traversal", tarTestEntry{name: "pkg/../../evil.txt", content: "bad", mode: 0o644}},
		{"absolute path", tarTestEntry{name: "/tmp/mervcode-evil.txt", content: "bad", mode: 0o644}},
		{"drive path", tarTestEntry{name: "C:/evil.txt", content: "bad", mode: 0o644}},
		{"symlink entry", tarTestEntry{name: "pkg/link", mode: 0o777, typeflag: tar.TypeSymlink, linkname: "/etc/passwd"}},
		{"hardlink entry", tarTestEntry{name: "pkg/link", mode: 0o644, typeflag: tar.TypeLink, linkname: "pkg/target"}},
		{"fifo entry", tarTestEntry{name: "pkg/fifo", mode: 0o644, typeflag: tar.TypeFifo}},
	}
	for _, tc := range rejectCases {
		t.Run(tc.name, func(t *testing.T) {
			base := t.TempDir()
			archive := filepath.Join(base, "bad.tar.gz")
			dest := filepath.Join(base, "dest")
			if err := os.MkdirAll(dest, 0o755); err != nil {
				t.Fatalf("mkdir dest: %v", err)
			}
			writeTestTarGz(t, archive, []tarTestEntry{tc.entry})
			if err := extractTarGzSafe(archive, dest); err == nil {
				t.Fatalf("expected extraction to reject %s", tc.entry.name)
			}
			if _, err := os.Stat(filepath.Join(base, "evil.txt")); !os.IsNotExist(err) {
				t.Errorf("traversal wrote outside destination")
			}
		})
	}
	if err := extractArchiveSafe("x.7z", t.TempDir(), "7z"); err == nil || !strings.Contains(err.Error(), "unsupported") {
		t.Errorf("unsupported archive type error = %v", err)
	}
}

func TestPrepareToolPackageBinDir(t *testing.T) {
	t.Run("root-level binary is moved into bin", func(t *testing.T) {
		staging := t.TempDir()
		name := exeName("ninja")
		writeCppTestFile(t, filepath.Join(staging, name), "binary\n", 0o644)
		binDir, err := prepareToolPackageBinDir(staging, "ninja")
		if err != nil {
			t.Fatalf("prepareToolPackageBinDir: %v", err)
		}
		if binDir != filepath.Join(staging, "bin") {
			t.Fatalf("binDir = %q, want staging/bin", binDir)
		}
		if err := validateCppToolLayout("ninja", binDir); err != nil {
			t.Errorf("validateCppToolLayout: %v", err)
		}
		if _, err := os.Stat(filepath.Join(staging, name)); !os.IsNotExist(err) {
			t.Errorf("root binary should have been moved into bin")
		}
		if runtime.GOOS != "windows" {
			info, err := os.Stat(filepath.Join(binDir, name))
			if err != nil || info.Mode().Perm() != 0o755 {
				t.Errorf("moved binary mode = %v, %v; want 755", info, err)
			}
		}
	})

	t.Run("wheel-style data/bin is kept and made executable", func(t *testing.T) {
		staging := t.TempDir()
		name := exeName("clangd")
		wheelBin := filepath.Join(staging, "clangd", "data", "bin")
		writeCppTestFile(t, filepath.Join(wheelBin, name), "binary\n", 0o644)
		binDir, err := prepareToolPackageBinDir(staging, "clangd")
		if err != nil {
			t.Fatalf("prepareToolPackageBinDir: %v", err)
		}
		if binDir != wheelBin {
			t.Fatalf("binDir = %q, want %q", binDir, wheelBin)
		}
		if err := validateCppToolLayout("clangd", binDir); err != nil {
			t.Errorf("validateCppToolLayout: %v", err)
		}
		if runtime.GOOS != "windows" {
			info, err := os.Stat(filepath.Join(wheelBin, name))
			if err != nil || info.Mode().Perm() != 0o755 {
				t.Errorf("wheel binary mode = %v, %v; want 755", info, err)
			}
		}
	})

	t.Run("nested version directory is normalized", func(t *testing.T) {
		staging := t.TempDir()
		name := exeName("nasm")
		writeCppTestFile(t, filepath.Join(staging, "nasm-2.16.03", name), "binary\n", 0o644)
		writeCppTestFile(t, filepath.Join(staging, "nasm-2.16.03", "LICENSE"), "license\n", 0o644)
		binDir, err := prepareToolPackageBinDir(staging, "nasm")
		if err != nil {
			t.Fatalf("prepareToolPackageBinDir: %v", err)
		}
		if binDir != filepath.Join(staging, "bin") {
			t.Fatalf("binDir = %q, want staging/bin", binDir)
		}
		if err := validateCppToolLayout("nasm", binDir); err != nil {
			t.Errorf("validateCppToolLayout: %v", err)
		}
	})

	t.Run("missing binary fails validation", func(t *testing.T) {
		staging := t.TempDir()
		if _, err := prepareToolPackageBinDir(staging, "nasm"); err == nil || !strings.Contains(err.Error(), "does not contain") {
			t.Errorf("missing binary error = %v", err)
		}
	})
}

func TestManagedToolPackagesLayoutAndResolution(t *testing.T) {
	requireUnixFakeScripts(t)
	isolateCppTestConfig(t)
	root, err := cppToolchainsRoot()
	if err != nil {
		t.Fatalf("cppToolchainsRoot: %v", err)
	}

	toolPkg := &CppToolchainPackage{ID: "clangd-test", Kind: "tool", Category: "tool", Tool: "clangd", Version: "22.1.1"}
	if got, want := cppPackageDestination(root, toolPkg), filepath.Join(root, "tools", "clangd-test-22.1.1"); got != want {
		t.Errorf("tool destination = %q, want %q", got, want)
	}
	gccPkg := &CppToolchainPackage{ID: "winlibs-gcc", Kind: "gcc", Category: "toolchain", Version: "14.2.0"}
	if got, want := cppPackageDestination(root, gccPkg), filepath.Join(root, "gcc", "winlibs-gcc-14.2.0"); got != want {
		t.Errorf("gcc destination = %q, want %q", got, want)
	}

	// Only the compiler is on PATH; all tools come from managed packages.
	compilerBin := filepath.Join(t.TempDir(), "sysbin")
	writeFakeCppCompiler(t, compilerBin, "g++", "g++ (GCC) 14.2.0")
	writeFakeCppCompiler(t, compilerBin, "gcc", "gcc (GCC) 14.2.0")
	t.Setenv("PATH", compilerBin)

	clangdDest := cppPackageDestination(root, toolPkg)
	clangdBin := filepath.Join(clangdDest, "clangd", "data", "bin")
	writeFakeCppTool(t, clangdBin, exeName("clangd"), "clangd version 22.1.1")
	// Staging, backup, and hidden download dirs must never be resolved.
	writeFakeCppTool(t, filepath.Join(root, "tools", "clangd-test-22.1.1.staging", "bin"), exeName("clangd"), "stale staging")
	writeFakeCppTool(t, filepath.Join(root, "tools", "clangd-test-22.1.1.backup", "bin"), exeName("clangd"), "stale backup")
	writeFakeCppTool(t, filepath.Join(root, ".download-test", "bin"), exeName("clangd"), "stale download")

	toolVersions := map[string]string{
		"clang-format": "clang-format version 23.1.8",
		"clang-tidy":   "clang-tidy version 23.1.7",
		"cmake":        "cmake version 4.5.1",
		"ninja":        "1.13.2",
		"nasm":         "NASM version 2.16.03 compiled on test",
	}
	for name, version := range toolVersions {
		dest := filepath.Join(root, "tools", name+"-test-1.0")
		writeFakeCppTool(t, filepath.Join(dest, "bin"), exeName(name), version)
	}

	for _, dir := range managedCppBinDirsFromRoot(root) {
		if strings.Contains(dir, ".staging") || strings.Contains(dir, ".backup") ||
			strings.Contains(dir, ".download-") {
			t.Errorf("managedCppBinDirsFromRoot exposed in-progress directory: %s", dir)
		}
	}
	gotClangd, err := resolveCppTool("clangd")
	if err != nil || gotClangd != filepath.Join(clangdBin, exeName("clangd")) {
		t.Fatalf("resolveCppTool(clangd) = %q, %v; want managed wheel path", gotClangd, err)
	}

	manifest := &CppToolchainManifest{
		Package:     *toolPkg,
		InstallPath: clangdDest,
		BinDir:      clangdBin,
		Health:      "ok",
	}
	if err := validateManagedCppManifest(manifest); err != nil {
		t.Fatalf("valid tool manifest rejected: %v", err)
	}
	if err := os.Remove(filepath.Join(clangdBin, exeName("clangd"))); err != nil {
		t.Fatalf("remove clangd: %v", err)
	}
	if err := validateManagedCppManifest(manifest); err == nil || !strings.Contains(err.Error(), "clangd") {
		t.Errorf("tool manifest without binary error = %v", err)
	}
	writeFakeCppTool(t, clangdBin, exeName("clangd"), "clangd version 22.1.1")

	env := (&App{}).CppEnvironment()
	if env.ClangdPath != filepath.Join(clangdBin, exeName("clangd")) {
		t.Errorf("CppEnvironment clangdPath = %q", env.ClangdPath)
	}
	if !strings.Contains(env.Clangd, "22.1.1") {
		t.Errorf("CppEnvironment clangd = %q", env.Clangd)
	}
	if !strings.Contains(env.CMake, "4.5.1") || !strings.Contains(env.Ninja, "1.13.2") ||
		!strings.Contains(env.Nasm, "2.16.03") {
		t.Errorf("CppEnvironment tool versions = cmake %q ninja %q nasm %q", env.CMake, env.Ninja, env.Nasm)
	}

	status := cppCheckStatus()
	if !status.LanguageInstalled || !status.ToolsInstalled {
		t.Errorf("status = %+v, want installed language and tools", status)
	}
	if len(status.MissingTools) != 0 || len(status.OptionalMissingTools) != 0 {
		t.Errorf("unexpected missing tools: required=%v optional=%v", status.MissingTools, status.OptionalMissingTools)
	}
	if status.AutoInstallable {
		t.Errorf("healthy tool status should not be AutoInstallable")
	}
}

func TestBuildAutotoolsPackage(t *testing.T) {
	requireUnixFakeScripts(t)
	if _, err := findToolBinary("sh"); err != nil {
		t.Skip("sh not available")
	}
	if _, err := findToolBinary("make"); err != nil {
		t.Skip("make not available")
	}
	src := t.TempDir()
	configure := `#!/bin/sh
for arg in "$@"; do
  case "$arg" in
    --prefix=*) prefix="${arg#--prefix=}" ;;
  esac
done
cat > Makefile <<EOF
PREFIX=$prefix
all: ; @true
install:
	@mkdir -p \$(PREFIX)/bin
	@cp fake-tool \$(PREFIX)/bin/nasm
	@chmod +x \$(PREFIX)/bin/nasm
EOF
`
	writeCppTestFile(t, filepath.Join(src, "configure"), configure, 0o755)
	writeCppTestFile(t, filepath.Join(src, "fake-tool"), "#!/bin/sh\necho fake nasm\n", 0o755)
	prefix := filepath.Join(t.TempDir(), "install")
	if err := os.MkdirAll(prefix, 0o755); err != nil {
		t.Fatalf("mkdir prefix: %v", err)
	}
	if err := buildAutotoolsPackage(src, prefix); err != nil {
		t.Fatalf("buildAutotoolsPackage: %v", err)
	}
	built := filepath.Join(prefix, "bin", exeName("nasm"))
	if !isExecutableFile(built) {
		t.Fatalf("built tool missing or not executable: %s", built)
	}
	data, err := os.ReadFile(built)
	if err != nil || !strings.Contains(string(data), "fake nasm") {
		t.Errorf("built tool content = %q, %v", data, err)
	}

	empty := t.TempDir()
	if err := buildAutotoolsPackage(empty, prefix); err == nil || !strings.Contains(err.Error(), "configure") {
		t.Errorf("missing configure error = %v", err)
	}
}

func TestFindBinDirAndManifestValidation(t *testing.T) {
	requireUnixFakeScripts(t)
	isolateCppTestConfig(t)

	// findBinDir prefers the bin directory that actually contains a compiler.
	extract := t.TempDir()
	if err := os.MkdirAll(filepath.Join(extract, "a", "bin"), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	realBin := filepath.Join(extract, "z", "bin")
	writeFakeCppCompiler(t, realBin, "g++", "g++ (GCC) 14.2.0")
	writeFakeCppCompiler(t, realBin, "gcc", "gcc (GCC) 14.2.0")
	found, err := findBinDir(extract)
	if err != nil {
		t.Fatalf("findBinDir: %v", err)
	}
	if found != realBin {
		t.Fatalf("findBinDir = %q, want %q", found, realBin)
	}

	root, err := cppToolchainsRoot()
	if err != nil {
		t.Fatalf("cppToolchainsRoot: %v", err)
	}
	installDir := filepath.Join(root, "gcc", "pkg-1")
	writeFakeCppCompiler(t, filepath.Join(installDir, "bin"), "g++", "g++ (GCC) 14.2.0")
	writeFakeCppCompiler(t, filepath.Join(installDir, "bin"), "gcc", "gcc (GCC) 14.2.0")
	if err := os.MkdirAll(filepath.Join(installDir, "include"), 0o755); err != nil {
		t.Fatalf("mkdir include: %v", err)
	}
	if err := os.MkdirAll(filepath.Join(installDir, "lib"), 0o755); err != nil {
		t.Fatalf("mkdir lib: %v", err)
	}
	manifest := &CppToolchainManifest{
		Package:     CppToolchainPackage{ID: "winlibs-gcc", Kind: "gcc"},
		InstallPath: installDir,
		BinDir:      filepath.Join(installDir, "bin"),
		Health:      "ok",
	}
	if err := validateManagedCppManifest(manifest); err != nil {
		t.Fatalf("valid gcc manifest rejected: %v", err)
	}

	// Missing compiler counterpart fails health validation.
	if err := os.Remove(filepath.Join(installDir, "bin", "g++")); err != nil {
		t.Fatalf("remove g++: %v", err)
	}
	if err := validateManagedCppManifest(manifest); err == nil || !strings.Contains(err.Error(), "g++") {
		t.Errorf("missing g++ error = %v", err)
	}

	// Clang layout requires clangd as well.
	clangDir := filepath.Join(root, "clang", "pkg-1")
	clangBin := filepath.Join(clangDir, "bin")
	writeFakeCppCompiler(t, clangBin, "clang++", "clang version 19.1.0")
	writeFakeCppCompiler(t, clangBin, "clang", "clang version 19.1.0")
	if err := os.MkdirAll(filepath.Join(clangDir, "include"), 0o755); err != nil {
		t.Fatalf("mkdir clang include: %v", err)
	}
	if err := os.MkdirAll(filepath.Join(clangDir, "lib"), 0o755); err != nil {
		t.Fatalf("mkdir clang lib: %v", err)
	}
	clangManifest := &CppToolchainManifest{
		Package:     CppToolchainPackage{ID: "llvm-mingw-clang", Kind: "clang"},
		InstallPath: clangDir,
		BinDir:      clangBin,
		Health:      "ok",
	}
	if err := validateManagedCppManifest(clangManifest); err == nil || !strings.Contains(err.Error(), "clangd") {
		t.Errorf("clang manifest without clangd should fail listing clangd: %v", err)
	}
	writeFakeCppTool(t, clangBin, "clangd", "clangd version 19.1.0")
	if err := validateManagedCppManifest(clangManifest); err != nil {
		t.Fatalf("valid clang manifest rejected: %v", err)
	}

	// Path containment checks reject escapes and the root itself.
	outside := t.TempDir()
	if _, ok := pathInsideRoot(root, outside); ok {
		t.Errorf("pathInsideRoot accepted outside dir")
	}
	if _, ok := pathInsideRoot(root, root); ok {
		t.Errorf("pathInsideRoot accepted root itself")
	}
	if _, ok := pathInsideRoot(outside, filepath.Join(outside, "child")); !ok {
		t.Errorf("pathInsideRoot rejected child inside root")
	}
	badManifest := &CppToolchainManifest{
		Package:     CppToolchainPackage{ID: "evil", Kind: "gcc"},
		InstallPath: outside,
		BinDir:      filepath.Join(outside, "bin"),
	}
	if err := validateManagedCppManifest(badManifest); err == nil {
		t.Errorf("manifest outside toolchain root should fail")
	}
	badBinManifest := *manifest
	badBinManifest.BinDir = outside
	if err := validateManagedCppManifest(&badBinManifest); err == nil {
		t.Errorf("manifest with bin outside install path should fail")
	}

	// Uninstall refuses a registry path outside the toolchain root.
	victim := filepath.Join(outside, "keep")
	if err := os.MkdirAll(victim, 0o755); err != nil {
		t.Fatalf("mkdir victim: %v", err)
	}
	if err := saveCppRegistry(CppToolchainRegistry{Toolchains: []CppToolchainManifest{{
		Package:     CppToolchainPackage{ID: "evil"},
		InstallPath: victim,
		BinDir:      filepath.Join(victim, "bin"),
		Health:      "ok",
	}}}); err != nil {
		t.Fatalf("saveCppRegistry: %v", err)
	}
	if err := (&App{}).UninstallManagedCppToolchain("evil"); err == nil || !strings.Contains(err.Error(), "unsafe") {
		t.Errorf("unsafe uninstall error = %v", err)
	}
	if _, err := os.Stat(victim); err != nil {
		t.Errorf("unsafe uninstall removed outside directory: %v", err)
	}
}

func TestIsExecutableFilePermissions(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Unix permission check")
	}
	dir := t.TempDir()
	if isExecutableFile(dir) {
		t.Errorf("directory reported executable")
	}
	f := filepath.Join(dir, "plain")
	writeCppTestFile(t, f, "x", 0o644)
	if isExecutableFile(f) {
		t.Errorf("0644 file reported executable")
	}
	if err := os.Chmod(f, 0o755); err != nil {
		t.Fatalf("chmod: %v", err)
	}
	if !isExecutableFile(f) {
		t.Errorf("0755 file not reported executable")
	}
}

func TestResolveProjectRootAndProfileForCpp(t *testing.T) {
	isolateCppTestConfig(t)
	app := &App{}
	project := t.TempDir()
	writeCppTestFile(t, filepath.Join(project, "CMakeLists.txt"), "project(demo)\n", 0o644)
	src := filepath.Join(project, "src", "main.cpp")
	writeCppTestFile(t, src, "int main(){return 0;}\n", 0o644)

	root, err := app.ResolveProjectRoot("cpp", src, "")
	if err != nil {
		t.Fatalf("ResolveProjectRoot(cpp): %v", err)
	}
	if root != project {
		t.Errorf("ResolveProjectRoot = %q, want %q", root, project)
	}
	rootC, err := app.ResolveProjectRoot("c", src, "")
	if err != nil {
		t.Fatalf("ResolveProjectRoot(c): %v", err)
	}
	if rootC != project {
		t.Errorf("ResolveProjectRoot(c) = %q, want %q", rootC, project)
	}

	project2 := t.TempDir()
	writeCppTestFile(t, filepath.Join(project2, ".clangd"), "CompileFlags: {}\n", 0o644)
	src2 := filepath.Join(project2, "nested", "dir", "main.cpp")
	writeCppTestFile(t, src2, "int main(){return 0;}\n", 0o644)
	if got, err := app.ResolveProjectRoot("cpp", src2, ""); err != nil || got != project2 {
		t.Errorf("ResolveProjectRoot(.clangd) = %q, %v", got, err)
	}

	profile, err := app.GetLanguageProfile("cpp", project)
	if err != nil {
		t.Fatalf("GetLanguageProfile: %v", err)
	}
	if profile.ID != "cpp" {
		t.Errorf("profile ID = %q", profile.ID)
	}
	for _, marker := range []string{"CMakeLists.txt", "compile_commands.json", "Makefile", ".clangd", "compile_flags.txt"} {
		if !containsEntry(profile.Markers, marker) {
			t.Errorf("profile markers missing %q: %v", marker, profile.Markers)
		}
	}
	if GetToolchain("c") != GetToolchain("cpp") || canonicalToolchainLang("c") != "cpp" {
		t.Errorf("C/C++ toolchain canonicalization broken")
	}
}

// TestCppFormatAndLintWithRealCli uses whichever clang-format/clang-tidy are
// available on PATH (the default test environment may not have them).
func TestCppFormatAndLintWithRealCli(t *testing.T) {
	isolateCppTestConfig(t)
	if _, err := resolveCppTool("clang-format"); err != nil {
		t.Skip("clang-format not available")
	}
	if _, err := resolveCppTool("clang-tidy"); err != nil {
		t.Skip("clang-tidy not available")
	}
	app := &App{}
	project := t.TempDir()
	writeCppTestFile(t, filepath.Join(project, "CMakeLists.txt"), "project(demo)\n", 0o644)

	src := filepath.Join(project, "fmt.cpp")
	unformatted := "int main(){int x=1;return x;}\n"
	writeCppTestFile(t, src, unformatted, 0o644)
	formatted, err := app.FormatDocument("cpp", src, unformatted)
	if err != nil {
		t.Fatalf("FormatDocument: %v", err)
	}
	if formatted == unformatted || !strings.Contains(formatted, "int x = 1;") {
		t.Errorf("FormatDocument output = %q", formatted)
	}

	lintFile := filepath.Join(project, "lint.cpp")
	lintContent := "#include <cstdio>\nint main() {\n  int x;\n  std::printf(\"%d\\n\", x);\n  return 0;\n}\n"
	writeCppTestFile(t, lintFile, lintContent, 0o644)
	diags, err := app.LintDocument("cpp", lintFile, lintContent)
	if err != nil {
		t.Fatalf("LintDocument: %v", err)
	}
	found := false
	for _, d := range diags {
		if d.Line == 4 && (d.Severity == "warning" || d.Severity == "error") {
			found = true
			if d.Message == "" || d.RuleID == "" {
				t.Errorf("diagnostic missing message/rule: %+v", d)
			}
			if d.RuleID == "clang-diagnostic-error" {
				t.Errorf("unexpected parse error diagnostic: %+v", d)
			}
		}
	}
	if !found {
		t.Fatalf("expected warning on line 4 from clang-tidy, got %+v", diags)
	}

	// C++ header opened with the default "c" Monaco language still loads with
	// clang-tidy's header flag fallback when no compile database is present.
	header := filepath.Join(project, "sample.h")
	headerContent := "#pragma once\n#include <cstdio>\ninline int leak() {\n  int x;\n  std::printf(\"%d\\n\", x);\n  return x;\n}\n"
	writeCppTestFile(t, header, headerContent, 0o644)
	headerDiags, err := app.LintDocument("c", header, headerContent)
	if err != nil {
		t.Fatalf("LintDocument(.h): %v", err)
	}
	headerFound := false
	for _, d := range headerDiags {
		if d.Line == 5 && d.Severity == "warning" && d.RuleID == "clang-analyzer-core.CallAndMessage" {
			headerFound = true
		}
	}
	if !headerFound {
		t.Fatalf("expected clang-analyzer warning on header line 5, got %+v", headerDiags)
	}
}

// TestCppLSPHandshakeWithRealClangd is gated because clangd may not be on
// PATH in a default test environment:
//
//	MERVCODE_CPP_LSP_INTEGRATION=1 go test -run TestCppLSPHandshakeWithRealClangd -v
func TestCppLSPHandshakeWithRealClangd(t *testing.T) {
	if os.Getenv("MERVCODE_CPP_LSP_INTEGRATION") != "1" {
		t.Skip("set MERVCODE_CPP_LSP_INTEGRATION=1 to run real clangd handshake")
	}
	isolateCppTestConfig(t)
	project := t.TempDir()
	writeCppTestFile(t, filepath.Join(project, "CMakeLists.txt"), "project(demo)\n", 0o644)
	writeCppTestFile(t, filepath.Join(project, "build", "compile_commands.json"), "[]", 0o644)
	writeCppTestFile(t, filepath.Join(project, "main.cpp"), "int main(){return 0;}\n", 0o644)

	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	command, args, env, err := ResolveCppLSP(ctx, project)
	if err != nil {
		t.Fatalf("ResolveCppLSP: %v", err)
	}
	if !strings.Contains(strings.Join(args, " "), "--compile-commands-dir="+filepath.Join(project, "build")) {
		t.Errorf("LSP args missing compile-commands-dir: %v", args)
	}
	handshake(t, "clangd", ctx, command, args, env, project)
}
