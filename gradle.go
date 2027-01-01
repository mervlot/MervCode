package main

import (
	"archive/zip"
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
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
// Gradle integration.
//
// The project's own ./gradlew is always preferred: it pins the exact Gradle
// version the project was authored with. A user-configured Gradle, a
// MervCode-managed Gradle (installed on demand) and finally PATH `gradle` are
// fallbacks for projects that have no wrapper. We never rewrite or remove a
// project's wrapper.
//
// Language intelligence (dependency resolution, source sets, compile errors)
// is produced by JDTLS's embedded Buildship, which talks to Gradle through the
// official Tooling API. This file covers the *action* side: running tasks,
// showing output, cancelling, and turning Gradle's failures into actionable
// messages.
// ============================================================================

// GradleStatus describes how Gradle would be invoked for a project.
type GradleStatus struct {
	ProjectRoot string `json:"projectRoot"`
	Available   bool   `json:"available"`
	Command     string `json:"command"`
	Source      string `json:"source"` // wrapper | configured | managed | PATH
	Version     string `json:"version,omitempty"`
	Wrapper     string `json:"wrapper,omitempty"`
	JavaHome    string `json:"javaHome,omitempty"`
	Offline     bool   `json:"offline"`
	Error       string `json:"error,omitempty"`
}

// GradleError is one classified Gradle failure with a user-facing hint.
type GradleError struct {
	Kind    string `json:"kind"` // jdk | gradle-version | dependency | network | build-script | task | unknown
	Message string `json:"message"`
	Hint    string `json:"hint,omitempty"`
}

// GradleResult is the outcome of one Gradle invocation.
type GradleResult struct {
	OK         bool          `json:"ok"`
	RunID      string        `json:"runId"`
	Command    string        `json:"command"`
	Output     string        `json:"output"`
	ExitCode   int           `json:"exitCode"`
	DurationMs int64         `json:"durationMs"`
	Errors     []GradleError `json:"errors"`
	TimedOut   bool          `json:"timedOut"`
	Cancelled  bool          `json:"cancelled"`
}

// GradleModule is one project in a multi-project build.
type GradleModule struct {
	Path string `json:"path"` // ":app" or ":"
	Name string `json:"name"`
	Dir  string `json:"dir"`
}

// GradleProjectInfo is the lightweight model shown in the Gradle panel.
type GradleProjectInfo struct {
	Root      string         `json:"root"`
	IsGradle  bool           `json:"isGradle"`
	Status    GradleStatus   `json:"status"`
	Modules   []GradleModule `json:"modules"`
	BuildFile string         `json:"buildFile,omitempty"`
	Settings  string         `json:"settingsFile,omitempty"`
}

var (
	gradleMu        sync.Mutex
	gradleCancel    context.CancelFunc
	gradleCancelled bool
	gradleVersion   struct {
		mu    sync.Mutex
		cache map[string]string
	}
	gradleInstallMu sync.Mutex
)

const (
	gradleMaxOutput          = 8 << 20
	maxArchiveEntries        = 100000
	maxArchiveExtractedBytes = int64(4) << 30 // 4 GiB
	maxDownloadProgressBytes = int64(2) << 30 // 2 GiB
)

func gradleVersionCache() map[string]string {
	if gradleVersion.cache == nil {
		gradleVersion.cache = map[string]string{}
	}
	return gradleVersion.cache
}

func gradleWrapperPath(root string) string {
	for _, name := range []string{"gradlew", "gradlew.bat"} {
		candidate := filepath.Join(root, name)
		if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
			return candidate
		}
	}
	return ""
}

func hasGradleProject(root string) bool {
	if root == "" {
		return false
	}
	if gradleWrapperPath(root) != "" {
		return true
	}
	for _, name := range []string{
		"settings.gradle", "settings.gradle.kts",
		"build.gradle", "build.gradle.kts",
	} {
		if info, err := os.Stat(filepath.Join(root, name)); err == nil && !info.IsDir() {
			return true
		}
	}
	return false
}

// managedGradleRoot is where MervCode installs Gradle distributions it manages
// itself (never shared with, or substituted for, a project wrapper).
func managedGradleRoot() string {
	if home, err := os.UserHomeDir(); err == nil {
		return filepath.Join(home, ".local", "share", "MervCode", "gradle")
	}
	return ""
}

// managedGradleVersions returns installed managed Gradle versions, newest
// first.
func managedGradleVersions() []string {
	root := managedGradleRoot()
	if root == "" {
		return nil
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		return nil
	}
	var versions []string
	for _, e := range entries {
		if !e.IsDir() || !strings.HasPrefix(e.Name(), "gradle-") {
			continue
		}
		bin := filepath.Join(root, e.Name(), "bin", gradleExecutableName())
		if info, err := os.Stat(bin); err == nil && !info.IsDir() {
			versions = append(versions, strings.TrimPrefix(e.Name(), "gradle-"))
		}
	}
	sort.Slice(versions, func(i, j int) bool { return compareVersions(versions[i], versions[j]) > 0 })
	return versions
}

func managedGradleCommand(version string) string {
	root := managedGradleRoot()
	if root == "" || version == "" {
		return ""
	}
	return filepath.Join(root, "gradle-"+version, "bin", gradleExecutableName())
}

func gradleExecutableName() string {
	if runtime.GOOS == "windows" {
		return "gradle.bat"
	}
	return "gradle"
}

// compareVersions compares dotted numeric versions ("9.9.4" > "8.14").
func compareVersions(a, b string) int {
	pa := strings.Split(a, ".")
	pb := strings.Split(b, ".")
	for i := 0; i < len(pa) || i < len(pb); i++ {
		var na, nb int
		if i < len(pa) {
			fmt.Sscanf(pa[i], "%d", &na)
		}
		if i < len(pb) {
			fmt.Sscanf(pb[i], "%d", &nb)
		}
		if na != nb {
			if na > nb {
				return 1
			}
			return -1
		}
	}
	return 0
}

// detectGradle resolves how Gradle would be run, without spawning a process.
func detectGradle(projectRoot string) GradleStatus {
	cfg := loadJVMConfig()
	status := GradleStatus{
		ProjectRoot: projectRoot,
		Offline:     cfg.Offline,
	}

	if jdk, err := resolveJDK(cfg, nil); err == nil {
		status.JavaHome = jdk.Home
	}

	if projectRoot != "" {
		if wrapper := gradleWrapperPath(projectRoot); wrapper != "" {
			status.Wrapper = wrapper
			status.Command = wrapper
			status.Source = "wrapper"
			status.Available = true
			return status
		}
	}

	if cfg.GradlePath != "" {
		if info, err := os.Stat(cfg.GradlePath); err == nil && !info.IsDir() {
			status.Command = cfg.GradlePath
			status.Source = "configured"
			status.Available = true
			return status
		}
		status.Error = "configured Gradle path does not exist: " + cfg.GradlePath
	}

	if versions := managedGradleVersions(); len(versions) > 0 {
		status.Command = managedGradleCommand(versions[0])
		status.Source = "managed"
		status.Available = true
		return status
	}

	if p, err := exec.LookPath(gradleExecutableName()); err == nil {
		status.Command = p
		status.Source = "PATH"
		status.Available = true
		return status
	}

	if status.Error == "" {
		status.Error = "Gradle not found. Add a Gradle wrapper to the project, install Gradle, or install MervCode's managed Gradle."
	}
	return status
}

// gradleCommandArgs prepares an invocation. Windows wrapper scripts need
// cmd.exe; everything else is executed directly.
func gradleCommandAndPrefix(status GradleStatus) (string, []string, error) {
	command := status.Command
	if command == "" {
		return "", nil, errors.New(status.Error)
	}
	base := filepath.Base(command)
	if strings.EqualFold(base, "gradlew.bat") {
		if runtime.GOOS != "windows" {
			return "", nil, fmt.Errorf("Windows Gradle wrapper cannot run on %s: %s", runtime.GOOS, command)
		}
		return "cmd.exe", []string{"/c", command}, nil
	}
	if runtime.GOOS == "windows" && strings.EqualFold(base, "gradle.bat") {
		return "cmd.exe", []string{"/c", command}, nil
	}
	return command, nil, nil
}

// gradleEnv builds the child environment: selected JDK, Android SDK (if any),
// configured GRADLE_USER_HOME, and a daemon registry that is not shared with
// unrelated Gradle installations.
func gradleEnvForProject(projectRoot string) []string {
	env := os.Environ()
	cfg := loadJVMConfig()

	set := func(key, value string) {
		if value == "" {
			return
		}
		for i, e := range env {
			if strings.HasPrefix(e, key+"=") {
				env[i] = key + "=" + value
				return
			}
		}
		env = append(env, key+"="+value)
	}

	if jdk, err := resolveJDKForProject(projectRoot); err == nil {
		set("JAVA_HOME", jdk.Home)
		set("PATH", filepath.Join(jdk.Home, "bin")+string(os.PathListSeparator)+os.Getenv("PATH"))
	}
	if cfg.GradleUserHome != "" {
		set("GRADLE_USER_HOME", cfg.GradleUserHome)
	}

	// Android projects need ANDROID_HOME; reuse the existing Android detection
	// but never override an explicit user value.
	if sdk, javaHome := androidSDKEnv(); sdk != "" {
		setDefault := func(key, value string) {
			if os.Getenv(key) != "" || value == "" {
				return
			}
			env = append(env, key+"="+value)
		}
		setDefault("ANDROID_HOME", sdk)
		setDefault("ANDROID_SDK_ROOT", sdk)
		if javaHome != "" && os.Getenv("JAVA_HOME") == "" {
			env = append(env, "JAVA_HOME="+javaHome)
		}
	}

	return env
}

// GradleInfo returns the project/version information without running a build.
func (a *App) GradleInfo(projectRoot string) GradleProjectInfo {
	root, err := absoluteDirectory(projectRoot)
	if err != nil {
		return GradleProjectInfo{Root: projectRoot, Status: detectGradle(projectRoot)}
	}
	info := GradleProjectInfo{
		Root:     root,
		IsGradle: hasGradleProject(root),
		Status:   detectGradle(root),
	}
	for _, name := range []string{"build.gradle.kts", "build.gradle"} {
		if p := filepath.Join(root, name); fileExists(p) {
			info.BuildFile = p
			break
		}
	}
	for _, name := range []string{"settings.gradle.kts", "settings.gradle"} {
		if p := filepath.Join(root, name); fileExists(p) {
			info.Settings = p
			break
		}
	}
	info.Modules = discoverGradleModules(root)
	if info.Status.Available {
		info.Status.Version = gradleVersionOf(info.Status)
	}
	return info
}

func fileExists(p string) bool {
	info, err := os.Stat(p)
	return err == nil && !info.IsDir()
}

// gradleVersionOf runs `gradle --version` once per command path and caches the
// result; the Gradle version is stable for the lifetime of the process.
func gradleVersionOf(status GradleStatus) string {
	if status.Command == "" {
		return ""
	}
	gradleVersion.mu.Lock()
	cache := gradleVersionCache()
	if v, ok := cache[status.Command]; ok {
		gradleVersion.mu.Unlock()
		return v
	}
	gradleVersion.mu.Unlock()

	command, prefix, err := gradleCommandAndPrefix(status)
	if err != nil {
		return ""
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	args := append(append([]string{}, prefix...), "--version")
	out, err := exec.CommandContext(ctx, command, args...).Output()
	if err != nil {
		return ""
	}
	version := ""
	for _, line := range strings.Split(string(out), "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "Gradle ") {
			version = strings.TrimSpace(strings.TrimPrefix(line, "Gradle "))
			break
		}
	}
	gradleVersion.mu.Lock()
	cache[status.Command] = version
	gradleVersion.mu.Unlock()
	return version
}

// discoverGradleModules reads settings.gradle(.kts) include statements. It is
// deliberately static: no build is executed just to populate a tree.
func discoverGradleModules(root string) []GradleModule {
	modules := []GradleModule{{Path: ":", Name: filepath.Base(root), Dir: root}}
	if root == "" {
		return modules
	}
	var settings string
	for _, name := range []string{"settings.gradle.kts", "settings.gradle"} {
		p := filepath.Join(root, name)
		if fileExists(p) {
			settings = p
			break
		}
	}
	if settings == "" {
		return modules
	}
	data, err := os.ReadFile(settings)
	if err != nil {
		return modules
	}
	includeRe := regexp.MustCompile(`(?m)^\s*include\s*\(?\s*([^\n)]*)`)
	for _, m := range includeRe.FindAllStringSubmatch(string(data), -1) {
		for _, part := range strings.Split(m[1], ",") {
			part = strings.TrimSpace(part)
			if part == "" {
				continue
			}
			if i := strings.Index(part, "//"); i >= 0 {
				part = strings.TrimSpace(part[:i])
			}
			part = strings.Trim(part, `"'`)
			part = strings.TrimPrefix(part, ":")
			if part == "" {
				continue
			}
			dir := filepath.Join(root, filepath.FromSlash(strings.ReplaceAll(part, ":", "/")))
			modules = append(modules, GradleModule{
				Path: ":" + strings.ReplaceAll(part, "/", ":"),
				Name: filepath.Base(dir),
				Dir:  dir,
			})
		}
	}
	// Composite builds (includeBuild) are listed separately by Gradle; keep the
	// tree honest rather than guessing at their project names.
	return modules
}

// classifyGradleOutput turns common Gradle failure text into actionable
// errors. It is shared by build, test and sync.
func classifyGradleOutput(output string, exitCode int, timedOut, cancelled bool) []GradleError {
	var errs []GradleError
	seen := map[string]bool{}
	add := func(e GradleError) {
		key := e.Kind + "|" + e.Message
		if seen[key] {
			return
		}
		seen[key] = true
		errs = append(errs, e)
	}

	lower := strings.ToLower(output)
	switch {
	case timedOut:
		add(GradleError{Kind: "timeout", Message: "Gradle did not finish before the timeout.", Hint: "Dependency downloads may be blocked. Try offline mode or check your network/proxy settings."})
	case cancelled:
		add(GradleError{Kind: "cancelled", Message: "Gradle run was cancelled."})
	}

	if strings.Contains(lower, "unsupported class file major version") ||
		strings.Contains(lower, "has been compiled by a more recent version of the java runtime") ||
		strings.Contains(lower, "gradle requires java") {
		add(GradleError{
			Kind:    "gradle-version",
			Message: "This Gradle version cannot run on the selected JDK.",
			Hint:    "Update the project's Gradle wrapper (./gradlew wrapper --gradle-version <version>) or select a compatible JDK in Settings → Languages → Java.",
		})
	}
	if strings.Contains(lower, "no matching toolchains found") ||
		strings.Contains(lower, "jdk '") && strings.Contains(lower, "' not found") ||
		strings.Contains(lower, "unable to locate a java runtime") ||
		strings.Contains(lower, "java_home is not set") {
		add(GradleError{
			Kind:    "jdk",
			Message: "The build requires a JDK that is not installed or not discoverable.",
			Hint:    "Install the required JDK, set JAVA_HOME, or pin org.gradle.java.home in gradle.properties.",
		})
	}
	if strings.Contains(lower, "could not resolve all") ||
		strings.Contains(lower, "could not resolve ") ||
		strings.Contains(lower, "could not find ") && strings.Contains(lower, "artifact") {
		add(GradleError{
			Kind:    "dependency",
			Message: "Some dependencies could not be resolved.",
			Hint:    "Check the repository declarations in settings.gradle(.kts). If the network is restricted, enable offline mode or configure a reachable mirror.",
		})
	}
	if strings.Contains(lower, "could not get ") ||
		strings.Contains(lower, "connection timed out") ||
		strings.Contains(lower, "unknown host") ||
		strings.Contains(lower, "network is unreachable") ||
		strings.Contains(lower, "sslhandshakeexception") {
		add(GradleError{
			Kind:    "network",
			Message: "Gradle could not reach a repository or distribution server.",
			Hint:    "Verify connectivity/proxy settings, or run in offline mode when the dependencies are already cached.",
		})
	}
	if strings.Contains(lower, "startup failed") ||
		strings.Contains(lower, "could not compile build file") ||
		strings.Contains(lower, "script compilation error") ||
		strings.Contains(lower, "unresolved reference:") {
		add(GradleError{
			Kind:    "build-script",
			Message: "The Gradle build script failed to compile.",
			Hint:    "Fix the reported build.gradle(.kts)/settings.gradle(.kts) error and run again.",
		})
	}
	if strings.Contains(lower, "failed") && exitCode != 0 && len(errs) == 0 {
		add(GradleError{
			Kind:    "task",
			Message: "One or more Gradle tasks failed.",
			Hint:    "See the build output above for the failing task and stack trace.",
		})
	}
	return errs
}

// runGradle executes Gradle in projectRoot, streaming output as
// `gradle:output` events and returning the collected result. Only one Gradle
// run may be active at a time so a second click cannot spawn a duplicate
// daemon/build.
func (a *App) runGradle(projectRoot string, extraArgs []string, timeout time.Duration) (GradleResult, error) {
	root, err := absoluteDirectory(projectRoot)
	if err != nil {
		return GradleResult{}, err
	}
	status := detectGradle(root)
	if !status.Available {
		return GradleResult{}, errors.New(status.Error)
	}
	command, prefix, err := gradleCommandAndPrefix(status)
	if err != nil {
		return GradleResult{}, err
	}

	args := append([]string{}, prefix...)
	args = append(args, extraArgs...)
	args = append(args, "--console=plain")
	if status.Offline {
		args = append(args, "--offline")
	}

	gradleMu.Lock()
	if gradleCancel != nil {
		gradleMu.Unlock()
		return GradleResult{}, errors.New("a Gradle task is already running")
	}
	ctx, cancel := context.WithCancel(a.baseContext())
	gradleCancel = cancel
	gradleCancelled = false
	gradleMu.Unlock()
	defer func() {
		cancel()
		gradleMu.Lock()
		gradleCancel = nil
		gradleMu.Unlock()
	}()

	cmd := exec.CommandContext(ctx, command, args...)
	configureProcessTree(cmd)
	cmd.Dir = root
	cmd.Env = gradleEnvForProject(root)

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return GradleResult{}, err
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return GradleResult{}, err
	}

	runID := fmt.Sprintf("gradle-%d", time.Now().UnixNano())
	var mu sync.Mutex
	var output strings.Builder
	appendChunk := func(chunk string) {
		wailsRuntime.EventsEmit(a.ctx, "gradle:output", map[string]any{"runId": runID, "chunk": chunk})
		mu.Lock()
		if output.Len() < gradleMaxOutput {
			output.WriteString(chunk)
		}
		mu.Unlock()
	}

	var wg sync.WaitGroup
	read := func(r io.Reader) {
		defer wg.Done()
		scanner := bufio.NewScanner(r)
		scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
		for scanner.Scan() {
			appendChunk(scanner.Text() + "\n")
		}
	}
	wg.Add(2)
	go read(stdout)
	go read(stderr)

	started := time.Now()
	if err := cmd.Start(); err != nil {
		return GradleResult{}, fmt.Errorf("start Gradle: %w", err)
	}
	gradleLog.Infof("run %q: %s", root, strings.Join(append([]string{command}, args...), " "))

	waitDone := make(chan error, 1)
	go func() {
		defer loggingRecover("gradle-wait")
		wg.Wait()
		waitDone <- cmd.Wait()
	}()

	var waitErr error
	timedOut := false
	select {
	case waitErr = <-waitDone:
	case <-time.After(timeout):
		timedOut = true
		cancel()
		waitErr = <-waitDone
	}

	result := GradleResult{
		RunID:      runID,
		Command:    strings.Join(append([]string{command}, args...), " "),
		Output:     output.String(),
		DurationMs: time.Since(started).Milliseconds(),
		TimedOut:   timedOut,
	}
	if !timedOut {
		gradleMu.Lock()
		result.Cancelled = gradleCancelled
		gradleMu.Unlock()
	}
	if waitErr != nil {
		var exitErr *exec.ExitError
		if errors.As(waitErr, &exitErr) {
			result.ExitCode = exitErr.ExitCode()
		} else if timedOut {
			result.ExitCode = -1
		} else {
			result.ExitCode = 1
			if result.Output == "" {
				result.Output = waitErr.Error()
			}
		}
	}
	result.OK = waitErr == nil && !timedOut
	result.Errors = classifyGradleOutput(result.Output, result.ExitCode, timedOut, result.Cancelled)

	wailsRuntime.EventsEmit(a.ctx, "gradle:done", map[string]any{
		"runId":  runID,
		"ok":     result.OK,
		"errors": result.Errors,
	})
	if result.OK {
		gradleLog.Infof("run %q finished in %s", root, time.Since(started))
	} else {
		gradleLog.Warnf("run %q failed (exit %d) in %s", root, result.ExitCode, time.Since(started))
	}
	return result, nil
}

// GradleBuild runs one or more tasks (default: build).
func (a *App) GradleBuild(projectRoot string, tasks []string) (GradleResult, error) {
	return a.runGradleTasks(projectRoot, tasks, "build")
}

// GradleTest runs the test task (plus any explicit tasks).
func (a *App) GradleTest(projectRoot string, tasks []string) (GradleResult, error) {
	return a.runGradleTasks(projectRoot, tasks, "test")
}

// GradleClean runs `clean`.
func (a *App) GradleClean(projectRoot string) (GradleResult, error) {
	return a.runGradle(projectRoot, []string{"clean"}, 10*time.Minute)
}

func (a *App) runGradleTasks(projectRoot string, tasks []string, fallback string) (GradleResult, error) {
	cleaned := make([]string, 0, len(tasks))
	for _, task := range tasks {
		task = strings.TrimSpace(task)
		if task == "" {
			continue
		}
		if !regexp.MustCompile(`^[A-Za-z0-9_:\-.]+$`).MatchString(task) {
			return GradleResult{}, fmt.Errorf("invalid Gradle task name %q", task)
		}
		cleaned = append(cleaned, task)
	}
	if len(cleaned) == 0 {
		cleaned = []string{fallback}
	}
	return a.runGradle(projectRoot, cleaned, 30*time.Minute)
}

// GradleCancel stops the active Gradle run.
func (a *App) GradleCancel() bool {
	gradleMu.Lock()
	defer gradleMu.Unlock()
	if gradleCancel == nil {
		return false
	}
	gradleCancelled = true
	gradleCancel()
	return true
}

// GradleTasks lists task names by parsing `gradle tasks --all`.
func (a *App) GradleTasks(projectRoot string) ([]string, error) {
	result, err := a.runGradle(projectRoot, []string{"tasks", "--all"}, 5*time.Minute)
	if err != nil {
		return nil, err
	}
	if !result.OK {
		if len(result.Errors) > 0 {
			return nil, errors.New(result.Errors[0].Message + ": " + result.Errors[0].Hint)
		}
		return nil, fmt.Errorf("gradle tasks failed (exit %d)", result.ExitCode)
	}
	seen := map[string]bool{}
	var tasks []string
	re := regexp.MustCompile(`^([A-Za-z0-9_:-]+)\s+-\s+`)
	for _, line := range strings.Split(result.Output, "\n") {
		if m := re.FindStringSubmatch(strings.TrimSpace(line)); m != nil {
			if !seen[m[1]] {
				seen[m[1]] = true
				tasks = append(tasks, m[1])
			}
		}
	}
	return tasks, nil
}

// GradleSync validates the build by asking Gradle for its project list. It is
// the action equivalent of "reload the project": the language server performs
// the real import, while this surfaces sync failures in the UI.
func (a *App) GradleSync(projectRoot string) (GradleResult, error) {
	result, err := a.runGradle(projectRoot, []string{"projects"}, 10*time.Minute)
	if err != nil {
		return GradleResult{}, err
	}
	if result.OK {
		result.Output += "\n" + modulesAsText(discoverGradleModules(projectRoot))
	}
	return result, nil
}

func modulesAsText(modules []GradleModule) string {
	var b strings.Builder
	b.WriteString("MervCode project model:\n")
	for _, m := range modules {
		b.WriteString("  " + m.Path + " (" + m.Dir + ")\n")
	}
	return b.String()
}

// GradleInstall downloads and installs a MervCode-managed Gradle distribution.
// The archive is verified against Gradle's published SHA-256 checksum before
// extraction. Progress is emitted as `gradle:installProgress` events.
func (a *App) GradleInstall(version string) (GradleStatus, error) {
	version = strings.TrimSpace(version)
	if version == "" {
		version = "9.9.4"
	}
	if !regexp.MustCompile(`^[0-9]+\.[0-9]+(\.[0-9]+)?$`).MatchString(version) {
		return GradleStatus{}, fmt.Errorf("invalid Gradle version %q", version)
	}
	root := managedGradleRoot()
	if root == "" {
		return GradleStatus{}, errors.New("cannot resolve a home directory for managed Gradle")
	}

	gradleInstallMu.Lock()
	defer gradleInstallMu.Unlock()

	target := filepath.Join(root, "gradle-"+version)
	bin := filepath.Join(target, "bin", gradleExecutableName())
	if fileExists(bin) {
		return detectGradle(""), nil
	}
	if err := os.MkdirAll(root, 0o755); err != nil {
		return GradleStatus{}, err
	}

	// downloads.gradle.org is Gradle's canonical CDN; services.gradle.org is
	// the documented alias that redirects to it. Try the CDN directly first
	// (it avoids the redirect that some proxies truncate), then the alias.
	bases := []string{
		fmt.Sprintf("https://downloads.gradle.org/distributions/gradle-%s-bin.zip", version),
		fmt.Sprintf("https://services.gradle.org/distributions/gradle-%s-bin.zip", version),
	}

	emit := func(status, message string, percent int) {
		wailsRuntime.EventsEmit(a.ctx, "gradle:installProgress", map[string]any{
			"status": status, "message": message, "percent": percent,
		})
	}
	emit("downloading", "Fetching Gradle "+version+"…", 0)

	var wantSum string
	var lastErr error
	for _, base := range bases {
		sum, err := fetchText(base + ".sha256")
		if err != nil {
			lastErr = err
			continue
		}
		if fields := strings.Fields(sum); len(fields) > 0 {
			wantSum = fields[0]
			break
		}
	}
	if wantSum == "" {
		return GradleStatus{}, fmt.Errorf("fetch Gradle checksum: %w", lastErr)
	}

	tmp := filepath.Join(root, "gradle-"+version+".zip.part")
	var downloadErr error
	for _, base := range bases {
		downloadErr = downloadWithProgress(a.ctx, base, tmp, func(read, total int64) {
			percent := 0
			if total > 0 {
				percent = int(read * 100 / total)
			}
			emit("downloading", fmt.Sprintf("Downloading Gradle %s (%d%%)", version, percent), percent)
		})
		if downloadErr == nil {
			break
		}
		os.Remove(tmp)
	}
	if downloadErr != nil {
		return GradleStatus{}, fmt.Errorf("download Gradle: %w", downloadErr)
	}

	emit("verifying", "Verifying Gradle archive…", 100)
	gotSum, err := fileSHA256(tmp)
	if err != nil {
		os.Remove(tmp)
		return GradleStatus{}, err
	}
	if !strings.EqualFold(gotSum, wantSum) {
		os.Remove(tmp)
		return GradleStatus{}, fmt.Errorf("Gradle archive checksum mismatch: got %s, want %s", gotSum, wantSum)
	}

	emit("extracting", "Extracting Gradle…", 100)
	if err := unzip(tmp, root); err != nil {
		os.Remove(tmp)
		return GradleStatus{}, fmt.Errorf("extract Gradle: %w", err)
	}
	os.Remove(tmp)

	if !fileExists(bin) {
		return GradleStatus{}, fmt.Errorf("Gradle archive did not contain %s", bin)
	}
	gradleVersion.mu.Lock()
	delete(gradleVersionCache(), bin)
	gradleVersion.mu.Unlock()
	emit("done", "Gradle "+version+" installed", 100)
	return detectGradle(""), nil
}

func requireHTTPSURL(rawURL string) error {
	if !strings.HasPrefix(strings.ToLower(strings.TrimSpace(rawURL)), "https://") {
		return fmt.Errorf("refusing non-HTTPS URL: %s", rawURL)
	}
	return nil
}

func httpsOnlyCheckRedirect(req *http.Request, via []*http.Request) error {
	if len(via) >= 10 {
		return fmt.Errorf("too many redirects")
	}
	if !strings.HasPrefix(strings.ToLower(req.URL.Scheme), "https") {
		return fmt.Errorf("refusing redirect to non-HTTPS URL: %s", req.URL)
	}
	return nil
}

func fetchText(url string) (string, error) {
	if err := requireHTTPSURL(url); err != nil {
		return "", err
	}
	client := &http.Client{Timeout: 60 * time.Second, CheckRedirect: httpsOnlyCheckRedirect}
	resp, err := client.Get(url)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 4096))
	return string(data), err
}

func downloadWithProgress(ctx context.Context, url, dest string, progress func(read, total int64)) error {
	if err := requireHTTPSURL(url); err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	client := &http.Client{Timeout: 30 * time.Minute, CheckRedirect: httpsOnlyCheckRedirect}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	if resp.ContentLength > maxDownloadProgressBytes {
		return fmt.Errorf("download exceeds maximum size (%d bytes)", resp.ContentLength)
	}
	tmp := dest + ".download"
	f, err := os.Create(tmp)
	if err != nil {
		return err
	}
	complete := false
	defer func() {
		if !complete {
			_ = f.Close()
			_ = os.Remove(tmp)
		}
	}()

	var read int64
	buf := make([]byte, 256*1024)
	last := time.Now()
	for {
		n, rerr := resp.Body.Read(buf)
		if n > 0 {
			read += int64(n)
			if read > maxDownloadProgressBytes {
				return fmt.Errorf("download exceeds maximum size (%d bytes)", maxDownloadProgressBytes)
			}
			if _, werr := f.Write(buf[:n]); werr != nil {
				return werr
			}
			if time.Since(last) > 500*time.Millisecond {
				if progress != nil {
					progress(read, resp.ContentLength)
				}
				last = time.Now()
			}
		}
		if rerr == io.EOF {
			break
		}
		if rerr != nil {
			return rerr
		}
	}
	if progress != nil {
		progress(read, resp.ContentLength)
	}
	if err := f.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmp, dest); err != nil {
		return err
	}
	complete = true
	return nil
}

func fileSHA256(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// unzip extracts a Gradle/Go distribution archive, preserving the executable
// bit on Unix so bundled scripts stay runnable. It rejects traversal, links,
// special files, and archives that exceed the entry/size safety limits.
func unzip(archive, dest string) error {
	return unzipWithLimits(archive, dest, maxArchiveEntries, maxArchiveExtractedBytes)
}

func unzipWithLimits(archive, dest string, maxEntries int, maxBytes int64) error {
	r, err := zip.OpenReader(archive)
	if err != nil {
		return err
	}
	defer r.Close()
	if len(r.File) > maxEntries {
		return fmt.Errorf("archive has too many entries (%d)", len(r.File))
	}

	destAbs, err := filepath.Abs(dest)
	if err != nil {
		return err
	}
	destAbs = filepath.Clean(destAbs)

	var total int64
	for _, f := range r.File {
		name := strings.ReplaceAll(f.Name, "\\", "/")
		if name == "" {
			continue
		}
		if strings.HasPrefix(name, "/") || len(name) >= 2 && name[1] == ':' {
			return fmt.Errorf("archive entry escapes destination: %s", f.Name)
		}
		for _, seg := range strings.Split(name, "/") {
			if seg == ".." {
				return fmt.Errorf("archive entry escapes destination: %s", f.Name)
			}
		}
		target := filepath.Clean(filepath.Join(destAbs, filepath.FromSlash(name)))
		rel, err := filepath.Rel(destAbs, target)
		if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(os.PathSeparator)) || filepath.IsAbs(rel) {
			return fmt.Errorf("archive entry escapes destination: %s", f.Name)
		}

		mode := f.Mode()
		if mode&os.ModeSymlink != 0 {
			return fmt.Errorf("archive contains symlink entry: %s", f.Name)
		}
		if f.FileInfo().IsDir() {
			if err := os.MkdirAll(target, 0o755); err != nil {
				return err
			}
			continue
		}
		if mode&os.ModeType != 0 {
			return fmt.Errorf("archive contains non-regular entry: %s", f.Name)
		}
		if f.UncompressedSize64 > uint64(maxBytes) || total+int64(f.UncompressedSize64) > maxBytes {
			return fmt.Errorf("archive exceeds maximum extracted size")
		}
		before := total
		total += int64(f.UncompressedSize64)

		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return err
		}
		in, err := f.Open()
		if err != nil {
			return err
		}
		perm := os.FileMode(0o644)
		if mode.Perm()&0o111 != 0 {
			perm = 0o755
		}
		out, err := os.OpenFile(target, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, perm)
		if err != nil {
			in.Close()
			return err
		}
		remaining := maxBytes - before
		n, copyErr := io.Copy(out, io.LimitReader(in, remaining+1))
		closeErr := out.Close()
		inErr := in.Close()
		if copyErr != nil {
			_ = os.Remove(target)
			return copyErr
		}
		if closeErr != nil {
			return closeErr
		}
		if inErr != nil {
			return inErr
		}
		if n > remaining || n != int64(f.UncompressedSize64) {
			_ = os.Remove(target)
			return fmt.Errorf("archive entry has inconsistent or excessive size: %s", f.Name)
		}
	}
	return nil
}

// loggingRecover is a tiny wrapper so this file does not depend on the logging
// package's unexported helpers.
func loggingRecover(component string) {
	if r := recover(); r != nil {
		jvmLog.Errorf("%s panicked: %v", component, r)
	}
}

// GradleProjectModelJSON is a debug helper used by tests: it dumps the
// statically discovered model as JSON.
func GradleProjectModelJSON(projectRoot string) string {
	data, _ := json.MarshalIndent(discoverGradleModules(projectRoot), "", "  ")
	return string(data)
}

// StopGradle cancels a running Gradle task (app shutdown). The build context
// is already derived from the app context, but stopping it explicitly means
// shutdown does not depend on the runtime cancelling that context first.
func (a *App) StopGradle() {
	gradleMu.Lock()
	cancel := gradleCancel
	gradleCancel = nil
	gradleCancelled = true
	gradleMu.Unlock()
	if cancel != nil {
		cancel()
	}
}
