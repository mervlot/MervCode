package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"

	wailsRuntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

// emitGoEvent is nil-safe so backend tests can exercise installation and
// project logic without an initialized Wails context.
func emitGoEvent(ctx context.Context, event string, payload any) {
	if ctx == nil {
		return
	}
	wailsRuntime.EventsEmit(ctx, event, payload)
}

// ============================================================================
// First-class Go toolchain support.
//
// This file owns the *environment model*: which Go installations exist, which
// one MervCode should use, the Go environment variables for that installation,
// project/module status, and the status of the developer tools that Go
// language support needs (gopls, goimports, staticcheck, golangci-lint, dlv).
//
// It deliberately mirrors the Java/Kotlin architecture:
//   - a small persisted config (MervCode/go.json, like MervCode/jvm.json)
//   - detection by probing real binaries, never by assuming a directory exists
//   - a resolved "selected installation" every other layer (LSP, formatter,
//     linter, project actions, debugger) uses
//
// Managed downloads/checksums live in go_install.go; project actions live in
// go_project.go. Nothing here writes to a project unless the user explicitly
// invokes a mutating action.
// ============================================================================

// GoConfig is the persisted Go configuration. Empty values mean "auto-detect".
type GoConfig struct {
	// GoPath optionally overrides auto-detection. It may point at the `go`
	// executable itself or at a Go installation root (the directory that
	// contains bin/go).
	GoPath string `json:"goPath"`
	// ManagedVersion selects a MervCode-managed Go version (e.g. "1.24.4").
	ManagedVersion string `json:"managedVersion"`
	// ManagedRoot optionally overrides where MervCode installs managed Go
	// versions. Empty means <user config>/MervCode/go.
	ManagedRoot string `json:"managedRoot"`
	// Formatter selects "gofmt" (default) or "goimports".
	Formatter string `json:"formatter"`
	// Linter selects "golangci-lint", "staticcheck", or "none". Linting is
	// optional and never blocks editing or IntelliSense.
	Linter string `json:"linter"`
	// GoplsPath and DlvPath override the resolved tool binaries.
	GoplsPath string `json:"goplsPath"`
	DlvPath   string `json:"dlvPath"`
}

type GoInstallation struct {
	Path       string `json:"path"`      // go executable
	Root       string `json:"root"`      // GOROOT
	Version    string `json:"version"`   // 1.24.4
	GoVersion  string `json:"goVersion"` // go1.24.4
	OS         string `json:"os"`        // linux
	Arch       string `json:"arch"`      // amd64
	Source     string `json:"source"`    // configured | managed | PATH | GOROOT | standard
	Managed    bool   `json:"managed"`
	Functional bool   `json:"functional"`
	Error      string `json:"error,omitempty"`
}

type GoModuleInfo struct {
	Root      string   `json:"root"`
	Path      string   `json:"path"`
	GoVersion string   `json:"goVersion"`
	Toolchain string   `json:"toolchain,omitempty"`
	HasSum    bool     `json:"hasSum"`
	Vendored  bool     `json:"vendored"`
	Dirs      []string `json:"dirs"` // cmd, internal, pkg when present
}

type GoWorkspaceInfo struct {
	Root     string   `json:"root"`
	File     string   `json:"file"`
	Use      []string `json:"use"`
	Go       string   `json:"go,omitempty"`
	Vendored bool     `json:"vendored"`
}

type GoToolStatus struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Path        string `json:"path"`
	Version     string `json:"version"`
	Installed   bool   `json:"installed"`
	Required    bool   `json:"required"`
	Functional  bool   `json:"functional"`
	Error       string `json:"error,omitempty"`
	Installable bool   `json:"installable"`
	InstallHint string `json:"installHint,omitempty"`
}

type GoStdlibInfo struct {
	GOROOT    string `json:"goroot"`
	SrcDir    string `json:"srcDir"`
	DocDir    string `json:"docDir"`
	Version   string `json:"version"`
	Available bool   `json:"available"`
	Error     string `json:"error,omitempty"`
}

type GoEnvironment struct {
	Installations []GoInstallation `json:"installations"`
	Selected      *GoInstallation  `json:"selected"`
	Config        GoConfig         `json:"config"`
	GOROOT        string           `json:"goroot"`
	GOPATH        string           `json:"gopath"`
	GOBIN         string           `json:"gobin"`
	GOMOD         string           `json:"gomod"`
	GOWORK        string           `json:"gowork"`
	GOOS          string           `json:"goos"`
	GOARCH        string           `json:"goarch"`
	CGOEnabled    bool             `json:"cgoEnabled"`
	Module        *GoModuleInfo    `json:"module,omitempty"`
	Workspace     *GoWorkspaceInfo `json:"workspace,omitempty"`
	Vendor        bool             `json:"vendor"`
	Tools         []GoToolStatus   `json:"tools"`
	Stdlib        GoStdlibInfo     `json:"stdlib"`
	Error         string           `json:"error,omitempty"`
}

type GoReleaseInfo struct {
	Version   string `json:"version"` // "1.24.4"
	Stable    bool   `json:"stable"`
	Installed bool   `json:"installed"`
	Selected  bool   `json:"selected"`
	Current   bool   `json:"current"` // selected system installation version
}

var (
	goCfgMu sync.Mutex
	goCache struct {
		mu   sync.Mutex
		key  string
		when time.Time
		env  GoEnvironment
	}
)

const (
	goConfigDirName    = "MervCode"
	goToolGopls        = "gopls"
	goToolGoimports    = "goimports"
	goToolStaticcheck  = "staticcheck"
	goToolGolangciLint = "golangci-lint"
	goToolDlv          = "dlv"
	goToolGofmt        = "gofmt"
)

func goConfigPath() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, goConfigDirName, "go.json"), nil
}

func loadGoConfig() GoConfig {
	path, err := goConfigPath()
	if err != nil {
		return GoConfig{}
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return GoConfig{}
	}
	var cfg GoConfig
	if err := json.Unmarshal(data, &cfg); err != nil {
		return GoConfig{}
	}
	cfg.GoPath = strings.TrimSpace(cfg.GoPath)
	cfg.ManagedVersion = strings.TrimPrefix(strings.TrimSpace(cfg.ManagedVersion), "go")
	cfg.ManagedRoot = strings.TrimSpace(cfg.ManagedRoot)
	cfg.Formatter = normalizeGoFormatter(cfg.Formatter)
	cfg.Linter = normalizeGoLinter(cfg.Linter)
	cfg.GoplsPath = strings.TrimSpace(cfg.GoplsPath)
	cfg.DlvPath = strings.TrimSpace(cfg.DlvPath)
	return cfg
}

func saveGoConfig(cfg GoConfig) error {
	path, err := goConfigPath()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func normalizeGoFormatter(value string) string {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "goimports":
		return "goimports"
	default:
		return "gofmt"
	}
}

func normalizeGoLinter(value string) string {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "none", "off", "disabled":
		return "none"
	case "staticcheck":
		return "staticcheck"
	case "golangci-lint", "golangci", "":
		return "golangci-lint"
	default:
		return "golangci-lint"
	}
}

func invalidateGoCache() {
	goCache.mu.Lock()
	goCache.key = ""
	goCache.when = time.Time{}
	goCache.env = GoEnvironment{}
	goCache.mu.Unlock()
}

// GoEnvironment returns the full detected Go environment for projectRoot (may
// be empty). Results are cached briefly because this probes several binaries;
// the cache is invalidated on config/install changes and after project actions.
func (a *App) GoEnvironment(projectRoot string) GoEnvironment {
	return cachedGoEnvironment(loadGoConfig(), projectRoot)
}

// cachedGoEnvironment shares the short-lived detection cache between the UI
// entry point, the editor toolchain check, and selectedGoInstallation, so
// opening a Go file does not re-execute `go env` and every tool probe.
func cachedGoEnvironment(cfg GoConfig, projectRoot string) GoEnvironment {
	key := goEnvironmentCacheKey(cfg, projectRoot)
	goCache.mu.Lock()
	if goCache.key == key && time.Since(goCache.when) < 8*time.Second {
		env := goCache.env
		goCache.mu.Unlock()
		return env
	}
	goCache.mu.Unlock()

	env := buildGoEnvironment(cfg, projectRoot)

	goCache.mu.Lock()
	goCache.key = key
	goCache.when = time.Now()
	goCache.env = env
	goCache.mu.Unlock()
	return env
}

func goEnvironmentCacheKey(cfg GoConfig, root string) string {
	return cfg.GoPath + "\x00" + cfg.ManagedVersion + "\x00" + cfg.ManagedRoot + "\x00" + cfg.Formatter + "\x00" + cfg.Linter + "\x00" + cfg.GoplsPath + "\x00" + cfg.DlvPath + "\x00" + root
}

// GoSetConfig validates and persists Go configuration. Empty overrides clear
// the override and fall back to detection.
func (a *App) GoSetConfig(cfg GoConfig) (GoEnvironment, error) {
	goCfgMu.Lock()
	defer goCfgMu.Unlock()

	cfg.GoPath = strings.TrimSpace(cfg.GoPath)
	cfg.ManagedVersion = strings.TrimPrefix(strings.TrimSpace(cfg.ManagedVersion), "go")
	cfg.GoplsPath = strings.TrimSpace(cfg.GoplsPath)
	cfg.DlvPath = strings.TrimSpace(cfg.DlvPath)
	cfg.Formatter = normalizeGoFormatter(cfg.Formatter)
	cfg.Linter = normalizeGoLinter(cfg.Linter)

	if cfg.GoPath != "" {
		if _, _, err := normalizeGoBinary(cfg.GoPath); err != nil {
			return GoEnvironment{}, err
		}
	}
	if cfg.GoplsPath != "" {
		if info, err := os.Stat(cfg.GoplsPath); err != nil || info.IsDir() {
			return GoEnvironment{}, fmt.Errorf("gopls path is not an executable file: %s", cfg.GoplsPath)
		}
	}
	if cfg.DlvPath != "" {
		if info, err := os.Stat(cfg.DlvPath); err != nil || info.IsDir() {
			return GoEnvironment{}, fmt.Errorf("dlv path is not an executable file: %s", cfg.DlvPath)
		}
	}
	if cfg.ManagedVersion != "" {
		if _, err := goInstallationForManagedVersion(cfg.ManagedVersion); err != nil {
			return GoEnvironment{}, err
		}
	}
	if err := saveGoConfig(cfg); err != nil {
		return GoEnvironment{}, err
	}
	invalidateGoCache()
	return a.GoEnvironment(""), nil
}

// GoSelect changes which Go installation is selected. `value` is either a
// managed version (e.g. "1.24.4"), a go executable path, or a GOROOT.
func (a *App) GoSelect(value string) (GoEnvironment, error) {
	value = strings.TrimSpace(value)
	cfg := loadGoConfig()
	if value == "" {
		cfg.GoPath = ""
		cfg.ManagedVersion = ""
	} else if path, root, err := normalizeGoBinary(value); err == nil {
		cfg.GoPath = path
		cfg.ManagedVersion = ""
		_ = root
	} else {
		version := strings.TrimPrefix(value, "go")
		if _, err := goInstallationForManagedVersion(version); err != nil {
			return GoEnvironment{}, fmt.Errorf("%q is neither a Go executable, GOROOT, nor an installed managed version: %w", value, err)
		}
		cfg.ManagedVersion = version
		cfg.GoPath = ""
	}
	return a.GoSetConfig(cfg)
}

// normalizeGoBinary accepts a go executable path or an installation root and
// returns (executable, GOROOT, error).
func normalizeGoBinary(value string) (string, string, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return "", "", errors.New("empty Go path")
	}
	info, err := os.Stat(value)
	if err != nil {
		return "", "", fmt.Errorf("Go path does not exist: %s", value)
	}
	exe := goExecutableName()
	if !info.IsDir() {
		if filepath.Base(value) == exe || filepath.Base(value) == "go" {
			return filepath.Clean(value), filepath.Dir(filepath.Dir(value)), nil
		}
		return "", "", fmt.Errorf("not a Go executable: %s", value)
	}

	// A Go installation root: <root>/bin/go or <root>/go/bin/go.
	candidates := []string{
		filepath.Join(value, "bin", exe),
		filepath.Join(value, "go", "bin", exe),
	}
	for _, candidate := range candidates {
		if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
			root := filepath.Dir(filepath.Dir(candidate))
			return filepath.Clean(candidate), root, nil
		}
	}
	return "", "", fmt.Errorf("%s does not contain bin/%s", value, exe)
}

func goExecutableName() string {
	if runtime.GOOS == "windows" {
		return "go.exe"
	}
	return "go"
}

func goToolExecutableName(name string) string {
	if runtime.GOOS == "windows" {
		return name + ".exe"
	}
	return name
}

// discoverGoInstallations probes each candidate with the real binary. Bad
// configured paths are still returned (with Functional=false) so the UI can
// explain a misconfiguration instead of silently pretending Go is absent.
func discoverGoInstallations(cfg GoConfig) []GoInstallation {
	type candidate struct {
		path    string
		source  string
		managed bool
	}
	var candidates []candidate
	seenPath := map[string]bool{}
	add := func(path, source string, managed bool) {
		if strings.TrimSpace(path) == "" {
			return
		}
		clean := filepath.Clean(path)
		key := strings.ToLower(clean)
		if seenPath[key] {
			return
		}
		// Only a user-configured path is allowed to be reported while missing
		// (so the UI can explain a misconfiguration). Standard-location probes
		// that do not exist are not installations and must not be listed.
		if source != "configured" {
			if info, err := os.Stat(clean); err != nil || info.IsDir() {
				return
			}
		}
		seenPath[key] = true
		candidates = append(candidates, candidate{path: clean, source: source, managed: managed})
	}

	if cfg.GoPath != "" {
		path, _, err := normalizeGoBinary(cfg.GoPath)
		if err != nil {
			// Preserve a configured-but-broken path so the UI can show why.
			add(cfg.GoPath, "configured", false)
		} else {
			add(path, "configured", false)
		}
	}

	for _, version := range managedGoVersions() {
		if dir, err := managedGoVersionDir(version); err == nil {
			add(filepath.Join(dir, "go", "bin", goExecutableName()), "managed", true)
		}
	}

	if p, err := exec.LookPath(goExecutableName()); err == nil {
		add(p, "PATH", false)
	}
	if goroot := os.Getenv("GOROOT"); goroot != "" {
		add(filepath.Join(goroot, "bin", goExecutableName()), "GOROOT", false)
	}

	home, _ := os.UserHomeDir()
	switch runtime.GOOS {
	case "windows":
		roots := []string{
			`C:\Program Files\Go`,
			`C:\Program Files (x86)\Go`,
		}
		if local := os.Getenv("LOCALAPPDATA"); local != "" {
			roots = append(roots, filepath.Join(local, "Programs", "Go"))
		}
		for _, root := range roots {
			add(filepath.Join(root, "bin", goExecutableName()), "standard", false)
		}
		for _, pattern := range []string{
			filepath.Join(home, "sdk", "go*", "bin", goExecutableName()),
			filepath.Join(home, "go", "bin", goExecutableName()),
		} {
			for _, p := range globPaths(pattern) {
				add(p, "standard", false)
			}
		}
	case "darwin":
		for _, p := range []string{
			"/usr/local/go/bin/go",
			"/opt/homebrew/bin/go",
			"/usr/local/bin/go",
		} {
			add(p, "standard", false)
		}
		for _, pattern := range []string{
			"/opt/homebrew/Cellar/go/*/bin/go",
			"/usr/local/Cellar/go/*/bin/go",
			filepath.Join(home, "sdk", "go*", "bin", "go"),
			filepath.Join(home, "go", "bin", "go"),
		} {
			for _, p := range globPaths(pattern) {
				add(p, "standard", false)
			}
		}
	default:
		for _, p := range []string{
			"/usr/local/go/bin/go",
			"/usr/lib/go/bin/go",
			"/opt/go/bin/go",
		} {
			add(p, "standard", false)
		}
		for _, pattern := range []string{
			"/usr/lib/go-*/bin/go",
			"/usr/lib64/go-*/bin/go",
			"/usr/local/go*/bin/go",
			filepath.Join(home, "sdk", "go*", "bin", "go"),
			filepath.Join(home, "go", "bin", "go"),
			filepath.Join(home, ".local", "share", "mise", "installs", "go", "*", "bin", "go"),
			filepath.Join(home, ".asdf", "installs", "go", "*", "bin", "go"),
		} {
			for _, p := range globPaths(pattern) {
				add(p, "standard", false)
			}
		}
	}

	var out []GoInstallation
	seenRoot := map[string]bool{}
	for _, candidate := range candidates {
		install := inspectGoInstallation(candidate.path, candidate.source, candidate.managed)
		if install == nil {
			continue
		}
		key := strings.ToLower(install.Root)
		if key == "" {
			key = strings.ToLower(install.Path)
		}
		if seenRoot[key] {
			continue
		}
		seenRoot[key] = true
		out = append(out, *install)
	}

	// Prefer the explicitly selected installation, then functional ones,
	// newest version first. Source priority keeps PATH/configured ahead of a
	// random standard-location copy when both are usable.
	sourceRank := func(s string) int {
		switch s {
		case "configured":
			return 0
		case "managed":
			return 1
		case "PATH":
			return 2
		case "GOROOT":
			return 3
		default:
			return 4
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Functional != out[j].Functional {
			return out[i].Functional
		}
		if selectedGoSourceRank(cfg, out[i]) != selectedGoSourceRank(cfg, out[j]) {
			return selectedGoSourceRank(cfg, out[i]) < selectedGoSourceRank(cfg, out[j])
		}
		if sourceRank(out[i].Source) != sourceRank(out[j].Source) {
			return sourceRank(out[i].Source) < sourceRank(out[j].Source)
		}
		if compareGoVersions(out[i].Version, out[j].Version) != 0 {
			return compareGoVersions(out[i].Version, out[j].Version) > 0
		}
		return out[i].Path < out[j].Path
	})
	return out
}

func selectedGoSourceRank(cfg GoConfig, install GoInstallation) int {
	if cfg.GoPath != "" {
		if path, root, err := normalizeGoBinary(cfg.GoPath); err == nil {
			if samePath(path, install.Path) || (root != "" && samePath(root, install.Root)) {
				return 0
			}
		}
	}
	if cfg.ManagedVersion != "" && install.Managed && install.Version == cfg.ManagedVersion {
		return 0
	}
	return 1
}

func inspectGoInstallation(path, source string, managed bool) *GoInstallation {
	clean := filepath.Clean(path)
	info, err := os.Stat(clean)
	if err != nil || info.IsDir() {
		return &GoInstallation{
			Path:    clean,
			Source:  source,
			Managed: managed,
			Error:   "go executable not found",
		}
	}

	install := &GoInstallation{
		Path:    clean,
		Source:  source,
		Managed: managed,
	}

	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	out, err := runGoProbe(ctx, clean, "", "env", "-json",
		"GOROOT", "GOPATH", "GOBIN", "GOMOD", "GOWORK", "GOOS", "GOARCH", "CGO_ENABLED", "GOVERSION")
	if err != nil {
		// Fall back to `go version` so we can still show a version for a
		// binary whose environment probe failed (e.g. a broken GOROOT).
		if v, verr := goBinaryVersion(clean); verr == nil {
			install.Version = v
			install.GoVersion = "go" + v
		}
		install.Error = err.Error()
		return install
	}
	var env struct {
		GOROOT     string `json:"GOROOT"`
		GOPATH     string `json:"GOPATH"`
		GOBIN      string `json:"GOBIN"`
		GOMOD      string `json:"GOMOD"`
		GOWORK     string `json:"GOWORK"`
		GOOS       string `json:"GOOS"`
		GOARCH     string `json:"GOARCH"`
		CGOEnabled string `json:"CGO_ENABLED"`
		GOVERSION  string `json:"GOVERSION"`
	}
	if err := json.Unmarshal(out, &env); err != nil {
		install.Error = fmt.Sprintf("parse go env: %v", err)
		return install
	}
	if env.GOROOT == "" {
		install.Error = "go env reported an empty GOROOT"
		return install
	}
	install.Root = filepath.Clean(env.GOROOT)
	install.OS = env.GOOS
	install.Arch = env.GOARCH
	install.GoVersion = env.GOVERSION
	install.Version = strings.TrimPrefix(env.GOVERSION, "go")
	install.Functional = install.Version != "" && dirExists(filepath.Join(install.Root, "src"))
	if !install.Functional && install.Error == "" {
		install.Error = "GOROOT has no src directory (incomplete installation)"
	}
	return install
}

func goBinaryVersion(path string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, path, "version")
	cmd.Env = mergeEnv(os.Environ(), []string{"GOTOOLCHAIN=local"})
	out, err := cmd.CombinedOutput()
	if err != nil {
		return "", fmt.Errorf("%v: %s", err, strings.TrimSpace(string(out)))
	}
	fields := strings.Fields(string(out))
	for _, field := range fields {
		if strings.HasPrefix(field, "go1.") || strings.HasPrefix(field, "go1") {
			return strings.TrimPrefix(field, "go"), nil
		}
	}
	return "", fmt.Errorf("unrecognized go version output: %s", strings.TrimSpace(string(out)))
}

func runGoProbe(ctx context.Context, goBinary, dir string, args ...string) ([]byte, error) {
	cmd := exec.CommandContext(ctx, goBinary, args...)
	if dir != "" {
		cmd.Dir = dir
	}
	cmd.Env = mergeEnv(os.Environ(), []string{"GOTOOLCHAIN=local"})
	out, err := cmd.CombinedOutput()
	if err != nil {
		return out, fmt.Errorf("%s %s: %w: %s", goBinary, strings.Join(args, " "), err, strings.TrimSpace(string(out)))
	}
	return out, nil
}

type goProbedEnv struct {
	GOROOT     string `json:"GOROOT"`
	GOPATH     string `json:"GOPATH"`
	GOBIN      string `json:"GOBIN"`
	GOMOD      string `json:"GOMOD"`
	GOWORK     string `json:"GOWORK"`
	GOOS       string `json:"GOOS"`
	GOARCH     string `json:"GOARCH"`
	CGOEnabled string `json:"CGO_ENABLED"`
	GOVERSION  string `json:"GOVERSION"`
}

func probeGoEnv(install GoInstallation, projectRoot string) (goProbedEnv, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	dir := projectRoot
	if dir != "" {
		if info, err := os.Stat(dir); err != nil || !info.IsDir() {
			dir = ""
		}
	}
	out, err := runGoProbe(ctx, install.Path, dir, "env", "-json",
		"GOROOT", "GOPATH", "GOBIN", "GOMOD", "GOWORK", "GOOS", "GOARCH", "CGO_ENABLED", "GOVERSION")
	if err != nil {
		return goProbedEnv{}, err
	}
	var env goProbedEnv
	if err := json.Unmarshal(out, &env); err != nil {
		return goProbedEnv{}, err
	}
	return env, nil
}

func buildGoEnvironment(cfg GoConfig, projectRoot string) GoEnvironment {
	env := GoEnvironment{Config: cfg, Tools: []GoToolStatus{}}
	env.Installations = discoverGoInstallations(cfg)
	for i := range env.Installations {
		if env.Installations[i].Functional {
			env.Selected = &env.Installations[i]
			break
		}
	}
	if env.Selected == nil {
		env.Error = "no functional Go installation found. Install Go from https://go.dev/dl/ or use MervCode's managed Go installer."
		return env
	}

	// A configured path that was valid when saved can disappear (uninstalled,
	// moved drive). Make that visible instead of silently using a fallback.
	if cfg.GoPath != "" {
		if _, _, err := normalizeGoBinary(cfg.GoPath); err != nil {
			env.Error = fmt.Sprintf("Configured Go path %q is not usable (%v); using %s instead.", cfg.GoPath, err, env.Selected.Path)
		}
	}

	probe, err := probeGoEnv(*env.Selected, projectRoot)
	if err != nil {
		env.Error = err.Error()
		return env
	}
	env.GOROOT = probe.GOROOT
	env.GOPATH = probe.GOPATH
	env.GOBIN = probe.GOBIN
	env.GOMOD = normalizeGoSpecialPath(probe.GOMOD)
	env.GOWORK = normalizeGoSpecialPath(probe.GOWORK)
	env.GOOS = probe.GOOS
	env.GOARCH = probe.GOARCH
	env.CGOEnabled = probe.CGOEnabled == "1"
	env.Stdlib = inspectGoStdlib(*env.Selected)
	env.Tools = goToolStatuses(cfg, *env.Selected, probe.GOBIN, probe.GOPATH)

	root := projectRoot
	if root == "" && env.GOMOD != "" {
		root = filepath.Dir(env.GOMOD)
	}
	if root != "" {
		if mod := inspectGoModule(root); mod != nil {
			env.Module = mod
			env.Vendor = mod.Vendored
		}
		if ws := inspectGoWorkspace(root); ws != nil {
			env.Workspace = ws
			if ws.Vendored {
				env.Vendor = true
			}
		}
	}
	return env
}

func normalizeGoSpecialPath(value string) string {
	value = strings.TrimSpace(value)
	if value == "" || value == "off" || value == os.DevNull || strings.EqualFold(value, "NUL") {
		return ""
	}
	return value
}

func inspectGoStdlib(install GoInstallation) GoStdlibInfo {
	info := GoStdlibInfo{GOROOT: install.Root, Version: install.Version}
	if install.Root == "" {
		info.Error = "GOROOT is not known"
		return info
	}
	info.SrcDir = filepath.Join(install.Root, "src")
	info.DocDir = filepath.Join(install.Root, "doc")
	info.Available = dirExists(info.SrcDir) && fileExists(filepath.Join(info.SrcDir, "fmt", "print.go"))
	if !info.Available {
		info.Error = "standard library source was not found under GOROOT/src"
	}
	return info
}

func inspectGoModule(root string) *GoModuleInfo {
	root = filepath.Clean(root)
	modPath := filepath.Join(root, "go.mod")
	data, err := os.ReadFile(modPath)
	if err != nil {
		return nil
	}
	mod := &GoModuleInfo{Root: root, HasSum: fileExists(filepath.Join(root, "go.sum")), Vendored: dirExists(filepath.Join(root, "vendor"))}
	for _, line := range strings.Split(string(data), "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "module ") {
			mod.Path = strings.TrimSpace(strings.TrimPrefix(line, "module "))
		} else if strings.HasPrefix(line, "go ") {
			mod.GoVersion = strings.TrimSpace(strings.TrimPrefix(line, "go "))
		} else if strings.HasPrefix(line, "toolchain ") {
			mod.Toolchain = strings.TrimSpace(strings.TrimPrefix(line, "toolchain "))
		}
	}
	for _, dir := range []string{"cmd", "internal", "pkg"} {
		if dirExists(filepath.Join(root, dir)) {
			mod.Dirs = append(mod.Dirs, dir)
		}
	}
	return mod
}

func inspectGoWorkspace(root string) *GoWorkspaceInfo {
	root = filepath.Clean(root)
	workPath := filepath.Join(root, "go.work")
	data, err := os.ReadFile(workPath)
	if err != nil {
		return nil
	}
	ws := &GoWorkspaceInfo{Root: root, File: workPath, Vendored: dirExists(filepath.Join(root, "vendor"))}
	for _, line := range strings.Split(string(data), "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "go ") {
			ws.Go = strings.TrimSpace(strings.TrimPrefix(line, "go "))
		} else if strings.HasPrefix(line, "use ") {
			value := strings.TrimSpace(strings.TrimPrefix(line, "use "))
			value = strings.TrimSuffix(strings.TrimPrefix(value, "("), ")")
			value = strings.Trim(value, `"`)
			for _, part := range strings.Fields(value) {
				if part != "" && part != "(" && part != ")" {
					ws.Use = append(ws.Use, part)
				}
			}
		}
	}
	return ws
}

// goToolStatuses resolves every Go tool status from the selected installation.
// The versions are probed, not assumed: a stale binary is reported as
// installed but not functional instead of being silently trusted.
func goToolStatuses(cfg GoConfig, install GoInstallation, gobin, gopath string) []GoToolStatus {
	type spec struct {
		id          string
		name        string
		pkg         string
		required    bool
		installable bool
		hint        string
	}
	specs := []spec{
		{id: goToolGopls, name: "gopls (Go language server)", pkg: "golang.org/x/tools/gopls@latest", required: true, installable: true},
		{id: goToolGofmt, name: "gofmt", required: true, installable: false, hint: "gofmt ships with Go. Reinstall Go if it is missing."},
		{id: goToolGoimports, name: "goimports", pkg: "golang.org/x/tools/cmd/goimports@latest", required: false, installable: true},
		{id: goToolStaticcheck, name: "staticcheck", pkg: "honnef.co/go/tools/cmd/staticcheck@latest", required: false, installable: true},
		{id: goToolGolangciLint, name: "golangci-lint", pkg: "github.com/golangci/golangci-lint/cmd/golangci-lint@latest", required: false, installable: true},
		{id: goToolDlv, name: "Delve (dlv)", pkg: "github.com/go-delve/delve/cmd/dlv@latest", required: false, installable: true},
	}
	out := make([]GoToolStatus, 0, len(specs))
	for _, s := range specs {
		tool := GoToolStatus{ID: s.id, Name: s.name, Required: s.required, Installable: s.installable, InstallHint: s.hint}
		path := resolveGoToolPathInDirs(cfg, install, goToolDirs(install, gobin, gopath), s.id)
		if path == "" {
			tool.Error = "not found"
			out = append(out, tool)
			continue
		}
		tool.Path = path
		version, err := goToolVersion(install, s.id, path)
		if err != nil {
			tool.Installed = true
			tool.Error = err.Error()
			tool.InstallHint = "The binary exists but did not run correctly. Reinstall it from the Go panel."
			out = append(out, tool)
			continue
		}
		tool.Installed = true
		tool.Functional = true
		tool.Version = version
		out = append(out, tool)
	}
	return out
}

func resolveGoToolPath(cfg GoConfig, install GoInstallation, id string) string {
	return resolveGoToolPathInDirs(cfg, install, goToolDirs(install, "", ""), id)
}

func resolveGoToolPathInDirs(cfg GoConfig, install GoInstallation, dirs []string, id string) string {
	switch id {
	case goToolGopls:
		if cfg.GoplsPath != "" {
			return cfg.GoplsPath
		}
	case goToolDlv:
		if cfg.DlvPath != "" {
			return cfg.DlvPath
		}
	}

	name := goToolExecutableName(id)
	if id == goToolGofmt {
		candidates := []string{filepath.Join(install.Root, "bin", name)}
		if path := findExecutableInDirs(name, candidates); path != "" {
			return path
		}
	}
	if path := findExecutableInDirs(name, dirs); path != "" {
		return path
	}
	if path, err := exec.LookPath(name); err == nil {
		return path
	}
	return ""
}

func goToolDirs(install GoInstallation, gobin, gopath string) []string {
	var dirs []string
	if dir := managedGoToolsDir(install.Version); dir != "" {
		dirs = append(dirs, dir)
	}
	if gobin != "" {
		dirs = append(dirs, gobin)
	}
	if gopath != "" {
		for _, part := range filepath.SplitList(gopath) {
			if part != "" {
				dirs = append(dirs, filepath.Join(part, "bin"))
			}
		}
	}
	if home, err := os.UserHomeDir(); err == nil {
		dirs = append(dirs, filepath.Join(home, "go", "bin"))
	}
	return dirs
}

func findExecutableInDirs(name string, dirs []string) string {
	for _, dir := range dirs {
		if dir == "" {
			continue
		}
		p := filepath.Join(dir, name)
		if info, err := os.Stat(p); err == nil && !info.IsDir() {
			return p
		}
	}
	return ""
}

func goToolVersion(install GoInstallation, id, path string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	args := []string{}
	switch id {
	case goToolGopls:
		args = []string{"version"}
	case goToolGofmt:
		return install.Version, nil
	case goToolGoimports:
		return goModuleVersionFromBinary(install, path)
	case goToolStaticcheck:
		args = []string{"-version"}
	case goToolGolangciLint:
		args = []string{"version"}
	case goToolDlv:
		args = []string{"version"}
	default:
		args = []string{"--version"}
	}
	cmd := exec.CommandContext(ctx, path, args...)
	cmd.Env = goToolEnv(install, "")
	out, err := cmd.CombinedOutput()
	if err != nil && len(strings.TrimSpace(string(out))) == 0 {
		return "", fmt.Errorf("%v", err)
	}
	text := strings.TrimSpace(string(out))
	if id == goToolDlv {
		for _, line := range strings.Split(text, "\n") {
			if strings.Contains(strings.ToLower(line), "version") {
				if parts := strings.SplitN(line, ":", 2); len(parts) == 2 {
					return strings.TrimSpace(parts[1]), nil
				}
			}
		}
	}
	token := firstVersionToken(text)
	if token == "" {
		return "", fmt.Errorf("could not parse version from: %s", truncateForError(text, 200))
	}
	return token, nil
}

func goModuleVersionFromBinary(install GoInstallation, path string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, install.Path, "version", "-m", path)
	cmd.Env = goToolEnv(install, "")
	out, err := cmd.CombinedOutput()
	text := string(out)
	if err != nil && text == "" {
		return "", err
	}
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "mod\t") || strings.HasPrefix(line, "dep\t") {
			fields := strings.Fields(line)
			if len(fields) >= 3 && strings.Contains(fields[1], "golang.org/x/tools") {
				return fields[2], nil
			}
		}
	}
	// goimports historically has no version flag; report the Go toolchain
	// version as a useful fallback.
	return install.Version, nil
}

func firstVersionToken(text string) string {
	for _, field := range strings.Fields(text) {
		field = strings.Trim(field, "(),;:")
		if field == "" {
			continue
		}
		if strings.HasPrefix(field, "v") && len(field) > 1 && field[1] >= '0' && field[1] <= '9' {
			return field
		}
		if len(field) >= 2 && field[0] >= '0' && field[0] <= '9' && strings.ContainsAny(field, ".-") {
			return field
		}
	}
	return ""
}

func goToolEnv(install GoInstallation, extra ...string) []string {
	env := []string{
		"GOROOT=" + install.Root,
		"GOTOOLCHAIN=local",
		"GO111MODULE=on",
		"PATH=" + filepath.Join(install.Root, "bin") + string(os.PathListSeparator) + os.Getenv("PATH"),
	}
	env = append(env, extra...)
	return env
}

func truncateForError(value string, max int) string {
	value = strings.TrimSpace(value)
	if len(value) <= max {
		return value
	}
	return value[:max] + "…"
}

func compareGoVersions(a, b string) int {
	as := versionParts(a)
	bs := versionParts(b)
	for i := 0; i < len(as) || i < len(bs); i++ {
		var av, bv int
		if i < len(as) {
			av = as[i]
		}
		if i < len(bs) {
			bv = bs[i]
		}
		if av != bv {
			if av < bv {
				return -1
			}
			return 1
		}
	}
	return 0
}

func versionParts(value string) []int {
	value = strings.TrimPrefix(strings.TrimSpace(value), "go")
	var out []int
	for _, part := range strings.Split(value, ".") {
		n := 0
		for _, r := range part {
			if r < '0' || r > '9' {
				break
			}
			n = n*10 + int(r-'0')
		}
		out = append(out, n)
	}
	return out
}

func globPaths(pattern string) []string {
	matches, err := filepath.Glob(pattern)
	if err != nil {
		return nil
	}
	sort.Strings(matches)
	return matches
}

func samePath(a, b string) bool {
	if a == "" || b == "" {
		return false
	}
	ca, errA := filepath.Abs(a)
	cb, errB := filepath.Abs(b)
	if errA != nil || errB != nil {
		return strings.EqualFold(filepath.Clean(a), filepath.Clean(b))
	}
	if resolved, err := filepath.EvalSymlinks(ca); err == nil {
		ca = resolved
	}
	if resolved, err := filepath.EvalSymlinks(cb); err == nil {
		cb = resolved
	}
	if runtime.GOOS == "windows" {
		return strings.EqualFold(ca, cb)
	}
	return ca == cb
}

func dirExists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.IsDir()
}

func selectedGoInstallation() (*GoInstallation, error) {
	cfg := loadGoConfig()
	env := cachedGoEnvironment(cfg, "")
	if env.Selected == nil {
		if env.Error != "" {
			return nil, errors.New(env.Error)
		}
		return nil, errors.New("no functional Go installation found")
	}
	return env.Selected, nil
}
