package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"

	wailsRuntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

// ============================================================================
// First-class Rust toolchain support.
//
// Mirrors the existing Go/Java/Kotlin/C++ environment models:
//   - a small persisted config (MervCode/rust.json)
//   - detection by executing real binaries, never by assuming a path exists
//   - tool statuses that distinguish "binary exists" from "actually works"
//     (rustup installs a rust-analyzer shim even when the component is missing)
//   - official management only through a functional rustup on this machine
// ============================================================================

// RustConfig is the persisted Rust configuration. Empty path values mean
// auto-detect from PATH and Cargo's standard bin directories.
type RustConfig struct {
	RustcPath      string   `json:"rustcPath"`
	CargoPath      string   `json:"cargoPath"`
	RustupPath     string   `json:"rustupPath"`
	AnalyzerPath   string   `json:"analyzerPath"`
	RustfmtPath    string   `json:"rustfmtPath"`
	DefaultProfile string   `json:"defaultProfile"` // "debug" | "release"
	Target         string   `json:"target"`
	Toolchain      string   `json:"toolchain"`
	Offline        bool     `json:"offline"`
	Locked         bool     `json:"locked"`
	Features       []string `json:"features,omitempty"`
	AllFeatures    bool     `json:"allFeatures,omitempty"`
}

type RustInstallation struct {
	Path         string `json:"path"`
	Root         string `json:"root,omitempty"`
	Version      string `json:"version"`
	CargoPath    string `json:"cargoPath,omitempty"`
	RustupPath   string `json:"rustupPath,omitempty"`
	AnalyzerPath string `json:"analyzerPath,omitempty"`
	RustfmtPath  string `json:"rustfmtPath,omitempty"`
	Source       string `json:"source,omitempty"`
	Functional   bool   `json:"functional"`
	Error        string `json:"error,omitempty"`
}

type RustToolStatus struct {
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

type RustEnvironment struct {
	Installations []RustInstallation `json:"installations"`
	Selected      *RustInstallation  `json:"selected"`
	Config        RustConfig         `json:"config"`
	Tools         []RustToolStatus   `json:"tools"`
	Project       *RustProjectInfo   `json:"project,omitempty"`
	Error         string             `json:"error,omitempty"`
}

var (
	rustCfgMu sync.Mutex
	rustCache struct {
		mu   sync.Mutex
		key  string
		when time.Time
		env  RustEnvironment
	}
)

const (
	rustConfigDirName = "MervCode"
	rustToolRustc     = "rustc"
	rustToolCargo     = "cargo"
	rustToolRustup    = "rustup"
	rustToolAnalyzer  = "rust-analyzer"
	rustToolRustfmt   = "rustfmt"
	rustToolClippy    = "clippy"
)

var (
	rustTargetRe    = regexp.MustCompile(`^[A-Za-z0-9_][A-Za-z0-9_.-]*$`)
	rustToolchainRe = regexp.MustCompile(`^[A-Za-z0-9_][A-Za-z0-9_.-]*$`)
	rustFeatureRe   = regexp.MustCompile(`^[A-Za-z0-9_][A-Za-z0-9_.+ -]*$`)
	rustPackageRe   = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_-]*$`)
)

func defaultRustConfig() RustConfig {
	return RustConfig{DefaultProfile: "debug"}
}

func rustConfigPath() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, rustConfigDirName, "rust.json"), nil
}

func normalizeRustProfile(value string) string {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "release":
		return "release"
	default:
		return "debug"
	}
}

func normalizeRustConfig(cfg RustConfig) RustConfig {
	cfg.RustcPath = strings.TrimSpace(cfg.RustcPath)
	cfg.CargoPath = strings.TrimSpace(cfg.CargoPath)
	cfg.RustupPath = strings.TrimSpace(cfg.RustupPath)
	cfg.AnalyzerPath = strings.TrimSpace(cfg.AnalyzerPath)
	cfg.RustfmtPath = strings.TrimSpace(cfg.RustfmtPath)
	cfg.DefaultProfile = normalizeRustProfile(cfg.DefaultProfile)
	cfg.Target = strings.TrimSpace(cfg.Target)
	cfg.Toolchain = strings.TrimSpace(cfg.Toolchain)
	features := make([]string, 0, len(cfg.Features))
	for _, feature := range cfg.Features {
		if feature = strings.TrimSpace(feature); feature != "" {
			features = append(features, feature)
		}
	}
	cfg.Features = features
	return cfg
}

func loadRustConfig() RustConfig {
	cfg := defaultRustConfig()
	path, err := rustConfigPath()
	if err != nil {
		return cfg
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return cfg
	}
	if err := json.Unmarshal(data, &cfg); err != nil {
		return defaultRustConfig()
	}
	return normalizeRustConfig(cfg)
}

func saveRustConfig(cfg RustConfig) error {
	path, err := rustConfigPath()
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

func invalidateRustCache() {
	rustCache.mu.Lock()
	rustCache.key = ""
	rustCache.when = time.Time{}
	rustCache.env = RustEnvironment{}
	rustCache.mu.Unlock()
}

func rustEnvironmentCacheKey(cfg RustConfig, root string) string {
	return strings.Join([]string{
		cfg.RustcPath, cfg.CargoPath, cfg.RustupPath, cfg.AnalyzerPath, cfg.RustfmtPath,
		cfg.DefaultProfile, cfg.Target, cfg.Toolchain,
		fmt.Sprintf("%t:%t:%t", cfg.Offline, cfg.Locked, cfg.AllFeatures),
		strings.Join(cfg.Features, ","), root,
	}, "\x00")
}

func cachedRustEnvironment(cfg RustConfig, projectRoot string) RustEnvironment {
	key := rustEnvironmentCacheKey(cfg, projectRoot)
	rustCache.mu.Lock()
	if rustCache.key == key && time.Since(rustCache.when) < 8*time.Second {
		env := rustCache.env
		rustCache.mu.Unlock()
		return env
	}
	rustCache.mu.Unlock()

	env := buildRustEnvironment(cfg, projectRoot)

	rustCache.mu.Lock()
	rustCache.key = key
	rustCache.when = time.Now()
	rustCache.env = env
	rustCache.mu.Unlock()
	return env
}

func (a *App) GetRustConfig() RustConfig {
	return loadRustConfig()
}

func validateRustConfig(cfg RustConfig) error {
	profile := strings.ToLower(strings.TrimSpace(cfg.DefaultProfile))
	if profile == "" {
		profile = "debug"
	}
	if profile != "debug" && profile != "release" {
		return fmt.Errorf("invalid default Rust profile %q: expected debug or release", cfg.DefaultProfile)
	}
	if cfg.Target != "" && !rustTargetRe.MatchString(cfg.Target) {
		return fmt.Errorf("invalid Rust target %q", cfg.Target)
	}
	if cfg.Toolchain != "" && !rustToolchainRe.MatchString(cfg.Toolchain) {
		return fmt.Errorf("invalid Rust toolchain %q", cfg.Toolchain)
	}
	for _, feature := range cfg.Features {
		feature = strings.TrimSpace(feature)
		if feature == "" {
			continue
		}
		if !rustFeatureRe.MatchString(feature) || strings.HasPrefix(feature, "-") {
			return fmt.Errorf("invalid Rust feature %q", feature)
		}
	}
	paths := []struct {
		label string
		value string
	}{
		{"rustc", cfg.RustcPath},
		{"cargo", cfg.CargoPath},
		{"rustup", cfg.RustupPath},
		{"rust-analyzer", cfg.AnalyzerPath},
		{"rustfmt", cfg.RustfmtPath},
	}
	for _, p := range paths {
		if p.value == "" {
			continue
		}
		info, err := os.Stat(p.value)
		if err != nil {
			return fmt.Errorf("configured %s path is not usable: %s (%v)", p.label, p.value, err)
		}
		if info.IsDir() {
			return fmt.Errorf("configured %s path is a directory, not an executable file: %s", p.label, p.value)
		}
		if !isExecutableFile(p.value) {
			return fmt.Errorf("configured %s path is not an executable file: %s", p.label, p.value)
		}
	}
	return nil
}

// SetRustConfig validates and persists Rust configuration, then returns the
// freshly detected environment.
func (a *App) SetRustConfig(cfg RustConfig) (RustEnvironment, error) {
	rustCfgMu.Lock()
	defer rustCfgMu.Unlock()

	cfg = normalizeRustConfig(cfg)
	if err := validateRustConfig(cfg); err != nil {
		return RustEnvironment{}, err
	}
	if err := saveRustConfig(cfg); err != nil {
		return RustEnvironment{}, err
	}
	invalidateRustCache()
	return a.RustEnvironment(""), nil
}

// RustEnvironment returns the detected Rust environment and, when projectRoot
// is supplied, read-only Cargo project information for that directory.
func (a *App) RustEnvironment(projectRoot string) RustEnvironment {
	return cachedRustEnvironment(loadRustConfig(), strings.TrimSpace(projectRoot))
}

func rustExecutableName(name string) string {
	if runtime.GOOS == "windows" && filepath.Ext(name) == "" {
		return name + ".exe"
	}
	return name
}

func rustCargoBinDirs() []string {
	var dirs []string
	seen := map[string]bool{}
	add := func(dir string) {
		dir = strings.TrimSpace(dir)
		if dir == "" {
			return
		}
		clean := filepath.Clean(dir)
		key := strings.ToLower(clean)
		if seen[key] {
			return
		}
		seen[key] = true
		dirs = append(dirs, clean)
	}
	if cargoHome := os.Getenv("CARGO_HOME"); cargoHome != "" {
		add(filepath.Join(cargoHome, "bin"))
	}
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		add(filepath.Join(home, ".cargo", "bin"))
	}
	add(filepath.Join("/usr", "local", "bin"))
	add(filepath.Join("/usr", "bin"))
	return dirs
}

func rustToolCandidates(name string) []string {
	exe := rustExecutableName(name)
	var candidates []string
	if path, err := exec.LookPath(name); err == nil {
		candidates = append(candidates, path)
	}
	for _, dir := range rustCargoBinDirs() {
		candidates = append(candidates, filepath.Join(dir, exe))
	}
	seen := map[string]bool{}
	out := make([]string, 0, len(candidates))
	for _, candidate := range candidates {
		clean := filepath.Clean(candidate)
		key := strings.ToLower(clean)
		if seen[key] {
			continue
		}
		seen[key] = true
		if isExecutableFile(clean) {
			out = append(out, clean)
		}
	}
	return out
}

// resolveRustToolBinary accepts an explicit override or finds the real
// executable. It only locates the binary; callers that need to know whether
// a rustup shim actually works must probe it (see probeRustTools).
func resolveRustToolBinary(name, override string) (string, error) {
	if override = strings.TrimSpace(override); override != "" {
		clean := filepath.Clean(override)
		if !isExecutableFile(clean) {
			return "", fmt.Errorf("configured %s path is not an executable file: %s", name, override)
		}
		return clean, nil
	}
	candidates := rustToolCandidates(name)
	if len(candidates) == 0 {
		return "", fmt.Errorf("%s was not found on PATH or in Cargo's bin directories", name)
	}
	return candidates[0], nil
}

func parseRustVersionOutput(output string) (string, error) {
	lines := strings.Split(strings.TrimSpace(output), "\n")
	if len(lines) == 0 {
		return "", fmt.Errorf("tool produced no version output")
	}
	first := strings.TrimSpace(lines[0])
	fields := strings.Fields(first)
	if len(fields) < 2 {
		return "", fmt.Errorf("unrecognized version output: %q", first)
	}
	for _, field := range fields[1:] {
		token := strings.Trim(field, ",;")
		if token != "" && token[0] >= '0' && token[0] <= '9' {
			return token, nil
		}
	}
	return "", fmt.Errorf("unrecognized version output: %q", first)
}

func probeRustTool(path string, args ...string) (version string, err error) {
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, path, args...)
	out, err := cmd.CombinedOutput()
	text := strings.TrimSpace(string(out))
	if err != nil {
		if text != "" {
			return "", fmt.Errorf("%s %s failed: %v: %s", filepath.Base(path), strings.Join(args, " "), err, text)
		}
		return "", fmt.Errorf("%s %s failed: %w", filepath.Base(path), strings.Join(args, " "), err)
	}
	if text == "" {
		return "", fmt.Errorf("%s %s produced no version output", filepath.Base(path), strings.Join(args, " "))
	}
	return parseRustVersionOutput(text)
}

func makeRustToolStatus(id, name string, path string, configured bool, required bool, fallbackHint string) RustToolStatus {
	status := RustToolStatus{
		ID:          id,
		Name:        name,
		Path:        path,
		Required:    required,
		InstallHint: fallbackHint,
	}
	if path == "" {
		status.Error = fmt.Sprintf("%s was not found", name)
		return status
	}
	if !isExecutableFile(path) {
		status.Installed = true
		status.Error = fmt.Sprintf("%s is not an executable file", path)
		return status
	}
	status.Installed = true
	_ = configured
	return status
}

// probeRustTools runs each tool's real --version entrypoint. A rustup shim
// exists on disk even when its component is missing, so "found a file" is
// never enough to mark rust-analyzer/rustfmt/clippy usable.
func probeRustTools(cfg RustConfig) []RustToolStatus {
	rustupHint := "Install Rust from https://rustup.rs/ (rustup), then run `rustup component add rust-analyzer rustfmt clippy`."
	clippyHint := "Run `rustup component add clippy` with a functional rustup."

	find := func(name, override string) (string, bool) {
		if override != "" {
			return filepath.Clean(override), true
		}
		if path, err := resolveRustToolBinary(name, ""); err == nil {
			return path, false
		}
		return "", false
	}

	probe := func(id, name, path string, configured bool, required bool, args []string, hint string) RustToolStatus {
		status := makeRustToolStatus(id, name, path, configured, required, hint)
		if !status.Installed {
			return status
		}
		version, err := probeRustTool(path, args...)
		if err != nil {
			status.Error = err.Error()
			return status
		}
		status.Version = version
		status.Functional = true
		return status
	}

	rustcPath, rustcConfigured := find(rustToolRustc, cfg.RustcPath)
	cargoPath, cargoConfigured := find(rustToolCargo, cfg.CargoPath)
	rustupPath, rustupConfigured := find(rustToolRustup, cfg.RustupPath)
	analyzerPath, analyzerConfigured := find(rustToolAnalyzer, cfg.AnalyzerPath)
	rustfmtPath, rustfmtConfigured := find(rustToolRustfmt, cfg.RustfmtPath)

	tools := []RustToolStatus{
		probe(rustToolRustc, "rustc", rustcPath, rustcConfigured, true, []string{"--version"}, rustupHint),
		probe(rustToolCargo, "cargo", cargoPath, cargoConfigured, true, []string{"--version"}, rustupHint),
		probe(rustToolAnalyzer, "rust-analyzer", analyzerPath, analyzerConfigured, true, []string{"--version"}, rustupHint),
		probe(rustToolRustfmt, "rustfmt", rustfmtPath, rustfmtConfigured, true, []string{"--version"}, rustupHint),
		probe(rustToolRustup, "rustup", rustupPath, rustupConfigured, false, []string{"--version"}, "Install rustup from https://rustup.rs/."),
	}

	// clippy is a cargo subcommand; only cargo's `clippy --version` proves the
	// component is installed for the active toolchain.
	clippy := RustToolStatus{
		ID:          rustToolClippy,
		Name:        "clippy",
		Required:    false,
		InstallHint: clippyHint,
	}
	if cargoPath != "" {
		clippy.Path = cargoPath
		clippy.Installed = isExecutableFile(cargoPath)
		if clippy.Installed {
			version, err := probeRustTool(cargoPath, "clippy", "--version")
			if err != nil {
				clippy.Error = err.Error()
			} else {
				clippy.Version = version
				clippy.Functional = true
			}
		}
	} else {
		clippy.Error = "cargo was not found"
	}
	tools = append(tools, clippy)

	// Installability is only promised when a functional rustup can add it.
	rustupFunctional := tools[4].Functional
	for i := range tools {
		switch tools[i].ID {
		case rustToolRustc, rustToolCargo:
			// Installing the compiler itself is documented via rustup.rs, not
			// attempted by the component installer.
			tools[i].Installable = false
		default:
			tools[i].Installable = rustupFunctional
		}
	}
	return tools
}

func rustToolByID(tools []RustToolStatus, id string) *RustToolStatus {
	for i := range tools {
		if tools[i].ID == id {
			return &tools[i]
		}
	}
	return nil
}

func buildRustEnvironment(cfg RustConfig, projectRoot string) RustEnvironment {
	env := RustEnvironment{
		Config:        cfg,
		Installations: []RustInstallation{},
		Tools:         probeRustTools(cfg),
	}

	rustc := rustToolByID(env.Tools, rustToolRustc)
	cargo := rustToolByID(env.Tools, rustToolCargo)
	rustup := rustToolByID(env.Tools, rustToolRustup)
	analyzer := rustToolByID(env.Tools, rustToolAnalyzer)
	rustfmt := rustToolByID(env.Tools, rustToolRustfmt)

	if rustc != nil && rustc.Path != "" {
		install := RustInstallation{
			Path:         rustc.Path,
			Root:         filepath.Dir(filepath.Dir(rustc.Path)),
			Version:      rustc.Version,
			AnalyzerPath: "",
			RustfmtPath:  "",
			Source:       "PATH",
			Functional:   rustc.Functional,
		}
		if cfg.RustcPath != "" || cfg.CargoPath != "" || cfg.AnalyzerPath != "" || cfg.RustfmtPath != "" || cfg.RustupPath != "" {
			install.Source = "configured"
		}
		if cargo != nil {
			install.CargoPath = cargo.Path
			install.Functional = install.Functional && cargo.Functional
			if !cargo.Functional && cargo.Error != "" {
				install.Error = cargo.Error
			}
		} else {
			install.Functional = false
			install.Error = "cargo was not found"
		}
		if rustup != nil && rustup.Path != "" {
			install.RustupPath = rustup.Path
		}
		if analyzer != nil && analyzer.Path != "" {
			install.AnalyzerPath = analyzer.Path
		}
		if rustfmt != nil && rustfmt.Path != "" {
			install.RustfmtPath = rustfmt.Path
		}
		if !install.Functional && install.Error == "" && !rustc.Functional {
			install.Error = rustc.Error
		}
		if !install.Functional && install.Error == "" {
			install.Error = "Rust toolchain executables exist but did not pass their version probes"
		}
		env.Installations = append(env.Installations, install)
		env.Selected = &env.Installations[0]
	}

	if env.Selected == nil {
		env.Error = "No Rust toolchain (rustc and cargo) was found. Install Rust with rustup from https://rustup.rs/, then reopen the project or set explicit tool paths in the Rust panel."
	} else if !env.Selected.Functional {
		env.Error = fmt.Sprintf("Rust toolchain at %s is not functional: %s. Install or repair Rust with rustup from https://rustup.rs/.", env.Selected.Path, env.Selected.Error)
	}

	if projectRoot != "" && dirExists(projectRoot) {
		info := inspectRustProject(projectRoot)
		env.Project = &info
	}
	return env
}

func selectedRustEnvironment() (RustEnvironment, error) {
	cfg := loadRustConfig()
	env := cachedRustEnvironment(cfg, "")
	if env.Selected == nil || !env.Selected.Functional {
		if env.Error != "" {
			return env, fmt.Errorf("%s", env.Error)
		}
		return env, fmt.Errorf("no functional Rust toolchain found")
	}
	return env, nil
}

func rustToolEnv(cfg RustConfig, install RustInstallation) []string {
	var env []string
	paths := []string{}
	addDir := func(path string) {
		if path == "" {
			return
		}
		dir := filepath.Dir(path)
		for _, existing := range paths {
			if samePath(existing, dir) {
				return
			}
		}
		paths = append(paths, dir)
	}
	addDir(install.Path)
	addDir(install.CargoPath)
	addDir(install.RustupPath)
	addDir(install.AnalyzerPath)
	addDir(install.RustfmtPath)
	if len(paths) > 0 {
		pathValue := strings.Join(paths, string(os.PathListSeparator))
		if inherited := os.Getenv("PATH"); inherited != "" {
			pathValue += string(os.PathListSeparator) + inherited
		}
		env = append(env, "PATH="+pathValue)
	}
	if cfg.Toolchain != "" {
		env = append(env, "RUSTUP_TOOLCHAIN="+cfg.Toolchain)
	}
	if cfg.Offline {
		env = append(env, "CARGO_NET_OFFLINE=true")
	}
	return env
}

// rustCheckStatus adapts the Rust environment to the generic ToolStatus
// contract. clippy and rustup are optional and never make ToolsInstalled
// false; a missing rust-analyzer shim component does.
func rustCheckStatus() (*ToolStatus, error) {
	cfg := loadRustConfig()
	env := cachedRustEnvironment(cfg, "")
	status := &ToolStatus{
		MissingTools:         []string{},
		OptionalMissingTools: []string{},
		LanguageBinary:       "rustc",
	}
	if env.Selected == nil || !env.Selected.Functional {
		status.LanguageInstalled = false
		status.InstallCommand = "https://rustup.rs/"
		status.InstallHint = "No functional Rust toolchain was found. Install Rust with rustup from https://rustup.rs/, or configure the rustc and cargo paths in the Rust panel."
		if env.Error != "" {
			status.InstallHint = env.Error
		}
		return status, nil
	}

	status.LanguageInstalled = true
	status.RuntimePath = env.Selected.Path
	status.RuntimeVersion = env.Selected.Version

	rustupStatus := rustToolByID(env.Tools, rustToolRustup)
	rustupFunctional := rustupStatus != nil && rustupStatus.Functional
	allRequiredInstallable := true
	for _, tool := range env.Tools {
		if tool.ID == rustToolRustup {
			continue
		}
		if tool.Installed && tool.Functional {
			continue
		}
		if tool.Required {
			status.MissingTools = append(status.MissingTools, tool.ID)
			if !rustupFunctional || (!tool.Installable && tool.Required) {
				allRequiredInstallable = false
			}
		} else {
			status.OptionalMissingTools = append(status.OptionalMissingTools, tool.ID)
		}
	}
	status.ToolsInstalled = len(status.MissingTools) == 0
	if len(status.MissingTools) > 0 {
		status.AutoInstallable = allRequiredInstallable
		if status.AutoInstallable {
			status.InstallHint = "MervCode can install the missing Rust components using the functional rustup found on this machine."
		} else {
			status.InstallHint = "One or more required Rust components cannot be installed automatically because rustup is missing or not functional. Install Rust from https://rustup.rs/, then run `rustup component add rust-analyzer rustfmt clippy`, or configure tool paths in the Rust panel."
		}
	}
	return status, nil
}

func emitRustEvent(ctx context.Context, event string, payload any) {
	if ctx == nil {
		return
	}
	wailsRuntime.EventsEmit(ctx, event, payload)
}

// installRustTools installs missing Rust components only via a functional
// rustup. It never fakes success when rustup is unavailable.
func (a *App) installRustTools() error {
	cfg := loadRustConfig()
	env := cachedRustEnvironment(cfg, "")
	if env.Selected == nil || !env.Selected.Functional {
		return fmt.Errorf("Rust toolchain is not installed or not functional. Install Rust with rustup from https://rustup.rs/: %s", env.Error)
	}
	rustup := rustToolByID(env.Tools, rustToolRustup)
	if rustup == nil || !rustup.Functional {
		return fmt.Errorf("rustup is not available or not functional on this machine. Install Rust from https://rustup.rs/, then run `rustup component add rust-analyzer rustfmt clippy`")
	}
	var failures []string
	installedAny := false
	for _, tool := range env.Tools {
		if tool.ID != rustToolAnalyzer && tool.ID != rustToolRustfmt && tool.ID != rustToolClippy {
			continue
		}
		if tool.Installed && tool.Functional {
			continue
		}
		component := tool.ID
		emitRustEvent(a.ctx, "rust:installProgress", map[string]any{
			"tool":    component,
			"status":  "installing",
			"message": fmt.Sprintf("Installing Rust component %s via rustup...", component),
		})
		emitToolchainInstallProgress(a.ctx, component, "installing", fmt.Sprintf("Installing Rust component %s via rustup...", component))
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
		cmd := exec.CommandContext(ctx, rustup.Path, "component", "add", component)
		cmd.Env = mergeEnv(os.Environ(), rustToolEnv(cfg, *env.Selected))
		out, err := cmd.CombinedOutput()
		cancel()
		if err != nil {
			msg := fmt.Sprintf("rustup component add %s failed: %v: %s", component, err, strings.TrimSpace(string(out)))
			emitRustEvent(a.ctx, "rust:installProgress", map[string]any{
				"tool":    component,
				"status":  "error",
				"message": msg,
			})
			emitToolchainInstallProgress(a.ctx, component, "error", msg)
			failures = append(failures, msg)
			continue
		}
		installedAny = true
		emitRustEvent(a.ctx, "rust:installProgress", map[string]any{
			"tool":    component,
			"status":  "success",
			"message": fmt.Sprintf("Rust component %s installed.", component),
		})
		emitToolchainInstallProgress(a.ctx, component, "success", fmt.Sprintf("%s installed successfully", component))
	}
	if len(failures) > 0 {
		return fmt.Errorf("%s", strings.Join(failures, "\n"))
	}
	if installedAny {
		invalidateRustCache()
	}
	return nil
}

// emitToolchainInstallProgress mirrors the generic progress event emitted by
// InstallTools so the shared ToolchainPrompt can show Rust component installs.
func emitToolchainInstallProgress(ctx context.Context, tool, status, message string) {
	if ctx == nil {
		return
	}
	wailsRuntime.EventsEmit(ctx, "toolchain:installProgress", map[string]any{
		"tool":    tool,
		"status":  status,
		"message": message,
	})
}

func rustSortedFeatures(features []string) []string {
	out := append([]string{}, features...)
	sort.Strings(out)
	return out
}
