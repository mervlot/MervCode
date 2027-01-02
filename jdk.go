package main

import (
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"

	"merv-code/internal/logging"
)

var jvmLog = logging.For("jvm")

// ============================================================================
// JDK discovery and selection.
//
// MervCode's Java/Kotlin support has two very different "Java" questions:
//
//  1. Which JDK runs the *language server* (JDTLS / kotlin-lsp)?
//  2. Which JDK does the *project* compile against?
//
// They are not the same thing. A project can target Java 8 while the IDE
// runs on Java 21, and a modern language server may refuse to start on an
// ancient JRE. This file answers question 1 (and exposes question 2 via the
// Gradle integration), always preferring an explicitly configured JDK and
// never silently picking a JDK that the language server cannot run on.
// ============================================================================

// JDKInfo is one discovered Java installation.
type JDKInfo struct {
	Home    string `json:"home"`
	JavaExe string `json:"javaExe"`
	Version string `json:"version"`
	Major   int    `json:"major"`
	Vendor  string `json:"vendor"`
	Source  string `json:"source"`
}

// JVMConfig is the persisted Java/Kotlin toolchain configuration. Empty
// values mean "auto-detect". It is intentionally separate from AndroidConfig:
// Android tooling has its own JDK/Gradle override and the two must not fight.
type JVMConfig struct {
	// JDKPath overrides the JDK used to run JDTLS / kotlin-lsp and the
	// bundled Java formatter/linter tools.
	JDKPath string `json:"jdkPath"`
	// GradlePath overrides Gradle discovery for projects that have no
	// wrapper. Projects with ./gradlew always use their own wrapper.
	GradlePath string `json:"gradlePath"`
	// KotlinLSPPath overrides the bundled Kotlin LSP directory.
	KotlinLSPPath string `json:"kotlinLspPath"`
	// GradleUserHome overrides GRADLE_USER_HOME (caches, daemon registry).
	GradleUserHome string `json:"gradleUserHome"`
	// Offline runs Gradle in --offline mode when true.
	Offline bool `json:"offline"`
	// KPMPath overrides KPM binary discovery.
	KPMPath string `json:"kpmPath"`
	// KPMOffline runs KPM commands with --offline.
	KPMOffline bool `json:"kpmOffline"`
}

var (
	jvmCfgMu sync.Mutex
	jdkCache struct {
		mu  sync.Mutex
		key string
		all []JDKInfo
	}
)

func jvmConfigPath() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "MervCode", "jvm.json"), nil
}

func loadJVMConfig() JVMConfig {
	path, err := jvmConfigPath()
	if err != nil {
		return JVMConfig{}
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return JVMConfig{}
	}
	var cfg JVMConfig
	if err := json.Unmarshal(data, &cfg); err != nil {
		jvmLog.Warnf("ignoring malformed %s: %v", path, err)
		return JVMConfig{}
	}
	return cfg
}

func saveJVMConfig(cfg JVMConfig) error {
	path, err := jvmConfigPath()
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

// JVMConfig returns the persisted Java/Kotlin configuration.
func (a *App) JVMConfig() JVMConfig {
	jvmCfgMu.Lock()
	defer jvmCfgMu.Unlock()
	return loadJVMConfig()
}

// SetJVMConfig validates and persists Java/Kotlin tool overrides. Empty values
// clear the override and fall back to auto-detection.
func (a *App) SetJVMConfig(cfg JVMConfig) (JVMConfig, error) {
	jvmCfgMu.Lock()
	defer jvmCfgMu.Unlock()

	cfg.JDKPath = strings.TrimSpace(cfg.JDKPath)
	cfg.GradlePath = strings.TrimSpace(cfg.GradlePath)
	cfg.KotlinLSPPath = strings.TrimSpace(cfg.KotlinLSPPath)
	cfg.GradleUserHome = strings.TrimSpace(cfg.GradleUserHome)

	if cfg.JDKPath != "" {
		info, err := os.Stat(cfg.JDKPath)
		if err != nil || !info.IsDir() {
			return JVMConfig{}, fmt.Errorf("JDK path is not a directory: %s", cfg.JDKPath)
		}
		jdk := inspectJDKHome(cfg.JDKPath, "configured")
		if jdk == nil {
			return JVMConfig{}, fmt.Errorf("%s does not look like a JDK (no bin/java or release file)", cfg.JDKPath)
		}
	}
	if cfg.GradlePath != "" {
		if info, err := os.Stat(cfg.GradlePath); err != nil || info.IsDir() {
			return JVMConfig{}, fmt.Errorf("Gradle path is not an executable file: %s", cfg.GradlePath)
		}
	}
	if cfg.KotlinLSPPath != "" {
		if info, err := os.Stat(cfg.KotlinLSPPath); err != nil || !info.IsDir() {
			return JVMConfig{}, fmt.Errorf("Kotlin LSP path is not a directory: %s", cfg.KotlinLSPPath)
		}
	}
	if cfg.KPMPath != "" {
		if info, err := os.Stat(cfg.KPMPath); err != nil || info.IsDir() {
			return JVMConfig{}, fmt.Errorf("KPM path is not an executable file: %s", cfg.KPMPath)
		}
	}

	if err := saveJVMConfig(cfg); err != nil {
		return JVMConfig{}, err
	}
	// A different JDK may change which servers are available.
	jdkCache.mu.Lock()
	jdkCache.key = ""
	jdkCache.mu.Unlock()
	invalidateKotlinCache()
	return loadJVMConfig(), nil
}

// DetectJDKs returns every Java installation MervCode can find, deduplicated
// by canonical home directory and sorted newest-first. The list is cached
// until the configured JDK changes; the underlying scan does not spawn any
// processes (it reads each candidate's `release` file).
func (a *App) DetectJDKs() []JDKInfo {
	cfg := loadJVMConfig()
	key := cfg.JDKPath + "\x00" + os.Getenv("JAVA_HOME")
	jdkCache.mu.Lock()
	if jdkCache.key == key && jdkCache.all != nil {
		out := append([]JDKInfo(nil), jdkCache.all...)
		jdkCache.mu.Unlock()
		return out
	}
	jdkCache.mu.Unlock()

	all := discoverJDKs(cfg)
	jdkCache.mu.Lock()
	jdkCache.key = key
	jdkCache.all = all
	jdkCache.mu.Unlock()
	return append([]JDKInfo(nil), all...)
}

// ResolveJDK returns the JDK MervCode should use for Java/Kotlin language
// tooling. Order: configured path, JAVA_HOME, PATH java, then the best
// discovered JDK. Returns a descriptive error when nothing usable exists.
func (a *App) ResolveJDK() (JDKInfo, error) {
	return resolveJDK(loadJVMConfig(), nil)
}

// resolveJavaRuntimeExecutable returns the java executable for bundled
// Java/Kotlin helper jars. It shares JDTLS's JDK resolution so a configured or
// discovered JDK works even when `java` is not on PATH.
func resolveJavaRuntimeExecutable() (string, error) {
	jdk, err := resolveJDK(loadJVMConfig(), nil)
	if err != nil {
		return "", err
	}
	return jdk.JavaExe, nil
}

// resolveJDKForProject picks the JDK for a project, honouring a project-local
// `org.gradle.java.home` (in gradle.properties) before the global choice.
func resolveJDKForProject(projectRoot string) (JDKInfo, error) {
	cfg := loadJVMConfig()
	var local []string
	if projectRoot != "" {
		if home := gradleJavaHomeFromProperties(projectRoot); home != "" {
			local = append(local, home)
		}
	}
	return resolveJDK(cfg, local)
}

// jdkCandidates lists every JDK MervCode knows about, most-preferred first:
// a project-local one, the configured path, JAVA_HOME, `java` on PATH, then
// whatever was discovered on disk. Duplicates (same home) are dropped. The
// order *is* the preference - callers pick the first candidate that satisfies
// what they need (see resolveJDK and resolveJDTLSRunJDK).
func jdkCandidates(cfg JVMConfig, extra []string) []JDKInfo {
	var candidates []JDKInfo
	seen := map[string]bool{}
	add := func(j *JDKInfo) {
		if j == nil {
			return
		}
		key := strings.ToLower(filepath.Clean(j.Home))
		if seen[key] {
			return
		}
		seen[key] = true
		candidates = append(candidates, *j)
	}

	for _, home := range extra {
		add(inspectJDKHome(home, "project"))
	}
	if cfg.JDKPath != "" {
		add(inspectJDKHome(cfg.JDKPath, "configured"))
	}
	if home := os.Getenv("JAVA_HOME"); home != "" {
		add(inspectJDKHome(home, "JAVA_HOME"))
	}
	if p, err := exec.LookPath(javaExecutableName()); err == nil {
		add(jdkFromJavaExecutable(p, "PATH"))
	}
	for _, j := range discoverJDKs(cfg) {
		j := j
		if j.Source == "configured" || j.Source == "JAVA_HOME" || j.Source == "PATH" {
			continue
		}
		add(&j)
	}
	return candidates
}

// resolveJDK picks the JDK to run language tooling. `extra` candidates are
// tried first, in order, without being persisted.
func resolveJDK(cfg JVMConfig, extra []string) (JDKInfo, error) {
	candidates := jdkCandidates(cfg, extra)

	if len(candidates) == 0 {
		return JDKInfo{}, fmt.Errorf("no JDK found. Install a JDK 17+ (https://adoptium.net/) and either put `java` on PATH, set JAVA_HOME, or choose a JDK in Settings → Languages → Java")
	}

	// Prefer a JDK the bundled JDTLS definitely supports, then the newest.
	// JDTLS 1.60 supports running on Java 17 through 25; older runtimes can
	// fail to load the platform (Java 8/11 are accepted but discouraged).
	sort.SliceStable(candidates, func(i, k int) bool {
		ri, rk := jdkRunRank(candidates[i]), jdkRunRank(candidates[k])
		if ri != rk {
			return ri < rk
		}
		return candidates[i].Major > candidates[k].Major
	})
	if candidates[0].Major < 17 {
		jvmLog.Warnf("selected JDK %s (%s) is older than 17; JDTLS may fail to start", candidates[0].Home, candidates[0].Version)
	}
	return candidates[0], nil
}

// describeJDKs renders a candidate list for an error message: "JDK 17 at
// /usr/lib/jvm/17, JDK 11 at ...".
func describeJDKs(candidates []JDKInfo) string {
	parts := make([]string, 0, len(candidates))
	for _, j := range candidates {
		parts = append(parts, fmt.Sprintf("JDK %d at %s", j.Major, j.Home))
	}
	return strings.Join(parts, ", ")
}

// jdkRunRank scores a JDK for running the language server (lower is better).
func jdkRunRank(j JDKInfo) int {
	switch {
	case j.Major >= 17 && j.Major <= 25:
		return 0 // supported runtime for bundled JDTLS
	case j.Major == 11:
		return 1
	case j.Major == 8:
		return 3
	case j.Major > 25:
		return 2 // newer than tested; usually works, but after LTS
	default:
		return 4
	}
}

func javaExecutableName() string {
	if runtime.GOOS == "windows" {
		return "java.exe"
	}
	return "java"
}

// mergeEnv applies overrides (KEY=value) on top of base, replacing existing
// keys instead of appending duplicates. `os/exec` passes the environment to
// the child verbatim, and POSIX getenv returns the *first* match, so appending
// overrides to os.Environ() would let an inherited JAVA_HOME silently win over
// the one the language server was resolved with.
func mergeEnv(base, overrides []string) []string {
	if len(overrides) == 0 {
		return base
	}
	out := make([]string, 0, len(base)+len(overrides))
	index := map[string]int{}
	for _, entry := range base {
		key := envKey(entry)
		if key == "" {
			out = append(out, entry)
			continue
		}
		index[key] = len(out)
		out = append(out, entry)
	}
	for _, entry := range overrides {
		key := envKey(entry)
		if key == "" {
			out = append(out, entry)
			continue
		}
		if i, ok := index[key]; ok {
			out[i] = entry
			continue
		}
		index[key] = len(out)
		out = append(out, entry)
	}
	return out
}

func envKey(entry string) string {
	i := strings.Index(entry, "=")
	if i <= 0 {
		return ""
	}
	key := entry[:i]
	if runtime.GOOS == "windows" {
		key = strings.ToUpper(key)
	}
	return key
}

func javacExecutableName() string {
	if runtime.GOOS == "windows" {
		return "javac.exe"
	}
	return "javac"
}

// jdkFromJavaExecutable maps a `java` binary path back to its home directory.
func jdkFromJavaExecutable(javaPath, source string) *JDKInfo {
	resolved := javaPath
	if r, err := filepath.EvalSymlinks(javaPath); err == nil {
		resolved = r
	}
	// <home>/bin/java and <home>/bin/java.exe
	bin := filepath.Dir(resolved)
	if strings.EqualFold(filepath.Base(bin), "bin") {
		return inspectJDKHome(filepath.Dir(bin), source)
	}
	// macOS bundle: .../Contents/Home/bin/java handled above.
	return inspectJDKHome(filepath.Dir(filepath.Dir(resolved)), source)
}

// inspectJDKHome validates a JDK home and reads its version metadata without
// spawning a process. Returns nil when the directory is not a JDK.
func inspectJDKHome(home, source string) *JDKInfo {
	if home == "" {
		return nil
	}
	home = filepath.Clean(home)
	javaExe := filepath.Join(home, "bin", javaExecutableName())
	if info, err := os.Stat(javaExe); err != nil || info.IsDir() {
		return nil
	}

	version, vendor := readJDKRelease(home)
	if version == "" {
		version, vendor = probeJavaVersion(javaExe)
	}
	major := parseJavaMajor(version)
	if major == 0 {
		return nil
	}
	return &JDKInfo{
		Home:    home,
		JavaExe: javaExe,
		Version: version,
		Major:   major,
		Vendor:  vendor,
		Source:  source,
	}
}

// readJDKRelease parses the `release` file that every modern JDK ships.
func readJDKRelease(home string) (version, vendor string) {
	data, err := os.ReadFile(filepath.Join(home, "release"))
	if err != nil {
		return "", ""
	}
	for _, line := range strings.Split(string(data), "\n") {
		line = strings.TrimSpace(line)
		switch {
		case strings.HasPrefix(line, "JAVA_VERSION="):
			version = strings.Trim(strings.TrimPrefix(line, "JAVA_VERSION="), `"`)
		case strings.HasPrefix(line, "IMPLEMENTOR="):
			vendor = strings.Trim(strings.TrimPrefix(line, "IMPLEMENTOR="), `"`)
		}
	}
	return version, vendor
}

var javaVersionRe = regexp.MustCompile(`version "([^"]+)"`)

// probeJavaVersion is the slow fallback used only when `release` is missing
// (very old or repackaged JDKs). It spawns `java -version` once.
func probeJavaVersion(javaExe string) (version, vendor string) {
	// A cold JVM can take a few seconds to print its version; 20s is far
	// beyond any real startup and still bounded.
	out, err := runWithTimeout(nil, slowProbeTimeout, javaExe, "-version")
	if err != nil && len(out) == 0 {
		return "", ""
	}
	text := string(out)
	if m := javaVersionRe.FindStringSubmatch(text); m != nil {
		version = m[1]
	}
	for _, line := range strings.Split(text, "\n") {
		if strings.Contains(line, "Runtime Environment") || strings.Contains(line, "VM (") {
			parts := strings.SplitN(line, "(", 2)
			if len(parts) == 2 {
				vendor = strings.TrimSuffix(strings.TrimSpace(parts[0]), "Runtime Environment")
			}
			break
		}
	}
	return version, vendor
}

// parseJavaMajor turns a JVM version string into its major version:
// "1.8.0_382" -> 8, "11.0.22" -> 11, "21.0.13+2" -> 21, "25-ea" -> 25.
func parseJavaMajor(version string) int {
	v := strings.TrimSpace(version)
	if v == "" {
		return 0
	}
	// Strip build metadata and pre-release suffixes.
	for _, sep := range []string{"+", "-"} {
		if i := strings.Index(v, sep); i > 0 {
			v = v[:i]
		}
	}
	parts := strings.Split(v, ".")
	if len(parts) >= 2 && parts[0] == "1" {
		n, _ := strconv.Atoi(parts[1])
		return n
	}
	n, _ := strconv.Atoi(parts[0])
	return n
}

// discoverJDKs scans the usual installation roots plus a MervCode-managed
// directory. It never executes anything; candidates without a readable
// version are skipped.
func discoverJDKs(cfg JVMConfig) []JDKInfo {
	var roots []string
	addRoot := func(p string) {
		if p == "" {
			return
		}
		roots = append(roots, filepath.Clean(p))
	}

	addRoot(cfg.JDKPath)
	addRoot(os.Getenv("JAVA_HOME"))

	home, _ := os.UserHomeDir()
	cache, _ := os.UserCacheDir()
	data, _ := os.UserConfigDir()

	switch runtime.GOOS {
	case "windows":
		for _, base := range []string{
			`C:\Program Files\Java`,
			`C:\Program Files\Eclipse Adoptium`,
			`C:\Program Files\Microsoft`,
			`C:\Program Files\Zulu`,
			`C:\Program Files\BellSoft`,
			`C:\Program Files\Amazon Corretto`,
			`C:\Program Files\Semeru`,
		} {
			addRoot(base)
		}
		if local := os.Getenv("LOCALAPPDATA"); local != "" {
			addRoot(filepath.Join(local, "Programs", "Eclipse Adoptium"))
			addRoot(filepath.Join(local, "Programs", "Microsoft"))
			addRoot(filepath.Join(local, "Programs", "Zulu"))
		}
		addRoot(filepath.Join(home, ".jdks"))
	case "darwin":
		addRoot("/Library/Java/JavaVirtualMachines")
		addRoot(filepath.Join(home, "Library/Java/JavaVirtualMachines"))
		addRoot(filepath.Join(home, ".jdks"))
	default:
		addRoot("/usr/lib/jvm")
		addRoot("/usr/lib64/jvm")
		addRoot("/usr/java")
		addRoot("/opt/java")
		addRoot("/opt/jdk")
		addRoot(filepath.Join(home, ".jdks"))
		addRoot(filepath.Join(home, ".sdkman/candidates/java"))
		addRoot(filepath.Join(home, "java"))
	}

	// MervCode-managed JDKs (used by the installer when no system JDK exists).
	if data != "" {
		addRoot(filepath.Join(data, "MervCode", "jdks"))
	}
	if cache != "" {
		addRoot(filepath.Join(cache, "MervCode", "jdks"))
	}
	if home != "" {
		addRoot(filepath.Join(home, ".local/share/MervCode/jdks"))
	}

	var out []JDKInfo
	seen := map[string]bool{}

	// A root may itself be a JDK home (JAVA_HOME, configured path, sdkman
	// `current` symlink) or a directory of JDK homes.
	var visit func(path string, depth int)
	visit = func(path string, depth int) {
		if path == "" || seen[strings.ToLower(path)] {
			return
		}
		seen[strings.ToLower(path)] = true
		if jdk := inspectJDKHome(path, "detected"); jdk != nil {
			out = append(out, *jdk)
			return
		}
		if depth <= 0 {
			return
		}
		entries, err := os.ReadDir(path)
		if err != nil {
			return
		}
		for _, e := range entries {
			// Containers on macOS need one extra level (…/Contents/Home).
			candidate := filepath.Join(path, e.Name())
			if !e.IsDir() && e.Type()&os.ModeSymlink == 0 {
				continue
			}
			visit(candidate, depth-1)
		}
	}

	for _, root := range roots {
		if root == "" {
			continue
		}
		if strings.EqualFold(filepath.Base(root), "Contents") {
			visit(root, 0)
			continue
		}
		// macOS bundles: <root>/<name>.jdk/Contents/Home
		visit(root, 2)
		entries, _ := os.ReadDir(root)
		for _, e := range entries {
			contents := filepath.Join(root, e.Name(), "Contents", "Home")
			if info, err := os.Stat(contents); err == nil && info.IsDir() {
				visit(contents, 0)
			}
		}
	}

	sort.SliceStable(out, func(i, k int) bool {
		if out[i].Major != out[k].Major {
			return out[i].Major > out[k].Major
		}
		return out[i].Home < out[k].Home
	})
	return out
}

// gradleJavaHomeFromProperties reads org.gradle.java.home from the project's
// gradle.properties (root project only, which is what Gradle itself does).
func gradleJavaHomeFromProperties(projectRoot string) string {
	data, err := os.ReadFile(filepath.Join(projectRoot, "gradle.properties"))
	if err != nil {
		return ""
	}
	for _, line := range strings.Split(string(data), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") || strings.HasPrefix(line, "!") {
			continue
		}
		key, value, ok := strings.Cut(line, "=")
		if !ok {
			key, value, ok = strings.Cut(line, ":")
		}
		if !ok {
			continue
		}
		if strings.TrimSpace(key) == "org.gradle.java.home" {
			return strings.TrimSpace(strings.ReplaceAll(value, `\:`, ":"))
		}
	}
	return ""
}
