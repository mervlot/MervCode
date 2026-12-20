package main

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// ============================================================================
// Rust / Cargo project inspection, actions, templates, and cancellation.
//
// Inspection is read-only. Mutating actions are explicit user invocations
// (build/run/test/check/clippy/format/clean/add/remove/create) and stream
// output through rust:* events using the same run-ID/cancel pattern as Go.
// ============================================================================

type RustPackageInfo struct {
	Name         string `json:"name"`
	Version      string `json:"version,omitempty"`
	ManifestPath string `json:"manifestPath"`
	Kind         string `json:"kind,omitempty"`
}

type RustProjectInfo struct {
	Root         string            `json:"root"`
	ManifestPath string            `json:"manifestPath,omitempty"`
	PackageName  string            `json:"packageName,omitempty"`
	Version      string            `json:"version,omitempty"`
	Edition      string            `json:"edition,omitempty"`
	Workspace    bool              `json:"workspace"`
	Members      []string          `json:"members,omitempty"`
	Packages     []RustPackageInfo `json:"packages"`
	Dependencies []string          `json:"dependencies,omitempty"`
	Selected     *RustInstallation `json:"selected,omitempty"`
	Error        string            `json:"error,omitempty"`
}

type RustResult struct {
	RunID       string           `json:"runId,omitempty"`
	Command     string           `json:"command"`
	Output      string           `json:"output"`
	ExitCode    int              `json:"exitCode"`
	Success     bool             `json:"success"`
	DurationMs  int64            `json:"durationMs"`
	Diagnostics []LintDiagnostic `json:"diagnostics,omitempty"`
	Error       string           `json:"error,omitempty"`
}

type RustDependencyRequest struct {
	Root              string   `json:"root"`
	Name              string   `json:"name"`
	Version           string   `json:"version,omitempty"`
	Path              string   `json:"path,omitempty"`
	Git               string   `json:"git,omitempty"`
	Branch            string   `json:"branch,omitempty"`
	Tag               string   `json:"tag,omitempty"`
	Rev               string   `json:"rev,omitempty"`
	Features          []string `json:"features,omitempty"`
	Optional          bool     `json:"optional,omitempty"`
	Dev               bool     `json:"dev,omitempty"`
	Build             bool     `json:"build,omitempty"`
	NoDefaultFeatures bool     `json:"noDefaultFeatures,omitempty"`
	Package           string   `json:"package,omitempty"`
}

type rustRun struct {
	cancel context.CancelFunc
	cmd    *exec.Cmd
}

var (
	rustRunsMu sync.Mutex
	rustRuns   = map[string]*rustRun{}
)

// ----------------------------------------------------------------------------
// Lightweight Cargo.toml parser (subset sufficient for read-only inspection).
// Cargo itself remains the source of truth for builds/tests/check/clippy.
// ----------------------------------------------------------------------------

type rustManifestData struct {
	HasPackage   bool
	Name         string
	Version      string
	Edition      string
	HasWorkspace bool
	Members      []string
	Dependencies []string
}

func readRustManifest(path string) (rustManifestData, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return rustManifestData{}, err
	}
	return parseRustManifest(string(data))
}

func parseRustManifest(content string) (rustManifestData, error) {
	var manifest rustManifestData
	lines := strings.Split(strings.ReplaceAll(content, "\r\n", "\n"), "\n")
	section := ""
	arrayKey := ""
	arraySection := ""
	arrayAccum := ""
	arrayLine := 0

	for idx, raw := range lines {
		lineNo := idx + 1
		stripped := strings.TrimSpace(stripTomlComment(raw))
		if arrayKey != "" {
			if stripped != "" {
				arrayAccum += " " + stripped
			}
			if !tomlArrayClosed(arrayAccum) {
				continue
			}
			if err := applyRustKeyValue(&manifest, arraySection, arrayKey, arrayAccum, arrayLine); err != nil {
				return rustManifestData{}, err
			}
			arrayKey = ""
			arraySection = ""
			arrayAccum = ""
			arrayLine = 0
			continue
		}
		if stripped == "" {
			continue
		}
		if strings.HasPrefix(stripped, "[[") {
			if !strings.HasSuffix(stripped, "]]") {
				return rustManifestData{}, fmt.Errorf("line %d: unterminated array table header %q", lineNo, stripped)
			}
			name := strings.TrimSpace(stripped[2 : len(stripped)-2])
			if name == "" {
				return rustManifestData{}, fmt.Errorf("line %d: empty array table header", lineNo)
			}
			section = "array:" + name
			continue
		}
		if strings.HasPrefix(stripped, "[") {
			if !strings.HasSuffix(stripped, "]") {
				return rustManifestData{}, fmt.Errorf("line %d: unterminated table header %q", lineNo, stripped)
			}
			name := strings.TrimSpace(stripped[1 : len(stripped)-1])
			if name == "" {
				return rustManifestData{}, fmt.Errorf("line %d: empty table header", lineNo)
			}
			section = name
			switch name {
			case "package":
				manifest.HasPackage = true
			case "workspace":
				manifest.HasWorkspace = true
			}
			continue
		}
		if section == "" {
			return rustManifestData{}, fmt.Errorf("line %d: expected a [section] header before key/value", lineNo)
		}
		eq := strings.Index(stripped, "=")
		if eq <= 0 {
			return rustManifestData{}, fmt.Errorf("line %d: expected key = value, got %q", lineNo, stripped)
		}
		key := strings.TrimSpace(stripped[:eq])
		value := strings.TrimSpace(stripped[eq+1:])
		if key == "" || value == "" {
			return rustManifestData{}, fmt.Errorf("line %d: incomplete key/value %q", lineNo, stripped)
		}
		if strings.HasPrefix(value, "[") && !tomlArrayClosed(value) {
			arrayKey = key
			arraySection = section
			arrayAccum = value
			arrayLine = lineNo
			continue
		}
		if err := applyRustKeyValue(&manifest, section, key, value, lineNo); err != nil {
			return rustManifestData{}, err
		}
	}
	if arrayKey != "" {
		return rustManifestData{}, fmt.Errorf("line %d: unterminated array for %q", arrayLine, arrayKey)
	}
	if manifest.HasPackage && strings.TrimSpace(manifest.Name) == "" {
		return rustManifestData{}, fmt.Errorf("[package] is missing a quoted name")
	}
	if !manifest.HasPackage && !manifest.HasWorkspace {
		return rustManifestData{}, fmt.Errorf("Cargo.toml must define [package] or [workspace]")
	}
	return manifest, nil
}

func applyRustKeyValue(manifest *rustManifestData, section, key, value string, lineNo int) error {
	switch section {
	case "package":
		switch key {
		case "name":
			parsed, err := parseTomlString(value)
			if err != nil {
				return fmt.Errorf("line %d: package.name %w", lineNo, err)
			}
			manifest.Name = parsed
		case "version":
			parsed, err := parseTomlString(value)
			if err != nil {
				return fmt.Errorf("line %d: package.version %w", lineNo, err)
			}
			manifest.Version = parsed
		case "edition":
			parsed, err := parseTomlString(value)
			if err != nil {
				return fmt.Errorf("line %d: package.edition %w", lineNo, err)
			}
			manifest.Edition = parsed
		}
	case "workspace":
		if key == "members" {
			members, err := parseTomlStringArray(value)
			if err != nil {
				return fmt.Errorf("line %d: workspace.members %w", lineNo, err)
			}
			manifest.Members = append([]string{}, members...)
		}
	case "dependencies", "dev-dependencies", "build-dependencies":
		if key != "" && !strings.ContainsAny(key, " \t") {
			appendRustDependency(&manifest.Dependencies, key)
		}
	default:
		for _, prefix := range []string{"dependencies.", "dev-dependencies.", "build-dependencies."} {
			if strings.HasPrefix(section, prefix) {
				name := strings.TrimPrefix(section, prefix)
				name = strings.Trim(name, "\"'")
				if name != "" {
					appendRustDependency(&manifest.Dependencies, name)
				}
				break
			}
		}
	}
	return nil
}

func appendRustDependency(deps *[]string, name string) {
	for _, existing := range *deps {
		if existing == name {
			return
		}
	}
	*deps = append(*deps, name)
}

func stripTomlComment(line string) string {
	inDouble := false
	inSingle := false
	escaped := false
	for i, r := range line {
		if inDouble {
			if escaped {
				escaped = false
				continue
			}
			if r == '\\' {
				escaped = true
				continue
			}
			if r == '"' {
				inDouble = false
			}
			continue
		}
		if inSingle {
			if r == '\'' {
				inSingle = false
			}
			continue
		}
		switch r {
		case '"':
			inDouble = true
		case '\'':
			inSingle = true
		case '#':
			return line[:i]
		}
	}
	return line
}

func tomlArrayClosed(value string) bool {
	depth := 0
	sawOpen := false
	inDouble := false
	inSingle := false
	escaped := false
	for _, r := range value {
		if inDouble {
			if escaped {
				escaped = false
				continue
			}
			if r == '\\' {
				escaped = true
				continue
			}
			if r == '"' {
				inDouble = false
			}
			continue
		}
		if inSingle {
			if r == '\'' {
				inSingle = false
			}
			continue
		}
		switch r {
		case '"':
			inDouble = true
		case '\'':
			inSingle = true
		case '[':
			sawOpen = true
			depth++
		case ']':
			depth--
			if sawOpen && depth == 0 {
				return true
			}
		}
	}
	return !sawOpen
}

func parseTomlString(value string) (string, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return "", fmt.Errorf("is empty")
	}
	if strings.HasPrefix(value, `"`) {
		parsed, err := strconv.Unquote(value)
		if err != nil {
			return "", fmt.Errorf("is not a valid quoted string: %q", value)
		}
		return parsed, nil
	}
	if strings.HasPrefix(value, `'`) {
		if len(value) < 2 || !strings.HasSuffix(value, `'`) {
			return "", fmt.Errorf("is not a valid quoted string: %q", value)
		}
		inner := value[1 : len(value)-1]
		if strings.ContainsRune(inner, '\'') {
			return "", fmt.Errorf("is not a valid quoted string: %q", value)
		}
		return inner, nil
	}
	return "", fmt.Errorf("must be a quoted string, got %q", value)
}

func parseTomlStringArray(value string) ([]string, error) {
	value = strings.TrimSpace(value)
	if !strings.HasPrefix(value, "[") || !strings.HasSuffix(value, "]") {
		return nil, fmt.Errorf("must be an array, got %q", value)
	}
	inner := strings.TrimSpace(value[1 : len(value)-1])
	if inner == "" {
		return []string{}, nil
	}
	var parts []string
	start := 0
	inDouble := false
	inSingle := false
	escaped := false
	for i, r := range inner {
		if inDouble {
			if escaped {
				escaped = false
				continue
			}
			if r == '\\' {
				escaped = true
				continue
			}
			if r == '"' {
				inDouble = false
			}
			continue
		}
		if inSingle {
			if r == '\'' {
				inSingle = false
			}
			continue
		}
		switch r {
		case '"':
			inDouble = true
		case '\'':
			inSingle = true
		case ',':
			parts = append(parts, inner[start:i])
			start = i + 1
		}
	}
	parts = append(parts, inner[start:])
	out := []string{}
	for _, part := range parts {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		parsed, err := parseTomlString(part)
		if err != nil {
			return nil, fmt.Errorf("contains an invalid entry %q: %w", part, err)
		}
		out = append(out, parsed)
	}
	return out, nil
}

// ----------------------------------------------------------------------------
// Read-only project inspection.
// ----------------------------------------------------------------------------

func inspectRustProject(root string) RustProjectInfo {
	root = strings.TrimSpace(root)
	info := RustProjectInfo{Packages: []RustPackageInfo{}}
	if root == "" {
		info.Error = "a Rust project directory is required"
		return info
	}
	abs, err := filepath.Abs(root)
	if err != nil {
		info.Error = err.Error()
		return info
	}
	abs = filepath.Clean(abs)
	info.Root = abs
	if stat, err := os.Stat(abs); err != nil || !stat.IsDir() {
		info.Error = fmt.Sprintf("not a directory: %s", abs)
		return info
	}
	manifestPath := filepath.Join(abs, "Cargo.toml")
	if !fileExists(manifestPath) {
		info.Error = fmt.Sprintf("No Cargo.toml found in %s. Open the directory containing Cargo.toml or create a Cargo project from the Rust panel.", abs)
		return info
	}
	info.ManifestPath = manifestPath
	parsed, err := readRustManifest(manifestPath)
	if err != nil {
		info.Error = fmt.Sprintf("Invalid Cargo.toml: %v", err)
		return info
	}
	info.PackageName = parsed.Name
	info.Version = parsed.Version
	info.Edition = parsed.Edition
	info.Workspace = parsed.HasWorkspace
	info.Members = append([]string{}, parsed.Members...)
	info.Dependencies = append([]string{}, parsed.Dependencies...)

	seen := map[string]bool{}
	if parsed.HasPackage && parsed.Name != "" {
		info.Packages = append(info.Packages, RustPackageInfo{
			Name:         parsed.Name,
			Version:      parsed.Version,
			ManifestPath: manifestPath,
			Kind:         rustPackageKind(abs),
		})
		seen[strings.ToLower(manifestPath)] = true
	}
	if parsed.HasWorkspace {
		for _, member := range parsed.Members {
			for _, memberDir := range expandRustWorkspaceMember(abs, member) {
				memberManifest := filepath.Join(memberDir, "Cargo.toml")
				key := strings.ToLower(filepath.Clean(memberManifest))
				if seen[key] {
					continue
				}
				if !fileExists(memberManifest) {
					if info.Error == "" {
						info.Error = fmt.Sprintf("workspace member %q is missing Cargo.toml", member)
					}
					continue
				}
				memberParsed, err := readRustManifest(memberManifest)
				if err != nil {
					if info.Error == "" {
						info.Error = fmt.Sprintf("workspace member %q has an invalid Cargo.toml: %v", member, err)
					}
					continue
				}
				if !memberParsed.HasPackage || memberParsed.Name == "" {
					if info.Error == "" {
						info.Error = fmt.Sprintf("workspace member %q does not define a [package] name", member)
					}
					continue
				}
				seen[key] = true
				info.Packages = append(info.Packages, RustPackageInfo{
					Name:         memberParsed.Name,
					Version:      memberParsed.Version,
					ManifestPath: memberManifest,
					Kind:         rustPackageKind(memberDir),
				})
			}
		}
	}
	if info.Dependencies == nil {
		info.Dependencies = []string{}
	}
	if info.Members == nil {
		info.Members = []string{}
	}
	return info
}

func expandRustWorkspaceMember(root, member string) []string {
	member = strings.TrimSpace(member)
	if member == "" {
		return nil
	}
	pattern := member
	if !filepath.IsAbs(pattern) {
		pattern = filepath.Join(root, member)
	}
	if strings.ContainsAny(member, "*?[") {
		matches, err := filepath.Glob(pattern)
		if err != nil {
			return nil
		}
		sort.Strings(matches)
		out := []string{}
		for _, match := range matches {
			if info, err := os.Stat(match); err == nil && info.IsDir() {
				out = append(out, filepath.Clean(match))
			}
		}
		return out
	}
	clean := filepath.Clean(pattern)
	if stat, err := os.Stat(clean); err != nil || !stat.IsDir() {
		return nil
	}
	return []string{clean}
}

func rustPackageKind(dir string) string {
	hasMain := fileExists(filepath.Join(dir, "src", "main.rs"))
	hasLib := fileExists(filepath.Join(dir, "src", "lib.rs"))
	switch {
	case hasMain && hasLib:
		return "lib+bin"
	case hasMain:
		return "bin"
	case hasLib:
		return "lib"
	default:
		return "package"
	}
}

func (a *App) RustProjectInfo(root string) (RustProjectInfo, error) {
	root = strings.TrimSpace(root)
	if root == "" {
		return RustProjectInfo{}, fmt.Errorf("a Rust project directory is required")
	}
	abs, err := filepath.Abs(root)
	if err != nil {
		return RustProjectInfo{}, err
	}
	if stat, err := os.Stat(abs); err != nil || !stat.IsDir() {
		return RustProjectInfo{}, fmt.Errorf("not a directory: %s", abs)
	}
	info := inspectRustProject(abs)
	env := cachedRustEnvironment(loadRustConfig(), abs)
	if env.Selected != nil {
		selected := *env.Selected
		info.Selected = &selected
	}
	return info, nil
}

// ----------------------------------------------------------------------------
// Validation and Cargo command construction.
// ----------------------------------------------------------------------------

func requireRustProjectRoot(root string) (string, error) {
	root = strings.TrimSpace(root)
	if root == "" {
		return "", fmt.Errorf("a Rust project directory is required")
	}
	abs, err := filepath.Abs(root)
	if err != nil {
		return "", err
	}
	if stat, err := os.Stat(abs); err != nil || !stat.IsDir() {
		return "", fmt.Errorf("not a directory: %s", abs)
	}
	manifestPath := filepath.Join(abs, "Cargo.toml")
	if !fileExists(manifestPath) {
		return abs, fmt.Errorf("no Cargo.toml found in %s; open or create a Cargo project first", abs)
	}
	if _, err := readRustManifest(manifestPath); err != nil {
		return abs, fmt.Errorf("invalid Cargo.toml in %s: %w", abs, err)
	}
	return abs, nil
}

func normalizeRustActionProfile(cfg RustConfig, profile string) (string, error) {
	profile = strings.ToLower(strings.TrimSpace(profile))
	if profile == "" {
		profile = normalizeRustProfile(cfg.DefaultProfile)
	}
	switch profile {
	case "debug", "dev":
		return "debug", nil
	case "release":
		return "release", nil
	default:
		return "", fmt.Errorf("invalid Rust profile %q: expected debug or release", profile)
	}
}

func validateRustTarget(target string) (string, error) {
	target = strings.TrimSpace(target)
	if target == "" {
		return "", nil
	}
	if strings.HasPrefix(target, "-") || !rustTargetRe.MatchString(target) {
		return "", fmt.Errorf("invalid Rust target %q", target)
	}
	return target, nil
}

func validateRustPackageName(name, label string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "", nil
	}
	if strings.HasPrefix(name, "-") || !rustPackageRe.MatchString(name) {
		return "", fmt.Errorf("invalid %s %q: use letters, digits, '_' or '-' and start with a letter", label, name)
	}
	return name, nil
}

func appendRustNetworkArgs(args []string, cfg RustConfig) []string {
	if cfg.Offline {
		args = append(args, "--offline")
	}
	if cfg.Locked {
		args = append(args, "--locked")
	}
	return args
}

func appendRustCargoConfigArgs(args []string, cfg RustConfig) []string {
	args = appendRustNetworkArgs(args, cfg)
	if cfg.AllFeatures {
		args = append(args, "--all-features")
	} else if len(cfg.Features) > 0 {
		args = append(args, "--features", strings.Join(cfg.Features, ","))
	}
	return args
}

func rustBuildArgs(command string, manifestPath string, cfg RustConfig, profile, target, pkg string) []string {
	args := []string{command, "--manifest-path", manifestPath, "--color", "never"}
	if profile == "release" {
		args = append(args, "--release")
	}
	args = appendRustCargoConfigArgs(args, cfg)
	if target != "" {
		args = append(args, "--target", target)
	}
	if pkg != "" {
		args = append(args, "-p", pkg)
	}
	return args
}

// ----------------------------------------------------------------------------
// Actions.
// ----------------------------------------------------------------------------

func (a *App) RustBuild(root, pkg, profile, target string) (RustResult, error) {
	abs, pkg, profile, target, cfg, err := prepareRustCargoAction(root, pkg, profile, target)
	if err != nil {
		return RustResult{}, err
	}
	args := rustBuildArgs("build", filepath.Join(abs, "Cargo.toml"), cfg, profile, target, pkg)
	return a.runRustAction("build", abs, args, nil, 15*time.Minute)
}

func (a *App) RustCheck(root, pkg, profile, target string) (RustResult, error) {
	abs, pkg, profile, target, cfg, err := prepareRustCargoAction(root, pkg, profile, target)
	if err != nil {
		return RustResult{}, err
	}
	args := rustBuildArgs("check", filepath.Join(abs, "Cargo.toml"), cfg, profile, target, pkg)
	return a.runRustAction("check", abs, args, nil, 10*time.Minute)
}

func (a *App) RustTest(root, pkg, profile, target string) (RustResult, error) {
	abs, pkg, profile, target, cfg, err := prepareRustCargoAction(root, pkg, profile, target)
	if err != nil {
		return RustResult{}, err
	}
	args := rustBuildArgs("test", filepath.Join(abs, "Cargo.toml"), cfg, profile, target, pkg)
	return a.runRustAction("test", abs, args, nil, 20*time.Minute)
}

func (a *App) RustClippy(root, pkg, profile, target string) (RustResult, error) {
	abs, pkg, profile, target, cfg, err := prepareRustCargoAction(root, pkg, profile, target)
	if err != nil {
		return RustResult{}, err
	}
	args := rustBuildArgs("clippy", filepath.Join(abs, "Cargo.toml"), cfg, profile, target, pkg)
	args = append(args, "--all-targets")
	return a.runRustAction("clippy", abs, args, nil, 15*time.Minute)
}

func (a *App) RustRun(root, pkg, profile, target string, runArgs []string) (RustResult, error) {
	abs, pkg, profile, target, cfg, err := prepareRustCargoAction(root, pkg, profile, target)
	if err != nil {
		return RustResult{}, err
	}
	args := rustBuildArgs("run", filepath.Join(abs, "Cargo.toml"), cfg, profile, target, pkg)
	if len(runArgs) > 0 {
		args = append(args, "--")
		args = append(args, runArgs...)
	}
	return a.runRustAction("run", abs, args, nil, 30*time.Minute)
}

func (a *App) RustClean(root, pkg string) (RustResult, error) {
	abs, err := requireRustProjectRoot(root)
	if err != nil {
		return RustResult{}, err
	}
	pkg, err = validateRustPackageName(pkg, "package selector")
	if err != nil {
		return RustResult{}, err
	}
	args := []string{"clean", "--manifest-path", filepath.Join(abs, "Cargo.toml"), "--color", "never"}
	if pkg != "" {
		args = append(args, "-p", pkg)
	}
	return a.runRustAction("clean", abs, args, nil, 5*time.Minute)
}

func (a *App) RustFormat(root string) (RustResult, error) {
	abs, err := requireRustProjectRoot(root)
	if err != nil {
		return RustResult{}, err
	}
	args := []string{"fmt", "--all", "--manifest-path", filepath.Join(abs, "Cargo.toml")}
	return a.runRustAction("format", abs, args, nil, 5*time.Minute)
}

func prepareRustCargoAction(root, pkg, profile, target string) (abs, normalizedPkg, normalizedProfile, normalizedTarget string, cfg RustConfig, err error) {
	abs, err = requireRustProjectRoot(root)
	if err != nil {
		return "", "", "", "", RustConfig{}, err
	}
	cfg = loadRustConfig()
	normalizedPkg, err = validateRustPackageName(pkg, "package selector")
	if err != nil {
		return "", "", "", "", RustConfig{}, err
	}
	normalizedProfile, err = normalizeRustActionProfile(cfg, profile)
	if err != nil {
		return "", "", "", "", RustConfig{}, err
	}
	normalizedTarget, err = validateRustTarget(target)
	if err != nil {
		return "", "", "", "", RustConfig{}, err
	}
	return abs, normalizedPkg, normalizedProfile, normalizedTarget, cfg, nil
}

func (a *App) RustAddDependency(req RustDependencyRequest) (RustResult, error) {
	abs, err := requireRustProjectRoot(req.Root)
	if err != nil {
		return RustResult{}, err
	}
	cfg := loadRustConfig()
	name, err := validateRustPackageName(req.Name, "dependency name")
	if err != nil {
		return RustResult{}, err
	}
	pkg, err := validateRustPackageName(req.Package, "package selector")
	if err != nil {
		return RustResult{}, err
	}
	version := strings.TrimSpace(req.Version)
	if strings.HasPrefix(version, "-") {
		return RustResult{}, fmt.Errorf("invalid dependency version %q", req.Version)
	}
	git := strings.TrimSpace(req.Git)
	pathValue := strings.TrimSpace(req.Path)
	if name == "" && git == "" && pathValue == "" {
		return RustResult{}, fmt.Errorf("a dependency name, path, or git URL is required")
	}
	if git != "" && strings.HasPrefix(git, "-") {
		return RustResult{}, fmt.Errorf("invalid git URL %q", req.Git)
	}
	branch := strings.TrimSpace(req.Branch)
	tag := strings.TrimSpace(req.Tag)
	rev := strings.TrimSpace(req.Rev)
	for label, value := range map[string]string{"branch": branch, "tag": tag, "rev": rev} {
		if strings.HasPrefix(value, "-") {
			return RustResult{}, fmt.Errorf("invalid git %s %q", label, value)
		}
	}
	if git != "" && name == "" {
		return RustResult{}, fmt.Errorf("a dependency name is required when adding a git dependency")
	}

	features := make([]string, 0, len(req.Features))
	for _, feature := range req.Features {
		feature = strings.TrimSpace(feature)
		if feature == "" {
			continue
		}
		if strings.HasPrefix(feature, "-") || !rustFeatureRe.MatchString(feature) {
			return RustResult{}, fmt.Errorf("invalid dependency feature %q", feature)
		}
		features = append(features, feature)
	}

	args := []string{"add", "--manifest-path", filepath.Join(abs, "Cargo.toml")}
	if pkg != "" {
		args = append(args, "-p", pkg)
	}
	args = appendRustNetworkArgs(args, cfg)
	if len(features) > 0 {
		args = append(args, "--features", strings.Join(features, ","))
	}
	if req.Optional {
		args = append(args, "--optional")
	}
	if req.Dev {
		args = append(args, "--dev")
	}
	if req.Build {
		args = append(args, "--build")
	}
	if req.NoDefaultFeatures {
		args = append(args, "--no-default-features")
	}

	if git != "" {
		args = append(args, "--git", git)
		if branch != "" {
			args = append(args, "--branch", branch)
		}
		if tag != "" {
			args = append(args, "--tag", tag)
		}
		if rev != "" {
			args = append(args, "--rev", rev)
		}
		args = append(args, name)
	} else if pathValue != "" {
		if !filepath.IsAbs(pathValue) {
			pathValue = filepath.Join(abs, pathValue)
		}
		pathValue = filepath.Clean(pathValue)
		info, err := os.Stat(pathValue)
		if err != nil || !info.IsDir() {
			return RustResult{}, fmt.Errorf("dependency path is not a directory: %s", pathValue)
		}
		depManifest := filepath.Join(pathValue, "Cargo.toml")
		if !fileExists(depManifest) {
			return RustResult{}, fmt.Errorf("dependency path has no Cargo.toml: %s", pathValue)
		}
		depParsed, err := readRustManifest(depManifest)
		if err != nil {
			return RustResult{}, fmt.Errorf("dependency Cargo.toml is invalid: %w", err)
		}
		args = append(args, "--path", pathValue)
		if name != "" && depParsed.Name != "" && name != depParsed.Name {
			args = append(args, "--rename", name)
		}
	} else {
		spec := name
		if version != "" {
			spec += "@" + version
		}
		args = append(args, spec)
	}
	res, err := a.runRustAction("add dependency", abs, args, nil, 5*time.Minute)
	if err == nil {
		invalidateRustCache()
	}
	return res, err
}

func (a *App) RustRemoveDependency(root, pkg, name string, dev bool) (RustResult, error) {
	abs, err := requireRustProjectRoot(root)
	if err != nil {
		return RustResult{}, err
	}
	name, err = validateRustPackageName(name, "dependency name")
	if err != nil {
		return RustResult{}, err
	}
	if name == "" {
		return RustResult{}, fmt.Errorf("a dependency name is required")
	}
	pkg, err = validateRustPackageName(pkg, "package selector")
	if err != nil {
		return RustResult{}, err
	}
	cfg := loadRustConfig()
	args := []string{"remove", "--manifest-path", filepath.Join(abs, "Cargo.toml"), "--color", "never"}
	if pkg != "" {
		args = append(args, "-p", pkg)
	}
	if dev {
		args = append(args, "--dev")
	}
	args = appendRustNetworkArgs(args, cfg)
	args = append(args, name)
	res, err := a.runRustAction("remove dependency", abs, args, nil, 5*time.Minute)
	if err == nil {
		invalidateRustCache()
	}
	return res, err
}

// RustCancel stops a running Rust action by run ID.
func (a *App) RustCancel(runID string) bool {
	rustRunsMu.Lock()
	run, ok := rustRuns[runID]
	rustRunsMu.Unlock()
	if !ok {
		return false
	}
	run.cancel()
	return true
}

// StopAllRustRuns cancels every running Cargo/Rust action (app shutdown).
func (a *App) StopAllRustRuns() {
	rustRunsMu.Lock()
	runs := make([]*rustRun, 0, len(rustRuns))
	for _, run := range rustRuns {
		runs = append(runs, run)
	}
	rustRunsMu.Unlock()
	for _, run := range runs {
		run.cancel()
	}
}

type rustStreamWriter struct {
	a     *App
	runID string
	buf   *lockedBuffer
}

func (w *rustStreamWriter) Write(p []byte) (int, error) {
	if len(p) == 0 {
		return 0, nil
	}
	_, _ = w.buf.Write(p)
	if w.a != nil && w.a.ctx != nil {
		emitRustEvent(w.a.ctx, "rust:output", map[string]any{
			"runId": w.runID,
			"chunk": string(p),
		})
	}
	return len(p), nil
}

func lastRustErrorLine(output string) string {
	lines := strings.Split(output, "\n")
	for i := len(lines) - 1; i >= 0; i-- {
		line := strings.TrimSpace(lines[i])
		if line == "" {
			continue
		}
		lower := strings.ToLower(line)
		if strings.HasPrefix(lower, "error:") || strings.HasPrefix(lower, "error[") || strings.Contains(lower, "failed to") {
			return line
		}
	}
	return ""
}

func (a *App) runRustAction(kind, root string, args []string, extraEnv []string, timeout time.Duration) (RustResult, error) {
	abs, err := filepath.Abs(strings.TrimSpace(root))
	if err != nil {
		return RustResult{}, err
	}
	if info, err := os.Stat(abs); err != nil || !info.IsDir() {
		return RustResult{}, fmt.Errorf("not a directory: %s", abs)
	}
	cfg := loadRustConfig()
	env := cachedRustEnvironment(cfg, abs)
	if env.Selected == nil || !env.Selected.Functional {
		if env.Error != "" {
			return RustResult{}, fmt.Errorf("Rust toolchain is not functional: %s", env.Error)
		}
		return RustResult{}, fmt.Errorf("Rust toolchain is not functional")
	}
	cargoPath := env.Selected.CargoPath
	if cargoPath == "" {
		return RustResult{}, fmt.Errorf("cargo was not found for the selected Rust toolchain")
	}

	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, cargoPath, args...)
	configureRustProcess(cmd)
	cmd.WaitDelay = 5 * time.Second
	cmd.Dir = abs
	cmd.Env = mergeEnv(os.Environ(), append(rustToolEnv(cfg, *env.Selected), extraEnv...))

	runID, err := randomToken()
	if err != nil {
		return RustResult{}, fmt.Errorf("create run id: %w", err)
	}
	run := &rustRun{cancel: cancel, cmd: cmd}
	rustRunsMu.Lock()
	rustRuns[runID] = run
	rustRunsMu.Unlock()
	commandLine := cargoPath + " " + strings.Join(args, " ")
	emitRustEvent(a.ctx, "rust:started", map[string]any{
		"runId":   runID,
		"kind":    kind,
		"command": commandLine,
	})
	defer func() {
		rustRunsMu.Lock()
		delete(rustRuns, runID)
		rustRunsMu.Unlock()
	}()

	var output lockedBuffer
	cmd.Stdout = &rustStreamWriter{a: a, runID: runID, buf: &output}
	cmd.Stderr = &rustStreamWriter{a: a, runID: runID, buf: &output}

	started := time.Now()
	runErr := cmd.Run()
	duration := time.Since(started)

	exitCode := 0
	status := "success"
	var errText string
	diagnostics := parseCargoPrettyDiagnostics(output.String(), abs)
	if runErr != nil {
		exitCode = -1
		if exitErr, ok := runErr.(*exec.ExitError); ok {
			exitCode = exitErr.ExitCode()
		}
		status = "error"
		errText = runErr.Error()
		switch {
		case ctx.Err() == context.DeadlineExceeded:
			status = "timeout"
			errText = fmt.Sprintf("Rust %s timed out after %s", kind, timeout)
		case ctx.Err() == context.Canceled:
			status = "cancelled"
			errText = fmt.Sprintf("Rust %s cancelled", kind)
		default:
			if len(diagnostics) > 0 && diagnostics[0].Message != "" {
				errText = diagnostics[0].Message
			} else if line := lastRustErrorLine(output.String()); line != "" {
				errText = line
			}
		}
	}

	result := RustResult{
		RunID:       runID,
		Command:     commandLine,
		Output:      output.String(),
		ExitCode:    exitCode,
		Success:     runErr == nil,
		DurationMs:  duration.Milliseconds(),
		Diagnostics: diagnostics,
		Error:       errText,
	}
	emitRustEvent(a.ctx, "rust:done", map[string]any{
		"runId":       runID,
		"kind":        kind,
		"status":      status,
		"exitCode":    exitCode,
		"durationMs":  result.DurationMs,
		"error":       errText,
		"diagnostics": result.Diagnostics,
	})
	if runErr != nil {
		return result, fmt.Errorf("Rust %s failed: %s", kind, errText)
	}
	return result, nil
}

// ----------------------------------------------------------------------------
// Project templates.
// ----------------------------------------------------------------------------

var rustCreateNameRe = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_-]*$`)

func validateRustCreateName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "", fmt.Errorf("a package name is required")
	}
	if strings.HasPrefix(name, "-") || !rustCreateNameRe.MatchString(name) {
		return "", fmt.Errorf("invalid Rust package name %q: use letters, digits, '_' or '-' and start with a letter", name)
	}
	return name, nil
}

func (a *App) RustCreateProject(root, kind, name string) (RustResult, error) {
	root = strings.TrimSpace(root)
	if root == "" {
		return RustResult{}, fmt.Errorf("a project directory is required")
	}
	abs, err := filepath.Abs(root)
	if err != nil {
		return RustResult{}, err
	}
	abs = filepath.Clean(abs)
	kind = strings.ToLower(strings.TrimSpace(kind))
	switch kind {
	case "binary", "bin":
		kind = "binary"
	case "cli":
		kind = "cli"
	case "library", "lib":
		kind = "library"
	case "workspace":
		kind = "workspace"
	case "multi-module", "multi_module", "multimodule":
		kind = "multi-module"
	default:
		return RustResult{}, fmt.Errorf("unknown Rust project template %q: expected binary, cli, library, workspace, or multi-module", kind)
	}
	name, err = validateRustCreateName(name)
	if err != nil {
		return RustResult{}, err
	}
	if stat, err := os.Stat(abs); err == nil {
		if !stat.IsDir() {
			return RustResult{}, fmt.Errorf("project path exists and is not a directory: %s", abs)
		}
		entries, err := os.ReadDir(abs)
		if err != nil {
			return RustResult{}, fmt.Errorf("inspect project directory %s: %w", abs, err)
		}
		if len(entries) > 0 {
			return RustResult{}, fmt.Errorf("refusing to overwrite non-empty directory: %s", abs)
		}
	} else if !os.IsNotExist(err) {
		return RustResult{}, err
	}

	files, err := rustTemplateFiles(kind, name)
	if err != nil {
		return RustResult{}, err
	}
	if err := os.MkdirAll(abs, 0o755); err != nil {
		return RustResult{}, err
	}
	created := make([]string, 0, len(files))
	for rel, content := range files {
		target := filepath.Join(abs, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return RustResult{}, err
		}
		if err := os.WriteFile(target, []byte(content), 0o644); err != nil {
			return RustResult{}, err
		}
		created = append(created, rel)
	}
	sort.Strings(created)
	invalidateRustCache()
	if a != nil {
		a.InvalidateWorkspaceCache()
	}
	return RustResult{
		Command: fmt.Sprintf("create %s project %s in %s", kind, name, abs),
		Output:  fmt.Sprintf("Created %s Rust project %q in %s (%d files).", kind, name, abs, len(created)),
		Success: true,
	}, nil
}

func rustTemplateFiles(kind, name string) (map[string]string, error) {
	replaceName := func(content string) string {
		return strings.ReplaceAll(content, "__NAME__", name)
	}
	const manifestTemplate = `[package]
name = "__NAME__"
version = "0.1.0"
edition = "2021"
`
	switch kind {
	case "binary":
		return map[string]string{
			"Cargo.toml": replaceName(manifestTemplate),
			"src/main.rs": replaceName(`fn main() {
    println!("Hello, world!");
}

#[cfg(test)]
mod tests {
    #[test]
    fn greets_world() {
        assert_eq!(format!("Hello, {}!", "world"), "Hello, world!");
    }
}
`),
		}, nil
	case "cli":
		return map[string]string{
			"Cargo.toml": replaceName(manifestTemplate),
			"src/main.rs": replaceName(`fn greet(name: &str) -> String {
    format!("Hello, {}!", name)
}

fn parse_name<I: Iterator<Item = String>>(mut args: I) -> String {
    let mut name = String::from("world");
    while let Some(arg) = args.next() {
        if arg == "--name" {
            if let Some(value) = args.next() {
                name = value;
            }
        }
    }
    name
}

fn main() {
    let name = parse_name(std::env::args().skip(1));
    println!("{}", greet(&name));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn greets_default() {
        assert_eq!(greet("world"), "Hello, world!");
    }

    #[test]
    fn parses_name_flag() {
        let args = vec!["--name".to_string(), "Rust".to_string()];
        assert_eq!(parse_name(args.into_iter()), "Rust");
    }
}
`),
		}, nil
	case "library":
		return map[string]string{
			"Cargo.toml": replaceName(manifestTemplate),
			"src/lib.rs": replaceName(`pub fn greeting(name: &str) -> String {
    format!("Hello, {}!", name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn greets_world() {
        assert_eq!(greeting("world"), "Hello, world!");
    }
}
`),
		}, nil
	case "workspace":
		coreName := name + "-core"
		appName := name + "-app"
		coreDep := strings.ReplaceAll(coreName, "-", "_")
		rootManifest := fmt.Sprintf(`[workspace]
resolver = "2"
members = ["crates/app", "crates/core"]
`)
		coreManifest := fmt.Sprintf(`[package]
name = %q
version = "0.1.0"
edition = "2021"
`, coreName)
		appManifest := fmt.Sprintf(`[package]
name = %q
version = "0.1.0"
edition = "2021"

[dependencies]
%s = { path = "../core" }
`, appName, coreName)
		coreLib := `pub fn greeting() -> &'static str {
    "Hello from workspace!"
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn greets_workspace() {
        assert_eq!(greeting(), "Hello from workspace!");
    }
}
`
		appMain := fmt.Sprintf(`fn main() {
    println!("{}", %s::greeting());
}
`, coreDep)
		return map[string]string{
			"Cargo.toml":             rootManifest,
			"crates/core/Cargo.toml": coreManifest,
			"crates/core/src/lib.rs": coreLib,
			"crates/app/Cargo.toml":  appManifest,
			"crates/app/src/main.rs": appMain,
		}, nil
	case "multi-module":
		return map[string]string{
			"Cargo.toml": replaceName(manifestTemplate),
			"src/main.rs": replaceName(`mod greeter;

fn main() {
    println!("{}", greeter::greet("multi-module"));
}
`),
			"src/greeter.rs": replaceName(`pub fn greet(name: &str) -> String {
    format!("Hello from {}!", name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn greets_name() {
        assert_eq!(greet("tests"), "Hello from tests!");
    }
}
`),
		}, nil
	default:
		return nil, fmt.Errorf("unknown Rust project template %q", kind)
	}
}
