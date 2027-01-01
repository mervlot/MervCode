package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"hash/fnv"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"

	wailsRuntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

// CppToolchainStatus describes one detected/managed C/C++ compiler profile.
type CppToolchainStatus struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	Kind        string   `json:"kind"` // gcc | clang
	CompilerC   string   `json:"compilerC"`
	CompilerCXX string   `json:"compilerCxx"`
	Version     string   `json:"version"`
	Target      string   `json:"target"`
	InstallDir  string   `json:"installDir,omitempty"`
	BinDir      string   `json:"binDir,omitempty"`
	IncludeDirs []string `json:"includeDirs,omitempty"`
	LibDirs     []string `json:"libDirs,omitempty"`
	Debugger    string   `json:"debugger,omitempty"`
	Clangd      string   `json:"clangd,omitempty"`
	ClangFormat string   `json:"clangFormat,omitempty"`
	ClangTidy   string   `json:"clangTidy,omitempty"`
	CMake       string   `json:"cmake,omitempty"`
	Ninja       string   `json:"ninja,omitempty"`
	Make        string   `json:"make,omitempty"`
	Nasm        string   `json:"nasm,omitempty"`
	StandardC   string   `json:"standardC"`
	StandardCXX string   `json:"standardCxx"`
	Available   bool     `json:"available"`
	Managed     bool     `json:"managed"`
	Source      string   `json:"source,omitempty"`
	Error       string   `json:"error,omitempty"`
}

type CppEnvironment struct {
	SelectedID string               `json:"selectedId"`
	Toolchains []CppToolchainStatus `json:"toolchains"`
	Clangd     string               `json:"clangd"`
	ClangdPath string               `json:"clangdPath"`
	CMake      string               `json:"cmakeVersion"`
	Ninja      string               `json:"ninjaVersion"`
	Nasm       string               `json:"nasmVersion"`
}

type CppConfig struct {
	SelectedToolchain  string `json:"selectedToolchain"`
	CompileCommandsDir string `json:"compileCommandsDir,omitempty"`
	StandardC          string `json:"standardC,omitempty"`
	StandardCXX        string `json:"standardCxx,omitempty"`
}

var cppSystemCompilerCandidates = []string{"clang++", "g++", "clang", "gcc", "c++", "cc"}

func cppConfigPath() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "MervCode", "cpp.json"), nil
}

func loadCppConfig() CppConfig {
	cfg := CppConfig{StandardC: "c17", StandardCXX: "c++20"}
	p, err := cppConfigPath()
	if err != nil {
		return cfg
	}
	b, err := os.ReadFile(p)
	if err != nil {
		return cfg
	}
	_ = json.Unmarshal(b, &cfg)
	if cfg.StandardC == "" {
		cfg.StandardC = "c17"
	}
	if cfg.StandardCXX == "" {
		cfg.StandardCXX = "c++20"
	}
	return cfg
}

func saveCppConfig(cfg CppConfig) error {
	p, err := cppConfigPath()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		return err
	}
	b, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	tmp := p + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	if err := os.Rename(tmp, p); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

func cppClangdAvailable() bool      { _, err := resolveCppClangd(); return err == nil }
func cppClangFormatAvailable() bool { _, err := resolveCppTool("clang-format"); return err == nil }
func cppClangTidyAvailable() bool   { _, err := resolveCppTool("clang-tidy"); return err == nil }

func resolveCppClangd() (string, error) {
	return resolveCppTool("clangd")
}

// cppExtraToolDirs lists common non-PATH install locations used by Homebrew
// LLVM on macOS (the formula is keg-only, so clangd is not linked into PATH).
func cppExtraToolDirs() []string {
	if runtime.GOOS == "darwin" {
		return []string{
			"/opt/homebrew/opt/llvm/bin",
			"/usr/local/opt/llvm/bin",
			"/opt/homebrew/bin",
			"/usr/local/bin",
		}
	}
	return nil
}

// cppBinDirByToolchainID resolves a toolchain ID to its bin directory without
// spawning compiler probes or recursing back into detection. Detection IDs are
// deterministic from the compiler path (system-<kind>-<sanitized path>) or the
// managed bin directory (managed-<kind>-<sanitized bin dir>).
func cppBinDirByToolchainID(id string) string {
	if id == "" {
		return ""
	}
	if strings.HasPrefix(id, "managed-") {
		for _, bin := range managedCppBinDirs() {
			hasGCC := isExecutableFile(filepath.Join(bin, exeName("g++"))) || isExecutableFile(filepath.Join(bin, exeName("gcc")))
			hasClang := isExecutableFile(filepath.Join(bin, exeName("clang++"))) || isExecutableFile(filepath.Join(bin, exeName("clang")))
			if hasGCC && id == "managed-gcc-"+sanitizeID(bin) {
				return bin
			}
			if hasClang && id == "managed-clang-"+sanitizeID(bin) {
				return bin
			}
		}
		return ""
	}
	if strings.HasPrefix(id, "system-") {
		for _, name := range cppSystemCompilerCandidates {
			p, err := findToolBinary(name)
			if err != nil {
				continue
			}
			if strings.HasSuffix(id, "-"+sanitizeID(p)) {
				return filepath.Dir(p)
			}
		}
	}
	return ""
}

func resolveCppTool(name string) (string, error) {
	// Selected managed/system toolchain bin dir first.
	cfg := loadCppConfig()
	if dir := cppBinDirByToolchainID(cfg.SelectedToolchain); dir != "" {
		if cand := filepath.Join(dir, exeName(name)); isExecutableFile(cand) {
			return cand, nil
		}
	}
	// Managed installs.
	for _, dir := range managedCppBinDirs() {
		cand := filepath.Join(dir, exeName(name))
		if isExecutableFile(cand) {
			return cand, nil
		}
	}
	for _, dir := range cppExtraToolDirs() {
		cand := filepath.Join(dir, exeName(name))
		if isExecutableFile(cand) {
			return cand, nil
		}
	}
	return findToolBinary(name)
}

// resolveCppToolNear prefers a tool shipped alongside a compiler (for example
// clangd next to a managed clang++), then falls back to the managed/system
// resolver (including standalone managed tool packages and PATH).
func resolveCppToolNear(binDir, name string) (string, error) {
	if binDir != "" {
		cand := filepath.Join(binDir, exeName(name))
		if isExecutableFile(cand) {
			return cand, nil
		}
	}
	return resolveCppTool(name)
}

func isExecutableFile(path string) bool {
	info, err := os.Stat(path)
	if err != nil || info.IsDir() {
		return false
	}
	if runtime.GOOS == "windows" {
		switch strings.ToLower(filepath.Ext(path)) {
		case ".exe", ".bat", ".cmd", ".com":
			return true
		default:
			return false
		}
	}
	return info.Mode().Perm()&0o111 != 0
}

func managedCppBinDirs() []string {
	root, err := cppToolchainsRoot()
	if err != nil {
		return nil
	}
	return managedCppBinDirsFromRoot(root)
}

func managedCppBinDirsFromRoot(root string) []string {
	var out []string
	cleanRoot := filepath.Clean(root)
	_ = filepath.WalkDir(cleanRoot, func(path string, d os.DirEntry, err error) error {
		if err != nil || d == nil || !d.IsDir() {
			return nil
		}
		if path != cleanRoot {
			name := d.Name()
			// Never resolve binaries from in-progress downloads, staging
			// extracts, or backup/removal directories.
			if strings.HasPrefix(name, ".") ||
				strings.HasSuffix(name, ".staging") ||
				strings.HasSuffix(name, ".backup") {
				return filepath.SkipDir
			}
		}
		if d.Name() == "bin" {
			if path != cleanRoot {
				out = append(out, path)
			}
			return filepath.SkipDir
		}
		if path != cleanRoot && strings.Count(strings.TrimPrefix(path, cleanRoot), string(os.PathSeparator)) > 5 {
			return filepath.SkipDir
		}
		return nil
	})
	return out
}

func cppToolchainsRoot() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "MervCode", "toolchains"), nil
}

func ResolveCppLSP(_ context.Context, projectRoot string) (string, []string, []string, error) {
	clangd, err := resolveCppClangd()
	if err != nil {
		return "", nil, nil, err
	}
	args := []string{
		"--background-index",
		"--header-insertion=iwyu",
		"--completion-style=detailed",
		"--function-arg-placeholders",
	}
	// Query driver for managed/selected/system compilers so clangd understands
	// each toolchain's built-in headers and target.
	if drivers := cppQueryDrivers(); len(drivers) > 0 {
		args = append(args, "--query-driver="+strings.Join(drivers, ","))
	}
	// compile_commands.json discovery.
	if dbDir := findCompileCommandsDir(projectRoot); dbDir != "" {
		args = append(args, "--compile-commands-dir="+dbDir)
	}
	return clangd, args, cppToolchainEnvForSelected(), nil
}

func ResolveCppFormatter(filePath string) (string, []string, error) {
	bin, err := resolveCppTool("clang-format")
	if err != nil {
		return "", nil, err
	}
	args := []string{"--style=file", "--fallback-style=LLVM"}
	if strings.TrimSpace(filePath) != "" {
		args = append(args, "--assume-filename", filePath)
	}
	return bin, args, nil
}

func ResolveCppLinter(filePath string) (string, []string, error) {
	bin, err := resolveCppTool("clang-tidy")
	if err != nil {
		return "", nil, err
	}
	if abs, absErr := filepath.Abs(filePath); absErr == nil {
		filePath = abs
	}
	ext := strings.ToLower(filepath.Ext(filePath))
	args := []string{filePath}
	if dbDir := findCompileCommandsDir(cppProjectRootForFile(filePath)); dbDir != "" {
		args = append(args, "-p", dbDir)
	} else if ext == ".h" {
		// Ambiguous header with no compilation database: match clangd's
		// default, which treats .h as a C++ header. C++ headers fail to parse
		// as C, whereas most C headers remain valid C++ headers.
		cfg := loadCppConfig()
		args = append(args, "--", "-std="+cfg.StandardCXX, "-x", "c++-header")
	} else if lang := cppExtLanguage(ext); lang != "" {
		// Only pass a fallback standard when no compilation database supplies
		// per-file flags; otherwise it can conflict with the compile command.
		cfg := loadCppConfig()
		std := cfg.StandardC
		if lang == "cpp" {
			std = cfg.StandardCXX
		}
		if std != "" {
			args = append(args, "--", "-std="+std)
		}
	}
	return bin, args, nil
}

// Clang/clang-tidy diagnostic line:
//
//	C:\path\file.cpp:10:5: warning: message [check-name]
//	/path/file.cpp:3:1: fatal error: 'foo.h' file not found
//	/path/file.cpp:4:2: note: ...
var clangDiagnosticRe = regexp.MustCompile(`^(.*?):(\d+)(?::(\d+))?:\s+(fatal error|error|warning|note|remark):\s+(.*)$`)

func parseClangTidyOutput(output []byte, filePath string) ([]LintDiagnostic, error) {
	var diags []LintDiagnostic
	scanner := bufio.NewScanner(bytes.NewReader(output))
	scanner.Buffer(make([]byte, 0, 64*1024), 4*1024*1024)
	for scanner.Scan() {
		diagPath, d := parseClangTidyDiagnosticLine(scanner.Text())
		if d == nil {
			continue
		}
		if filePath != "" && !cppDiagMatchesFile(diagPath, filePath) {
			continue
		}
		diags = append(diags, *d)
	}
	if err := scanner.Err(); err != nil {
		return nil, err
	}
	return diags, nil
}

func parseClangTidyDiagnosticLine(line string) (string, *LintDiagnostic) {
	trimmed := strings.TrimRight(line, "\r")
	m := clangDiagnosticRe.FindStringSubmatch(trimmed)
	if m == nil {
		return "", nil
	}
	diagPath := strings.TrimSpace(m[1])
	if diagPath == "" {
		return "", nil
	}
	ln, err := strconv.Atoi(m[2])
	if err != nil || ln <= 0 {
		return "", nil
	}
	col := 0
	if m[3] != "" {
		col, _ = strconv.Atoi(m[3])
	}
	if col <= 0 {
		col = 1
	}
	rule := ""
	msg := strings.TrimSpace(m[5])
	// clang-tidy appends the check name in brackets: "message [check-name]"
	if idx := strings.LastIndex(msg, " ["); idx >= 0 && strings.HasSuffix(msg, "]") {
		inner := strings.TrimSuffix(msg[idx+2:], "]")
		if comma := strings.Index(inner, ","); comma >= 0 {
			inner = inner[:comma]
		}
		rule = strings.TrimSpace(inner)
		msg = strings.TrimSpace(msg[:idx])
	}
	severity := "warning"
	switch m[4] {
	case "error", "fatal error":
		severity = "error"
	case "note", "remark":
		severity = "info"
	}
	return diagPath, &LintDiagnostic{
		Severity: severity,
		Message:  msg,
		RuleID:   rule,
		Line:     ln,
		Column:   col,
	}
}

// cppDiagMatchesFile reports whether a clang-tidy diagnostic path refers to
// the target file being linted. Header diagnostics are dropped rather than
// mapped onto unrelated line numbers in the open buffer.
func cppDiagMatchesFile(diagPath, targetPath string) bool {
	norm := func(p string) string {
		p = filepath.Clean(p)
		if runtime.GOOS == "windows" {
			p = strings.ToLower(p)
		}
		return filepath.ToSlash(p)
	}
	d := strings.TrimSpace(diagPath)
	t := strings.TrimSpace(targetPath)
	if d == "" || t == "" {
		return false
	}
	dn, tn := norm(d), norm(t)
	if dn == tn {
		return true
	}
	if filepath.IsAbs(d) && filepath.IsAbs(t) {
		if rd, err := filepath.EvalSymlinks(d); err == nil {
			if rt, err := filepath.EvalSymlinks(t); err == nil && norm(rd) == norm(rt) {
				return true
			}
		}
	}
	if !filepath.IsAbs(d) && filepath.IsAbs(t) {
		// clang-tidy runs with cmd.Dir = filepath.Dir(filePath), so resolve
		// relative diagnostics against the target's directory first.
		if norm(filepath.Join(filepath.Dir(t), d)) == tn {
			return true
		}
		// Compilation databases may report paths relative to the project root.
		cleanRel := strings.TrimPrefix(strings.TrimPrefix(dn, "./"), "/")
		if cleanRel != "" && !strings.Contains(cleanRel, "..") && (tn == cleanRel || strings.HasSuffix(tn, "/"+cleanRel)) {
			return true
		}
	}
	return false
}

func cppExtLanguage(ext string) string {
	switch strings.ToLower(ext) {
	case ".c", ".i", ".h":
		return "c"
	case ".cpp", ".cc", ".cxx", ".c++", ".ii",
		".hpp", ".hh", ".hxx", ".h++", ".inl", ".ipp", ".tpp":
		return "cpp"
	}
	return ""
}

func isCSourceExt(ext string) bool {
	return cppExtLanguage(ext) == "c"
}

func isCppSourceExt(ext string) bool {
	return cppExtLanguage(ext) == "cpp"
}

func isCppHeaderExt(ext string) bool {
	switch strings.ToLower(ext) {
	case ".h", ".hpp", ".hh", ".hxx", ".h++", ".inl", ".ipp", ".tpp":
		return true
	}
	return false
}

// cppProjectRootForFile locates the nearest project marker directory for a
// source file, matching the workspace-root rules used by clangd. Relative
// compileCommandsDir settings are resolved against that root.
func cppProjectRootForFile(filePath string) string {
	dir := filepath.Dir(filePath)
	if tc := GetToolchain("cpp"); tc != nil && len(tc.Markers) > 0 {
		if root := findNearestMarker(dir, tc.Markers); root != "" {
			return root
		}
	}
	return dir
}

func normalizeCompileCommandsDir(path string) string {
	if path == "" {
		return ""
	}
	info, err := os.Stat(path)
	if err != nil {
		return ""
	}
	if !info.IsDir() {
		if strings.EqualFold(filepath.Base(path), "compile_commands.json") {
			return filepath.Dir(path)
		}
		return ""
	}
	if fileExists(filepath.Join(path, "compile_commands.json")) {
		return path
	}
	return ""
}

func checkCompileCommandsAt(dir string) string {
	if found := normalizeCompileCommandsDir(dir); found != "" {
		return found
	}
	for _, sub := range []string{
		"build",
		"out",
		"cmake-build-debug",
		"cmake-build-release",
		"cmake-build-relwithdebinfo",
		"cmake-build-minsizerel",
	} {
		if found := normalizeCompileCommandsDir(filepath.Join(dir, sub)); found != "" {
			return found
		}
	}
	return ""
}

func findCompileCommandsDir(projectRoot string) string {
	root := strings.TrimSpace(projectRoot)
	if root != "" {
		if abs, err := filepath.Abs(root); err == nil {
			root = abs
		}
		if info, err := os.Stat(root); err == nil && !info.IsDir() {
			root = filepath.Dir(root)
		}
	}
	cfg := loadCppConfig()
	if cfg.CompileCommandsDir != "" {
		dir := cfg.CompileCommandsDir
		if !filepath.IsAbs(dir) {
			base := root
			if base == "" {
				base, _ = os.Getwd()
			}
			dir = filepath.Join(base, dir)
		}
		if found := normalizeCompileCommandsDir(dir); found != "" {
			return found
		}
	}
	if root == "" {
		return ""
	}
	// Walk up from the project/file directory so compile databases in the
	// project root, common build dirs, or an enclosing workspace are found.
	for cur := root; ; {
		if found := checkCompileCommandsAt(cur); found != "" {
			return found
		}
		parent := filepath.Dir(cur)
		if parent == cur {
			break
		}
		cur = parent
	}
	return ""
}

func cppQueryDrivers() []string {
	seen := map[string]bool{}
	var drivers []string
	add := func(pattern string) {
		pattern = strings.TrimSpace(pattern)
		if pattern == "" {
			return
		}
		normalized := filepath.ToSlash(pattern)
		if seen[normalized] {
			return
		}
		seen[normalized] = true
		drivers = append(drivers, normalized)
	}
	addDir := func(dir string) {
		if dir == "" {
			return
		}
		for _, pat := range []string{"*clang*", "*gcc*", "*g++*", "*c++*"} {
			add(filepath.Join(dir, pat))
		}
	}

	cfg := loadCppConfig()
	addDir(cppBinDirByToolchainID(cfg.SelectedToolchain))
	for _, tc := range detectCppToolchains() {
		addDir(tc.BinDir)
		add(tc.CompilerCXX)
		add(tc.CompilerC)
		if real := cppRealPath(tc.CompilerCXX); real != "" {
			add(real)
		}
		if real := cppRealPath(tc.CompilerC); real != "" {
			add(real)
		}
	}
	for _, dir := range cppExtraToolDirs() {
		addDir(filepath.Dir(dir))
	}
	if runtime.GOOS != "windows" {
		for _, dir := range []string{"/usr/bin", "/usr/local/bin", "/opt/homebrew/bin"} {
			if info, err := os.Stat(dir); err == nil && info.IsDir() {
				addDir(dir)
			}
		}
	}
	return drivers
}

// cppToolchainEnv builds the environment overrides for a selected C/C++
// toolchain (PATH so child processes find its compilers/tools, and CC/CXX so
// CMake/Make pick the matching pair).
func cppToolchainEnv(tc *CppToolchainStatus) []string {
	if tc == nil {
		return nil
	}
	var env []string
	if tc.BinDir != "" {
		pathValue := tc.BinDir
		if existing := os.Getenv("PATH"); existing != "" {
			pathValue += string(os.PathListSeparator) + existing
		}
		env = append(env, "PATH="+pathValue)
	}
	if tc.CompilerC != "" {
		env = append(env, "CC="+tc.CompilerC)
	}
	if tc.CompilerCXX != "" {
		env = append(env, "CXX="+tc.CompilerCXX)
	}
	return env
}

func cppToolchainEnvForSelected() []string {
	cfg := loadCppConfig()
	return cppToolchainEnv(selectedCppToolchain(cfg))
}

func detectCppToolchains() []CppToolchainStatus {
	var out []CppToolchainStatus
	seen := map[string]bool{}
	add := func(tc CppToolchainStatus) {
		if tc.ID == "" {
			return
		}
		key := cppCanonicalCompilerKey(tc)
		if key == "|" {
			key = tc.ID
		}
		if seen[key] {
			return
		}
		seen[key] = true
		out = append(out, tc)
	}

	// Managed toolchains.
	for _, tc := range detectManagedCppToolchains() {
		add(tc)
	}

	// System compilers (C++ drivers first, then C-only fallbacks).
	seenProbe := map[string]bool{}
	for _, name := range cppSystemCompilerCandidates {
		p, err := findToolBinary(name)
		if err != nil || !isExecutableFile(p) {
			continue
		}
		probeKey := cppRealPath(p) + "|" + strconv.FormatBool(cppCompilerIsCXX(name, p))
		if seenProbe[probeKey] {
			continue
		}
		seenProbe[probeKey] = true
		tc := probeCppCompiler(name, p)
		if !tc.Available {
			continue
		}
		add(tc)
	}
	return out
}

func cppRealPath(path string) string {
	if path == "" {
		return ""
	}
	if resolved, err := filepath.EvalSymlinks(path); err == nil {
		return resolved
	}
	return filepath.Clean(path)
}

func cppCanonicalCompilerKey(tc CppToolchainStatus) string {
	cxx := cppRealPath(tc.CompilerCXX)
	c := cppRealPath(tc.CompilerC)
	return cxx + "|" + c
}

func cppCompilerIsCXX(name, path string) bool {
	n := strings.ToLower(name)
	base := strings.ToLower(filepath.Base(path))
	return strings.Contains(n, "++") || strings.Contains(base, "++")
}

func cppCompilerKind(name, path string) string {
	lower := strings.ToLower(name + " " + path + " " + cppRealPath(path))
	if strings.Contains(lower, "clang") {
		return "clang"
	}
	return "gcc"
}

func cppCompilerKindWithVersion(name, path, version string) string {
	if strings.Contains(strings.ToLower(version), "clang") {
		return "clang"
	}
	return cppCompilerKind(name, path)
}

func siblingExecutable(compilerPath, name string) string {
	cand := filepath.Join(filepath.Dir(compilerPath), exeName(name))
	if isExecutableFile(cand) {
		return cand
	}
	return ""
}

func firstNonEmptyLine(s string) string {
	for _, line := range strings.Split(s, "\n") {
		line = strings.TrimSpace(line)
		if line != "" {
			return line
		}
	}
	return ""
}

func probeCppCompiler(name, path string) CppToolchainStatus {
	return probeCppCompilerWithFallback(name, path, true)
}

func probeCppCompilerWithFallback(name, path string, allowPathFallback bool) CppToolchainStatus {
	cfg := loadCppConfig()
	kind := cppCompilerKind(name, path)
	tc := CppToolchainStatus{
		ID:          "system-" + kind + "-" + sanitizeID(path),
		Name:        "System " + name,
		Kind:        kind,
		BinDir:      filepath.Dir(path),
		StandardC:   cfg.StandardC,
		StandardCXX: cfg.StandardCXX,
		Source:      "system",
	}
	// version
	out, err := runWithTimeout(nil, probeTimeout, path, "--version")
	if err == nil {
		tc.Available = true
		tc.Version = firstNonEmptyLine(string(out))
		kind = cppCompilerKindWithVersion(name, path, tc.Version)
		tc.Kind = kind
		tc.ID = "system-" + kind + "-" + sanitizeID(path)
	} else {
		tc.Error = err.Error()
		tc.Version = firstNonEmptyLine(string(out))
		return tc
	}
	// target
	if targetOut, err := runWithTimeout(nil, probeTimeout, path, "-dumpmachine"); err == nil {
		tc.Target = strings.TrimSpace(string(targetOut))
	}

	// Role (C vs C++) and paired compiler in the same bin directory first.
	if cppCompilerIsCXX(name, path) {
		tc.CompilerCXX = path
		cName := "gcc"
		if kind == "clang" {
			cName = "clang"
		}
		if cand := siblingExecutable(path, cName); cand != "" {
			tc.CompilerC = cand
		} else if allowPathFallback {
			if p, err := findToolBinary(cName); err == nil && isExecutableFile(p) {
				tc.CompilerC = p
			}
		}
	} else {
		tc.CompilerC = path
		cxxName := "g++"
		if kind == "clang" {
			cxxName = "clang++"
		}
		if cand := siblingExecutable(path, cxxName); cand != "" {
			tc.CompilerCXX = cand
		} else if allowPathFallback {
			if p, err := findToolBinary(cxxName); err == nil && isExecutableFile(p) {
				tc.CompilerCXX = p
			}
		}
	}

	// tools
	if p, err := resolveCppToolNear(tc.BinDir, "clangd"); err == nil {
		tc.Clangd = p
	}
	if p, err := resolveCppToolNear(tc.BinDir, "clang-format"); err == nil {
		tc.ClangFormat = p
	}
	if p, err := resolveCppToolNear(tc.BinDir, "clang-tidy"); err == nil {
		tc.ClangTidy = p
	}
	if p, err := resolveCppToolNear(tc.BinDir, "cmake"); err == nil {
		tc.CMake = p
	}
	if p, err := resolveCppToolNear(tc.BinDir, "ninja"); err == nil {
		tc.Ninja = p
	}
	if p, err := resolveCppToolNear(tc.BinDir, "nasm"); err == nil {
		tc.Nasm = p
	}
	if p, err := resolveCppToolNear(tc.BinDir, "make"); err == nil {
		tc.Make = p
	}
	if kind == "clang" {
		if p, err := resolveCppToolNear(tc.BinDir, "lldb"); err == nil {
			tc.Debugger = p
		} else if p, err := resolveCppToolNear(tc.BinDir, "gdb"); err == nil {
			tc.Debugger = p
		}
	} else if p, err := resolveCppToolNear(tc.BinDir, "gdb"); err == nil {
		tc.Debugger = p
	}
	return tc
}

func sanitizeID(s string) string {
	var b strings.Builder
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		} else {
			b.WriteByte('-')
		}
	}
	out := strings.Trim(b.String(), "-")
	if len(out) > 64 {
		h := fnv.New32a()
		_, _ = h.Write([]byte(s))
		keep := strings.Trim(out[len(out)-48:], "-")
		out = keep + "-" + fmt.Sprintf("%08x", h.Sum32())
	}
	return out
}

func detectManagedCppToolchains() []CppToolchainStatus {
	root, err := cppToolchainsRoot()
	if err != nil {
		return nil
	}
	entries := managedCppBinDirsFromRoot(root)
	var out []CppToolchainStatus
	for _, bin := range entries {
		// GCC profile (independent only if gcc/g++ exists).
		gpp := filepath.Join(bin, exeName("g++"))
		gcc := filepath.Join(bin, exeName("gcc"))
		if isExecutableFile(gpp) || isExecutableFile(gcc) {
			var tc CppToolchainStatus
			if isExecutableFile(gpp) {
				tc = probeCppCompilerWithFallback("g++", gpp, false)
			} else {
				tc = probeCppCompilerWithFallback("gcc", gcc, false)
			}
			tc.ID = "managed-gcc-" + sanitizeID(bin)
			tc.Name = "Managed GCC"
			tc.Kind = "gcc"
			tc.Managed = true
			tc.BinDir = bin
			tc.InstallDir = filepath.Dir(bin)
			tc.Source = "managed"
			out = append(out, tc)
		}
		// Clang profile (independent only if clang/clang++ exists).
		clangxx := filepath.Join(bin, exeName("clang++"))
		clang := filepath.Join(bin, exeName("clang"))
		if isExecutableFile(clangxx) || isExecutableFile(clang) {
			var tc CppToolchainStatus
			if isExecutableFile(clangxx) {
				tc = probeCppCompilerWithFallback("clang++", clangxx, false)
			} else {
				tc = probeCppCompilerWithFallback("clang", clang, false)
			}
			tc.ID = "managed-clang-" + sanitizeID(bin)
			tc.Name = "Managed Clang"
			tc.Kind = "clang"
			tc.Managed = true
			tc.BinDir = bin
			tc.InstallDir = filepath.Dir(bin)
			tc.Source = "managed"
			if tc.Clangd == "" {
				if p := filepath.Join(bin, exeName("clangd")); isExecutableFile(p) {
					tc.Clangd = p
				}
			}
			out = append(out, tc)
		}
	}
	return out
}

func (a *App) CppEnvironment() CppEnvironment {
	cfg := loadCppConfig()
	toolchains := detectCppToolchains()
	selected := normalizeSelectedCppToolchain(cfg.SelectedToolchain, toolchains)
	env := CppEnvironment{SelectedID: selected, Toolchains: toolchains}
	if p, err := resolveCppClangd(); err == nil {
		env.ClangdPath = p
		env.Clangd = toolVersionLine(p, "--version")
	}
	if p, err := resolveCppTool("cmake"); err == nil && isExecutableFile(p) {
		env.CMake = toolVersionLine(p, "--version")
	}
	if p, err := resolveCppTool("ninja"); err == nil && isExecutableFile(p) {
		env.Ninja = toolVersionLine(p, "--version")
	}
	if p, err := resolveCppTool("nasm"); err == nil && isExecutableFile(p) {
		env.Nasm = toolVersionLine(p, "--version")
	}
	return env
}

func normalizeSelectedCppToolchain(configuredID string, toolchains []CppToolchainStatus) string {
	if len(toolchains) == 0 {
		return ""
	}
	if configuredID != "" {
		for _, tc := range toolchains {
			if tc.ID == configuredID && tc.Available {
				return configuredID
			}
		}
	}
	for _, tc := range toolchains {
		if tc.Available {
			return tc.ID
		}
	}
	if configuredID != "" {
		for _, tc := range toolchains {
			if tc.ID == configuredID {
				return configuredID
			}
		}
	}
	return toolchains[0].ID
}

func toolVersionLine(bin string, args ...string) string {
	out, err := runWithTimeout(nil, probeTimeout, bin, args...)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(strings.SplitN(string(out), "\n", 2)[0])
}

func (a *App) SetCppConfig(cfg CppConfig) (CppConfig, error) {
	cfg.SelectedToolchain = strings.TrimSpace(cfg.SelectedToolchain)
	cfg.CompileCommandsDir = strings.TrimSpace(cfg.CompileCommandsDir)
	cfg.StandardC = strings.TrimSpace(cfg.StandardC)
	cfg.StandardCXX = strings.TrimSpace(cfg.StandardCXX)
	if cfg.StandardC == "" {
		cfg.StandardC = "c17"
	}
	if cfg.StandardCXX == "" {
		cfg.StandardCXX = "c++20"
	}
	if err := saveCppConfig(cfg); err != nil {
		return cfg, err
	}
	return cfg, nil
}

func (a *App) GetCppConfig() CppConfig { return loadCppConfig() }

func cppCheckStatus() *ToolStatus {
	status := &ToolStatus{MissingTools: []string{}}
	toolchains := detectCppToolchains()
	available := 0
	for _, tc := range toolchains {
		if tc.Available && (tc.CompilerC != "" || tc.CompilerCXX != "") {
			available++
		}
	}
	status.LanguageInstalled = available > 0
	cfg := loadCppConfig()
	selected := selectedCppToolchainFrom(cfg, toolchains)
	if selected != nil {
		status.RuntimePath = selected.CompilerCXX
		if status.RuntimePath == "" {
			status.RuntimePath = selected.CompilerC
		}
		status.RuntimeVersion = selected.Version
		if status.RuntimePath != "" {
			status.LanguageBinary = filepath.Base(status.RuntimePath)
		}
	}
	if !status.LanguageInstalled {
		status.LanguageBinary = "g++/clang++"
		switch runtime.GOOS {
		case "windows":
			status.InstallCommand = "https://github.com/mstorsjo/llvm-mingw/releases"
			status.InstallHint = "No C/C++ compiler was found. Install a managed GCC (WinLibs) or Clang (LLVM-MinGW) toolchain from the C/C++ panel."
		case "darwin":
			status.InstallCommand = "xcode-select --install"
			status.InstallHint = "No C/C++ compiler was found. Install Xcode Command Line Tools (`xcode-select --install`) or use a managed LLVM toolchain."
		default:
			status.InstallCommand = "sudo apt install build-essential clang"
			status.InstallHint = "No C/C++ compiler was found. Install GCC/Clang via your package manager."
		}
	}

	// Required for IDE experience.
	if _, err := resolveCppClangd(); err != nil {
		status.MissingTools = append(status.MissingTools, "clangd")
	}
	// Formatter optional-but-expected.
	if _, err := resolveCppTool("clang-format"); err != nil {
		status.OptionalMissingTools = append(status.OptionalMissingTools, "clang-format")
	}
	// Optional tools.
	if _, err := resolveCppTool("clang-tidy"); err != nil {
		status.OptionalMissingTools = append(status.OptionalMissingTools, "clang-tidy")
	}
	if _, err := resolveCppTool("cmake"); err != nil {
		status.OptionalMissingTools = append(status.OptionalMissingTools, "cmake")
	}
	if _, err := resolveCppTool("ninja"); err != nil {
		status.OptionalMissingTools = append(status.OptionalMissingTools, "ninja")
	}
	if _, err := resolveCppTool("nasm"); err != nil {
		status.OptionalMissingTools = append(status.OptionalMissingTools, "nasm")
	}

	status.ToolsInstalled = status.LanguageInstalled && len(status.MissingTools) == 0
	status.AutoInstallable = false
	tc := GetToolchain("cpp")
	if status.LanguageInstalled && len(status.MissingTools) > 0 {
		allViable := true
		for _, tool := range status.MissingTools {
			if !cppToolInstallAvailable(tc, tool) {
				allViable = false
				break
			}
		}
		status.AutoInstallable = allViable
		if allViable {
			status.InstallHint = "MervCode can install the missing C/C++ tools from the OS-tailored managed catalog here or in the C/C++ panel."
		} else {
			status.InstallHint = "Install clangd/clang-format via your system package manager or select a managed toolchain in the C/C++ panel."
		}
	}
	if !status.LanguageInstalled {
		if runtime.GOOS == "windows" && cppManagedInstallSupported() {
			status.AutoInstallable = true
			status.InstallHint = "MervCode can install a managed Windows C/C++ toolchain (LLVM-MinGW Clang, which includes clangd, clang-format, and clang-tidy) from here or the C/C++ panel."
		} else if runtime.GOOS != "windows" && tc != nil {
			for _, tool := range []string{"g++", "clang++"} {
				if toolHasViableInstaller(tc, tool) {
					status.AutoInstallable = true
					break
				}
			}
		}
	}
	if status.LanguageInstalled && len(status.MissingTools) > 0 && status.InstallHint == "" {
		status.InstallHint = "clangd is required for C/C++ language support. " + cppInstallHint("clangd")
	}
	return status
}

// cppToolInstallAvailable reports whether a missing C/C++ tool can be
// installed automatically, either from the OS-tailored managed catalog or a
// configured package-manager installer (Homebrew).
func cppToolInstallAvailable(tc *LanguageToolchain, tool string) bool {
	if cppManagedPackageForTool(tool) != nil {
		return true
	}
	return tc != nil && toolHasViableInstaller(tc, tool)
}

func selectedCppToolchainFrom(cfg CppConfig, toolchains []CppToolchainStatus) *CppToolchainStatus {
	if len(toolchains) == 0 {
		return nil
	}
	id := normalizeSelectedCppToolchain(cfg.SelectedToolchain, toolchains)
	for i := range toolchains {
		if toolchains[i].ID == id {
			return &toolchains[i]
		}
	}
	return &toolchains[0]
}

func selectedCppToolchain(cfg CppConfig) *CppToolchainStatus {
	return selectedCppToolchainFrom(cfg, detectCppToolchains())
}

func emitToolchainProgress(a *App, tool, status, message string) {
	if a == nil || a.ctx == nil {
		return
	}
	wailsRuntime.EventsEmit(a.ctx, "toolchain:installProgress", map[string]any{
		"tool":    tool,
		"status":  status,
		"message": message,
	})
}

func cppInstallHint(tool string) string {
	switch tool {
	case "clangd":
		switch runtime.GOOS {
		case "darwin":
			return "clangd: install Xcode Command Line Tools (`xcode-select --install`) or `brew install llvm`."
		case "windows":
			return "clangd: install the managed clangd package (or LLVM-MinGW Clang) from the C/C++ panel or install dialog."
		default:
			return "clangd: install the managed clangd package from the C/C++ panel or install dialog, or use your distro's clangd package (e.g. `sudo apt install clangd`)."
		}
	case "clang-format":
		return "clang-format: install the managed clang-format package from the C/C++ panel or install dialog, or your distro's clang-format package."
	case "clang-tidy":
		return "clang-tidy: install the managed clang-tidy package from the C/C++ panel or install dialog, or your distro's clang-tidy package."
	case "cmake":
		return "cmake: install the managed CMake package from the C/C++ panel or install dialog, or your distro's cmake package."
	case "ninja":
		return "ninja: install the managed Ninja package from the C/C++ panel or install dialog, or your distro's ninja package."
	case "nasm":
		return "nasm: install the managed NASM package from the C/C++ panel or install dialog, or your distro's nasm package."
	default:
		return tool + ": install it via your system package manager."
	}
}

func (a *App) installCppTools() error {
	status := cppCheckStatus()
	if status.LanguageInstalled && len(status.MissingTools) == 0 {
		return nil
	}
	// Windows without any compiler: LLVM-MinGW provides the compiler plus
	// clangd/clang-format/clang-tidy, so installing it resolves everything in
	// one step. WinLibs GCC does not ship clangd.
	if runtime.GOOS == "windows" && !status.LanguageInstalled {
		if !cppManagedInstallSupported() {
			return fmt.Errorf("no managed C/C++ toolchain package is available for %s/%s; install LLVM-MinGW/LLVM or clangd manually", runtime.GOOS, runtime.GOARCH)
		}
		emitToolchainProgress(a, "llvm-mingw-clang", "installing", "Installing managed LLVM-MinGW Clang toolchain (includes compiler, clangd, clang-format, clang-tidy)...")
		if err := a.InstallManagedCppToolchain("llvm-mingw-clang"); err != nil {
			emitToolchainProgress(a, "llvm-mingw-clang", "error", err.Error())
			return err
		}
		emitToolchainProgress(a, "llvm-mingw-clang", "success", "LLVM-MinGW Clang toolchain installed")
		return nil
	}
	if !status.LanguageInstalled {
		hints := make([]string, 0, len(status.MissingTools)+1)
		switch runtime.GOOS {
		case "darwin":
			hints = append(hints, "C/C++ compiler: run `xcode-select --install`.")
		default:
			hints = append(hints, "C/C++ compiler: install GCC/Clang via your package manager (e.g. `sudo apt install build-essential`).")
		}
		for _, tool := range status.MissingTools {
			hints = append(hints, cppInstallHint(tool))
		}
		return fmt.Errorf("%s", strings.Join(hints, "\n"))
	}
	var hints []string
	var failures []string
	tc := GetToolchain("cpp")
	for _, tool := range status.MissingTools {
		if pkg := cppManagedPackageForTool(tool); pkg != nil {
			emitToolchainProgress(a, pkg.ID, "installing", "Installing "+pkg.Name+"...")
			if err := a.InstallManagedCppToolchain(pkg.ID); err == nil {
				emitToolchainProgress(a, pkg.ID, "success", pkg.Name+" installed")
				continue
			} else {
				emitToolchainProgress(a, pkg.ID, "error", err.Error())
				failures = append(failures, err.Error())
				continue
			}
		}
		if tc != nil && toolHasViableInstaller(tc, tool) {
			emitToolchainProgress(a, tool, "installing", "Installing "+tool+"...")
			if err := installTool(tc, tool); err == nil {
				emitToolchainProgress(a, tool, "success", tool+" installed")
				continue
			} else {
				emitToolchainProgress(a, tool, "error", err.Error())
				failures = append(failures, err.Error())
				continue
			}
		}
		hints = append(hints, cppInstallHint(tool))
	}
	if len(failures) > 0 {
		hints = append(failures, hints...)
	}
	if len(hints) == 0 {
		hints = append(hints, "No automatic C/C++ tool installer is available on this platform.")
	}
	return fmt.Errorf("%s", strings.Join(hints, "\n"))
}

type CppBuildResult struct {
	Success bool   `json:"success"`
	Command string `json:"command"`
	Output  string `json:"output"`
	Binary  string `json:"binary,omitempty"`
	Error   string `json:"error,omitempty"`
}

func quoteCommandArg(arg string) string {
	if arg == "" {
		return `""`
	}
	if strings.ContainsAny(arg, " \t\"'\\$&|;<>()") {
		return `"` + strings.ReplaceAll(arg, `"`, `\"`) + `"`
	}
	return arg
}

func formatCommandLine(name string, args []string) string {
	parts := make([]string, 0, len(args)+1)
	parts = append(parts, quoteCommandArg(name))
	for _, arg := range args {
		parts = append(parts, quoteCommandArg(arg))
	}
	return strings.Join(parts, " ")
}

func (a *App) CppBuildActiveFile(filePath string) (CppBuildResult, error) {
	if strings.TrimSpace(filePath) == "" {
		return CppBuildResult{}, fmt.Errorf("no C/C++ source file specified")
	}
	absPath, err := filepath.Abs(filePath)
	if err != nil {
		return CppBuildResult{}, err
	}
	info, err := os.Stat(absPath)
	if err != nil {
		return CppBuildResult{}, fmt.Errorf("source file not found: %w", err)
	}
	if info.IsDir() {
		return CppBuildResult{}, fmt.Errorf("%s is a directory, not a C/C++ source file", absPath)
	}
	ext := strings.ToLower(filepath.Ext(absPath))
	if isCppHeaderExt(ext) {
		return CppBuildResult{}, fmt.Errorf("%s is a C/C++ header; build a .c or .cpp source file instead", filepath.Base(absPath))
	}
	lang := cppExtLanguage(ext)
	if lang == "" {
		return CppBuildResult{}, fmt.Errorf("not a C/C++ source file: %s", filePath)
	}
	cfg := loadCppConfig()
	tc := selectedCppToolchain(cfg)
	if tc == nil {
		return CppBuildResult{}, fmt.Errorf("no C/C++ compiler selected or detected")
	}
	isCpp := lang == "cpp"
	compiler := tc.CompilerC
	std := cfg.StandardC
	if isCpp {
		compiler = tc.CompilerCXX
		std = cfg.StandardCXX
	}
	if compiler == "" {
		return CppBuildResult{}, fmt.Errorf("no %s compiler available in selected toolchain", map[bool]string{true: "C++", false: "C"}[isCpp])
	}
	if !isExecutableFile(compiler) {
		return CppBuildResult{}, fmt.Errorf("selected %s compiler is not executable: %s", map[bool]string{true: "C++", false: "C"}[isCpp], compiler)
	}
	outDir := filepath.Join(filepath.Dir(absPath), ".mervcode-build")
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		return CppBuildResult{}, err
	}
	base := strings.TrimSuffix(filepath.Base(absPath), filepath.Ext(absPath))
	bin := filepath.Join(outDir, base+"-"+strings.TrimPrefix(ext, "."))
	if runtime.GOOS == "windows" {
		bin += ".exe"
	}
	args := []string{"-std=" + std, "-Wall", "-Wextra", "-g", "-I" + filepath.Dir(absPath), absPath, "-o", bin}
	// Bounded, and created with a context so configureProcessTree's Cancel hook
	// is legal: exec.Cmd rejects a custom Cancel on a non-CommandContext command.
	buildCtx, cancelBuild := context.WithTimeout(context.Background(), cppBuildTimeout)
	defer cancelBuild()
	cmd := exec.CommandContext(buildCtx, compiler, args...)
	configureProcessTree(cmd)
	cmd.Dir = filepath.Dir(absPath)
	cmd.Env = mergeEnv(os.Environ(), cppToolchainEnv(tc))
	out, err := cmd.CombinedOutput()
	commandLine := formatCommandLine(compiler, args)
	res := CppBuildResult{Command: commandLine, Output: string(out), Binary: bin}
	if err != nil {
		res.Error = err.Error()
		return res, nil
	}
	res.Success = true
	return res, nil
}

func (a *App) CppRunBinary(binary string) (CppBuildResult, error) {
	if strings.TrimSpace(binary) == "" {
		return CppBuildResult{}, fmt.Errorf("no binary path")
	}
	absPath, err := filepath.Abs(binary)
	if err != nil {
		return CppBuildResult{}, err
	}
	info, err := os.Stat(absPath)
	if err != nil {
		return CppBuildResult{}, fmt.Errorf("binary not found: %w", err)
	}
	if info.IsDir() {
		return CppBuildResult{}, fmt.Errorf("%s is a directory, not an executable", absPath)
	}
	if !isExecutableFile(absPath) {
		return CppBuildResult{}, fmt.Errorf("%s is not an executable file", absPath)
	}
	runDir := filepath.Dir(absPath)
	if filepath.Base(runDir) == ".mervcode-build" {
		runDir = filepath.Dir(runDir)
	}
	cmd := exec.Command(absPath)
	cmd.Dir = runDir
	cmd.Env = mergeEnv(os.Environ(), cppToolchainEnvForSelected())
	out, err := cmd.CombinedOutput()
	res := CppBuildResult{Command: quoteCommandArg(absPath), Output: string(out), Binary: absPath, Success: err == nil}
	if err != nil {
		res.Error = err.Error()
	}
	return res, nil
}
