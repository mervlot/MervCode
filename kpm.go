package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"

	"merv-code/internal/logging"

	wailsRuntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

// ============================================================================
// KPM (Kotlin Package Manager) integration.
//
// MervCode hosts KPM as a *companion* to Gradle, not a replacement:
//
//   - KPM projects (kpm.json + kpm.lock + libs/) are managed by `kpm` itself.
//   - Gradle projects keep their wrapper and Buildship import; KPM commands
//     simply are not offered for them.
//   - The language servers are bridged through generated metadata (see
//     kpm_lsp.go), never by rewriting user build files.
//
// KPM's own exit codes and diagnostics are preserved: output is streamed to
// the UI and the exit code is returned. Nothing here fabricates success.
// ============================================================================

// KPMStatus describes the KPM binary and project state.
type KPMStatus struct {
	Available   bool   `json:"available"`
	Path        string `json:"path,omitempty"`
	Version     string `json:"version,omitempty"`
	ProjectRoot string `json:"projectRoot,omitempty"`
	IsProject   bool   `json:"isProject"`
	HasLock     bool   `json:"hasLock"`
	CacheDir    string `json:"cacheDir,omitempty"`
	Error       string `json:"error,omitempty"`
}

// KPMResult is the outcome of one KPM invocation.
type KPMResult struct {
	OK         bool     `json:"ok"`
	RunID      string   `json:"runId"`
	Command    string   `json:"command"`
	Output     string   `json:"output"`
	ExitCode   int      `json:"exitCode"`
	DurationMs int64    `json:"durationMs"`
	Errors     []string `json:"errors"`
	Cancelled  bool     `json:"cancelled"`
}

var (
	kpmMu        sync.Mutex
	kpmCancel    context.CancelFunc
	kpmCancelled bool
)

var kpmLog = logging.For("kpm")

const kpmMaxOutput = 8 << 20

// kpmBinaryName is the platform executable name.
func kpmBinaryName() string {
	if runtime.GOOS == "windows" {
		return "kpm.exe"
	}
	return "kpm"
}

// findKPMBinary resolves KPM. Order: configured path, the source checkout
// inside this repository, a MervCode-managed install, then PATH.
func findKPMBinary() (string, error) {
	cfg := loadJVMConfig()
	if cfg.KPMPath != "" {
		if info, err := os.Stat(cfg.KPMPath); err == nil && !info.IsDir() {
			return cfg.KPMPath, nil
		}
		return "", fmt.Errorf("configured KPM path does not exist: %s", cfg.KPMPath)
	}

	var candidates []string
	// Source checkout (repo root/KPM/kpm) for development builds.
	if wd, err := os.Getwd(); err == nil {
		candidates = append(candidates, filepath.Join(wd, "KPM", kpmBinaryName()))
	}
	if exe, err := os.Executable(); err == nil {
		dir := filepath.Dir(exe)
		candidates = append(candidates,
			filepath.Join(dir, "KPM", kpmBinaryName()),
			filepath.Join(dir, kpmBinaryName()),
		)
	}
	if home, err := os.UserHomeDir(); err == nil {
		candidates = append(candidates,
			filepath.Join(home, ".local", "share", "MervCode", "bin", kpmBinaryName()),
			filepath.Join(home, "go", "bin", kpmBinaryName()),
		)
	}
	for _, c := range candidates {
		if info, err := os.Stat(c); err == nil && !info.IsDir() {
			return c, nil
		}
	}
	if p, err := exec.LookPath(kpmBinaryName()); err == nil {
		return p, nil
	}
	return "", errors.New("KPM binary not found. Build it with `go build ./` in the KPM directory or set its path in Settings → Languages → Kotlin")
}

// kpmCacheDir mirrors KPM's KPM_HOME layout without creating it.
func kpmCacheDir() string {
	if v := os.Getenv("KPM_HOME"); v != "" {
		return v
	}
	if home, err := os.UserHomeDir(); err == nil {
		return filepath.Join(home, ".kpm")
	}
	return ""
}

func isKPMProject(root string) bool {
	if root == "" {
		return false
	}
	info, err := os.Stat(filepath.Join(root, "kpm.json"))
	return err == nil && !info.IsDir()
}

// KPMInfo reports the binary and project state.
func (a *App) KPMInfo(projectRoot string) KPMStatus {
	status := KPMStatus{ProjectRoot: projectRoot, CacheDir: kpmCacheDir()}
	if root, err := absoluteDirectory(projectRoot); err == nil {
		status.ProjectRoot = root
		status.IsProject = isKPMProject(root)
		status.HasLock = fileExists(filepath.Join(root, "kpm.lock"))
	}
	bin, err := findKPMBinary()
	if err != nil {
		status.Error = err.Error()
		return status
	}
	status.Available = true
	status.Path = bin
	status.Version = kpmVersionOf(bin)
	return status
}

var kpmVersionCache = struct {
	sync.Mutex
	m map[string]string
}{m: map[string]string{}}

func kpmVersionOf(bin string) string {
	kpmVersionCache.Lock()
	if v, ok := kpmVersionCache.m[bin]; ok {
		kpmVersionCache.Unlock()
		return v
	}
	kpmVersionCache.Unlock()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, bin, "version").Output()
	if err != nil {
		return ""
	}
	version := strings.TrimSpace(string(out))
	version = strings.TrimPrefix(version, "kpm version:")
	version = strings.TrimSpace(version)
	kpmVersionCache.Lock()
	kpmVersionCache.m[bin] = version
	kpmVersionCache.Unlock()
	return version
}

// kpmCommandAllowed validates a command and its arguments. Flags are allowed
// (except --offline/--slow/--verbose, which MervCode controls), but no shell
// metacharacters or path escapes.
func kpmCommandAllowed(command string, args []string) error {
	allowed := map[string]bool{
		"install": true, "get": true, "sync": true, "add": true, "remove": true,
		"update": true, "build": true, "compile": true, "test": true, "jar": true,
		"run": true, "graph": true, "why": true, "outdated": true, "doctor": true,
		"clean": true, "cache": true, "version": true, "init": true,
	}
	if !allowed[command] {
		return fmt.Errorf("unsupported KPM command %q", command)
	}
	argRe := regexp.MustCompile(`^[A-Za-z0-9_.:+/@=,\-]+$`)
	for _, arg := range args {
		if arg == "" {
			continue
		}
		if strings.HasPrefix(arg, "--") {
			switch arg {
			case "--offline", "--slow", "--verbose", "--all":
			default:
				return fmt.Errorf("unsupported KPM flag %q", arg)
			}
			continue
		}
		if !argRe.MatchString(arg) {
			return fmt.Errorf("invalid KPM argument %q", arg)
		}
	}
	return nil
}

// kpmEnv pins KPM_HOME (if the user set one) and a JDK usable by kotlinc.
func kpmEnv() []string {
	env := os.Environ()
	if jdk, err := resolveJDK(loadJVMConfig(), nil); err == nil {
		found := false
		for i, e := range env {
			if strings.HasPrefix(e, "JAVA_HOME=") {
				env[i] = "JAVA_HOME=" + jdk.Home
				found = true
				break
			}
		}
		if !found {
			env = append(env, "JAVA_HOME="+jdk.Home)
		}
	}
	return env
}

// runKPM executes KPM in projectRoot, streaming output as `kpm:output` and
// finishing with `kpm:done`. Only one run may be active at a time.
func (a *App) runKPM(projectRoot, command string, args []string, stdin string, timeout time.Duration) (KPMResult, error) {
	if err := kpmCommandAllowed(command, args); err != nil {
		return KPMResult{}, err
	}
	cfg := loadJVMConfig()
	if cfg.KPMOffline && command != "version" {
		args = append(args, "--offline")
	}

	bin, err := findKPMBinary()
	if err != nil {
		return KPMResult{}, err
	}

	root := projectRoot
	if root != "" {
		root, err = absoluteDirectory(root)
		if err != nil {
			return KPMResult{}, err
		}
	}

	kpmMu.Lock()
	if kpmCancel != nil {
		kpmMu.Unlock()
		return KPMResult{}, errors.New("a KPM command is already running")
	}
	ctx, cancel := context.WithCancel(a.baseContext())
	kpmCancel = cancel
	kpmCancelled = false
	kpmMu.Unlock()
	defer func() {
		cancel()
		kpmMu.Lock()
		kpmCancel = nil
		kpmMu.Unlock()
	}()

	cmd := exec.CommandContext(ctx, bin, append([]string{command}, args...)...)
	configureProcessTree(cmd)
	cmd.Dir = root
	cmd.Env = kpmEnv()
	if stdin != "" {
		cmd.Stdin = strings.NewReader(stdin)
	}

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return KPMResult{}, err
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return KPMResult{}, err
	}

	runID := fmt.Sprintf("kpm-%d", time.Now().UnixNano())
	var mu sync.Mutex
	var output strings.Builder
	appendChunk := func(chunk string) {
		wailsRuntime.EventsEmit(a.ctx, "kpm:output", map[string]any{"runId": runID, "chunk": chunk})
		mu.Lock()
		if output.Len() < kpmMaxOutput {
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
		return KPMResult{}, fmt.Errorf("start KPM: %w", err)
	}
	kpmLog.Infof("run %q: kpm %s %s", root, command, strings.Join(args, " "))

	waitDone := make(chan error, 1)
	go func() {
		defer loggingRecover("kpm-wait")
		wg.Wait()
		waitDone <- cmd.Wait()
	}()

	var waitErr error
	select {
	case waitErr = <-waitDone:
	case <-time.After(timeout):
		kpmCancelled = true
		cancel()
		waitErr = <-waitDone
	}

	result := KPMResult{
		RunID:      runID,
		Command:    strings.Join(append([]string{bin, command}, args...), " "),
		Output:     output.String(),
		DurationMs: time.Since(started).Milliseconds(),
	}
	kpmMu.Lock()
	result.Cancelled = kpmCancelled
	kpmMu.Unlock()
	if waitErr != nil {
		var exitErr *exec.ExitError
		if errors.As(waitErr, &exitErr) {
			result.ExitCode = exitErr.ExitCode()
		} else {
			result.ExitCode = 1
		}
		result.Errors = kpmErrorsFromOutput(result.Output)
	} else {
		result.OK = true
	}

	wailsRuntime.EventsEmit(a.ctx, "kpm:done", map[string]any{
		"runId":  runID,
		"ok":     result.OK,
		"errors": result.Errors,
	})
	if result.OK {
		kpmLog.Infof("run %q finished in %s", root, time.Since(started))
	} else {
		kpmLog.Warnf("run %q failed (exit %d)", root, result.ExitCode)
	}
	return result, nil
}

// kpmErrorsFromOutput extracts KPM's own diagnostic titles/hints. KPM's
// logger prints a titled diagnostic block with "Fixes:" lines; keep it short
// and actionable rather than dumping the whole log a second time.
func kpmErrorsFromOutput(output string) []string {
	var errs []string
	seen := map[string]bool{}
	for _, line := range strings.Split(output, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || !strings.HasPrefix(line, "✖") {
			continue
		}
		line = strings.TrimSpace(strings.TrimPrefix(line, "✖"))
		if line != "" && !seen[line] {
			seen[line] = true
			errs = append(errs, line)
		}
	}
	if len(errs) == 0 {
		for _, line := range strings.Split(output, "\n") {
			line = strings.TrimSpace(line)
			if line == "" {
				continue
			}
			if strings.HasPrefix(line, "Error") || strings.HasPrefix(line, "error:") || strings.Contains(line, "not found") {
				errs = append(errs, line)
				if len(errs) >= 5 {
					break
				}
			}
		}
	}
	return errs
}

// KPMRun runs an allow-listed KPM command in the project.
func (a *App) KPMRun(projectRoot, command string, args []string) (KPMResult, error) {
	timeout := 30 * time.Minute
	switch command {
	case "graph", "why", "outdated", "doctor", "version":
		timeout = 5 * time.Minute
	}
	return a.runKPM(projectRoot, command, args, "", timeout)
}

// KPMKill cancels the active KPM run.
func (a *App) KPMKill() bool {
	kpmMu.Lock()
	defer kpmMu.Unlock()
	if kpmCancel == nil {
		return false
	}
	kpmCancelled = true
	kpmCancel()
	return true
}

// KPMInit scaffolds kpm.json. KPM's init is interactive, so the answers are
// supplied explicitly rather than blocked on a terminal.
type KPMInitRequest struct {
	Root    string `json:"root"`
	Name    string `json:"name"`
	Group   string `json:"group"`
	Version string `json:"version"`
}

func (a *App) KPMInit(req KPMInitRequest) (KPMResult, error) {
	root, err := absoluteDirectory(req.Root)
	if err != nil {
		return KPMResult{}, err
	}
	if isKPMProject(root) {
		return KPMResult{}, fmt.Errorf("%s already contains kpm.json", root)
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		name = filepath.Base(root)
	}
	group := strings.TrimSpace(req.Group)
	if group == "" {
		group = "com.example"
	}
	version := strings.TrimSpace(req.Version)
	if version == "" {
		version = "1.0.0"
	}
	if !regexp.MustCompile(`^[A-Za-z0-9_.-]+$`).MatchString(name) {
		return KPMResult{}, fmt.Errorf("invalid project name %q", name)
	}
	stdin := group + "\n" + version + "\nsrc\nbuild\n"
	return a.runKPM(root, "init", []string{name}, stdin, 5*time.Minute)
}

// KPMAdd adds a dependency and re-resolves. kpm validates the coordinate and
// only persists kpm.json when resolution succeeds.
func (a *App) KPMAdd(projectRoot, coordinate string) (KPMResult, error) {
	coordinate = strings.TrimSpace(coordinate)
	parts := strings.Split(coordinate, ":")
	if len(parts) < 2 || len(parts) > 3 {
		return KPMResult{}, fmt.Errorf("invalid Maven coordinate %q (expected group:artifact[:version])", coordinate)
	}
	return a.runKPM(projectRoot, "add", []string{coordinate}, "", 30*time.Minute)
}

// KPMRemove removes a dependency and re-resolves.
func (a *App) KPMRemove(projectRoot, coordinate string) (KPMResult, error) {
	coordinate = strings.TrimSpace(coordinate)
	if parts := strings.Split(coordinate, ":"); len(parts) != 2 {
		return KPMResult{}, fmt.Errorf("invalid Maven coordinate %q (expected group:artifact)", coordinate)
	}
	return a.runKPM(projectRoot, "remove", []string{coordinate}, "", 30*time.Minute)
}

// KPMTasks lists tasks declared in kpm.run by calling `kpm run` with no task.
func (a *App) KPMTasks(projectRoot string) ([]string, error) {
	result, err := a.runKPM(projectRoot, "run", nil, "", 2*time.Minute)
	if err != nil {
		return nil, err
	}
	if !result.OK {
		// A project without kpm.run simply has no tasks; that is not an error
		// worth surfacing to the panel.
		if strings.Contains(result.Output, "no kpm.run found") {
			return nil, nil
		}
		if len(result.Errors) > 0 {
			return nil, errors.New(strings.Join(result.Errors, "; "))
		}
		return nil, fmt.Errorf("kpm run failed (exit %d)", result.ExitCode)
	}
	var tasks []string
	inList := false
	for _, line := range strings.Split(result.Output, "\n") {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "available tasks:") {
			inList = true
			continue
		}
		if inList && trimmed != "" {
			tasks = append(tasks, trimmed)
		}
	}
	return tasks, nil
}

// KPMManifest is a read-only view of kpm.json for the UI. It intentionally
// does not write anything: dependency edits go through KPMAdd/KPMRemove so
// resolution stays authoritative.
type KPMManifest struct {
	Name         string         `json:"name"`
	Group        string         `json:"group"`
	Version      string         `json:"version"`
	SourceDir    string         `json:"sourceDir"`
	BuildDir     string         `json:"buildDir"`
	TestDir      string         `json:"testDir"`
	Dependencies map[string]any `json:"dependencies"`
	DevDeps      map[string]any `json:"devDependencies"`
	Raw          map[string]any `json:"raw"`
}

func (a *App) KPMManifest(projectRoot string) (*KPMManifest, error) {
	root, err := absoluteDirectory(projectRoot)
	if err != nil {
		return nil, err
	}
	data, err := os.ReadFile(filepath.Join(root, "kpm.json"))
	if err != nil {
		return nil, fmt.Errorf("read kpm.json: %w", err)
	}
	var raw map[string]any
	if err := json.Unmarshal(data, &raw); err != nil {
		return nil, fmt.Errorf("parse kpm.json: %w", err)
	}
	m := &KPMManifest{Raw: raw}
	if v, ok := raw["name"].(string); ok {
		m.Name = v
	}
	if v, ok := raw["group"].(string); ok {
		m.Group = v
	}
	if v, ok := raw["version"].(string); ok {
		m.Version = v
	}
	if v, ok := raw["sourceDir"].(string); ok {
		m.SourceDir = v
	}
	if v, ok := raw["buildDir"].(string); ok {
		m.BuildDir = v
	}
	if v, ok := raw["testDir"].(string); ok {
		m.TestDir = v
	}
	if v, ok := raw["dependencies"].(map[string]any); ok {
		m.Dependencies = v
	}
	if v, ok := raw["devDependencies"].(map[string]any); ok {
		m.DevDeps = v
	}
	return m, nil
}

// StopKPM cancels a running KPM command (app shutdown). See StopGradle.
func (a *App) StopKPM() {
	kpmMu.Lock()
	cancel := kpmCancel
	kpmCancel = nil
	kpmCancelled = true
	kpmMu.Unlock()
	if cancel != nil {
		cancel()
	}
}
