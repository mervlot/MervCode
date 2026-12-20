package main

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

// ============================================================================
// Go project actions.
//
// All mutating actions are explicit user invocations: module init, tidy, and
// download write go.mod/go.sum. Read-only inspection never modifies project
// files. Every action runs with the selected Go installation and streams
// output through `go:output`/`go:done` events so the UI can show real progress
// and diagnostics.
// ============================================================================

type GoProjectInfo struct {
	Root       string          `json:"root"`
	ModulePath string          `json:"modulePath"`
	GoVersion  string          `json:"goVersion"`
	Toolchain  string          `json:"toolchain,omitempty"`
	HasMod     bool            `json:"hasMod"`
	HasSum     bool            `json:"hasSum"`
	HasWork    bool            `json:"hasWork"`
	WorkFile   string          `json:"workFile,omitempty"`
	Use        []string        `json:"use,omitempty"`
	Vendored   bool            `json:"vendored"`
	Dirs       []string        `json:"dirs"`
	Packages   []string        `json:"packages,omitempty"`
	Stdlib     GoStdlibInfo    `json:"stdlib"`
	Selected   *GoInstallation `json:"selected,omitempty"`
	Error      string          `json:"error,omitempty"`
}

type GoResult struct {
	RunID       string           `json:"runId,omitempty"`
	Command     string           `json:"command"`
	Output      string           `json:"output"`
	ExitCode    int              `json:"exitCode"`
	Success     bool             `json:"success"`
	DurationMs  int64            `json:"durationMs"`
	Diagnostics []LintDiagnostic `json:"diagnostics,omitempty"`
	Error       string           `json:"error,omitempty"`
}

type goRun struct {
	cancel context.CancelFunc
	cmd    *exec.Cmd
}

var (
	goRunsMu sync.Mutex
	goRuns   = map[string]*goRun{}
)

// GoProjectInfo inspects a directory without modifying it.
func (a *App) GoProjectInfo(root string) (GoProjectInfo, error) {
	root = strings.TrimSpace(root)
	if root == "" {
		return GoProjectInfo{}, fmt.Errorf("a project directory is required")
	}
	abs, err := filepath.Abs(root)
	if err != nil {
		return GoProjectInfo{}, err
	}
	if info, err := os.Stat(abs); err != nil || !info.IsDir() {
		return GoProjectInfo{}, fmt.Errorf("not a directory: %s", abs)
	}
	install, selErr := selectedGoInstallation()
	info := GoProjectInfo{Root: abs}
	if selErr == nil {
		info.Selected = install
		info.Stdlib = inspectGoStdlib(*install)
	} else {
		info.Error = selErr.Error()
	}

	if mod := inspectGoModule(abs); mod != nil {
		info.HasMod = true
		info.ModulePath = mod.Path
		info.GoVersion = mod.GoVersion
		info.Toolchain = mod.Toolchain
		info.HasSum = mod.HasSum
		info.Vendored = mod.Vendored
		info.Dirs = append(info.Dirs, mod.Dirs...)
	}
	if ws := inspectGoWorkspace(abs); ws != nil {
		info.HasWork = true
		info.WorkFile = ws.File
		info.Use = ws.Use
		if ws.Vendored {
			info.Vendored = true
		}
	}
	if info.Dirs == nil {
		info.Dirs = []string{}
	}
	if info.HasMod && info.Selected != nil {
		if packages, err := listGoPackages(*info.Selected, abs); err == nil {
			info.Packages = packages
		}
	}
	return info, nil
}

func listGoPackages(install GoInstallation, root string) ([]string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, install.Path, "list", "./...")
	cmd.Dir = root
	cmd.Env = mergeEnv(os.Environ(), goToolEnv(install))
	out, err := cmd.Output()
	if err != nil {
		return nil, err
	}
	var packages []string
	for _, line := range strings.Split(strings.TrimSpace(string(out)), "\n") {
		line = strings.TrimSpace(line)
		if line != "" {
			packages = append(packages, line)
		}
	}
	return packages, nil
}

func (a *App) GoInitModule(root, modulePath string) (GoResult, error) {
	root = strings.TrimSpace(root)
	modulePath = strings.TrimSpace(modulePath)
	if root == "" {
		return GoResult{}, fmt.Errorf("a project directory is required")
	}
	if modulePath == "" {
		return GoResult{}, fmt.Errorf("a module path is required (for example example.com/myapp)")
	}
	abs, err := filepath.Abs(root)
	if err != nil {
		return GoResult{}, err
	}
	if fileExists(filepath.Join(abs, "go.mod")) {
		return GoResult{}, fmt.Errorf("go.mod already exists in %s; refusing to overwrite it", abs)
	}
	if info, err := os.Stat(abs); err != nil || !info.IsDir() {
		return GoResult{}, fmt.Errorf("not a directory: %s", abs)
	}
	return a.runGoAction("init", abs, []string{"mod", "init", modulePath}, nil, 2*time.Minute)
}

func (a *App) GoModTidy(root string) (GoResult, error) {
	root = strings.TrimSpace(root)
	if root == "" {
		return GoResult{}, fmt.Errorf("a project directory is required")
	}
	if !fileExists(filepath.Join(root, "go.mod")) && !fileExists(filepath.Join(root, "go.work")) {
		return GoResult{}, fmt.Errorf("no go.mod or go.work in %s", root)
	}
	return a.runGoAction("tidy", root, []string{"mod", "tidy"}, nil, 10*time.Minute)
}

func (a *App) GoModDownload(root string) (GoResult, error) {
	root = strings.TrimSpace(root)
	if root == "" {
		return GoResult{}, fmt.Errorf("a project directory is required")
	}
	if !fileExists(filepath.Join(root, "go.mod")) && !fileExists(filepath.Join(root, "go.work")) {
		return GoResult{}, fmt.Errorf("no go.mod or go.work in %s", root)
	}
	return a.runGoAction("download", root, []string{"mod", "download"}, nil, 10*time.Minute)
}

func (a *App) GoTest(root, target string, verbose bool) (GoResult, error) {
	root = strings.TrimSpace(root)
	target = strings.TrimSpace(target)
	if target == "" {
		target = "./..."
	}
	args := []string{"test"}
	if verbose {
		args = append(args, "-v")
	}
	args = append(args, target)
	return a.runGoAction("test", root, args, nil, 20*time.Minute)
}

func (a *App) GoBuild(root, pkg, output string) (GoResult, error) {
	pkg = strings.TrimSpace(pkg)
	if pkg == "" {
		pkg = "."
	}
	args := []string{"build"}
	if strings.TrimSpace(output) != "" {
		args = append(args, "-o", strings.TrimSpace(output))
	}
	args = append(args, pkg)
	return a.runGoAction("build", root, args, nil, 15*time.Minute)
}

func (a *App) GoRun(root, pkg string, args []string) (GoResult, error) {
	pkg = strings.TrimSpace(pkg)
	if pkg == "" {
		pkg = "."
	}
	command := []string{"run", pkg}
	command = append(command, args...)
	return a.runGoAction("run", root, command, nil, 30*time.Minute)
}

func (a *App) GoCrossCompile(root, pkg, goos, goarch, output string) (GoResult, error) {
	pkg = strings.TrimSpace(pkg)
	if pkg == "" {
		pkg = "."
	}
	goos = strings.TrimSpace(goos)
	goarch = strings.TrimSpace(goarch)
	if goos == "" || goarch == "" {
		return GoResult{}, fmt.Errorf("GOOS and GOARCH are required")
	}
	if strings.TrimSpace(output) == "" {
		return GoResult{}, fmt.Errorf("an output path is required for cross-compilation")
	}
	args := []string{"build", "-o", strings.TrimSpace(output), pkg}
	env := []string{
		"GOOS=" + goos,
		"GOARCH=" + goarch,
		"CGO_ENABLED=0",
	}
	return a.runGoAction("cross-compile", root, args, env, 20*time.Minute)
}

// GoCancel stops a running Go action by run ID.
func (a *App) GoCancel(runID string) bool {
	goRunsMu.Lock()
	run, ok := goRuns[runID]
	goRunsMu.Unlock()
	if !ok {
		return false
	}
	run.cancel()
	return true
}

func (a *App) StopAllGoRuns() {
	stopAllGoInstalls()
	goRunsMu.Lock()
	runs := make([]*goRun, 0, len(goRuns))
	for _, run := range goRuns {
		runs = append(runs, run)
	}
	goRunsMu.Unlock()
	for _, run := range runs {
		run.cancel()
	}
}

func (a *App) runGoAction(kind, root string, args []string, extraEnv []string, timeout time.Duration) (GoResult, error) {
	root = strings.TrimSpace(root)
	if root == "" {
		return GoResult{}, fmt.Errorf("a project directory is required")
	}
	abs, err := filepath.Abs(root)
	if err != nil {
		return GoResult{}, err
	}
	if info, err := os.Stat(abs); err != nil || !info.IsDir() {
		return GoResult{}, fmt.Errorf("not a directory: %s", abs)
	}
	install, err := selectedGoInstallation()
	if err != nil {
		return GoResult{}, err
	}

	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, install.Path, args...)
	cmd.Dir = abs
	env := append(goToolEnv(*install), extraEnv...)
	cmd.Env = mergeEnv(os.Environ(), env)

	runID, err := randomToken()
	if err != nil {
		return GoResult{}, fmt.Errorf("create run id: %w", err)
	}
	run := &goRun{cancel: cancel, cmd: cmd}
	goRunsMu.Lock()
	goRuns[runID] = run
	goRunsMu.Unlock()
	// Emit the run ID before starting so the UI can offer Cancel while the
	// action is still executing (the result only arrives at the end).
	emitGoEvent(a.ctx, "go:started", map[string]any{
		"runId":   runID,
		"kind":    kind,
		"command": install.Path + " " + strings.Join(args, " "),
	})
	defer func() {
		goRunsMu.Lock()
		delete(goRuns, runID)
		goRunsMu.Unlock()
	}()

	var output lockedBuffer
	cmd.Stdout = &streamWriter{a: a, runID: runID, buf: &output}
	cmd.Stderr = &streamWriter{a: a, runID: runID, buf: &output}

	started := time.Now()
	runErr := cmd.Run()
	duration := time.Since(started)
	exitCode := 0
	status := "success"
	var errText string
	if runErr != nil {
		exitCode = -1
		if exitErr, ok := runErr.(*exec.ExitError); ok {
			exitCode = exitErr.ExitCode()
		}
		status = "error"
		errText = runErr.Error()
		if ctx.Err() == context.DeadlineExceeded {
			errText = "Go action timed out"
			status = "timeout"
		} else if ctx.Err() == context.Canceled {
			errText = "Go action cancelled"
			status = "cancelled"
		}
	}

	result := GoResult{
		RunID:      runID,
		Command:    install.Path + " " + strings.Join(args, " "),
		Output:     output.String(),
		ExitCode:   exitCode,
		Success:    runErr == nil,
		DurationMs: duration.Milliseconds(),
		Error:      errText,
	}
	result.Diagnostics = parseGoDiagnostics(result.Output, abs)
	// Prefer the first compiler diagnostic over a bare "exit status 1" so the
	// UI reports something actionable when a build/test fails.
	if runErr != nil && len(result.Diagnostics) > 0 && result.Diagnostics[0].Message != "" {
		errText = result.Diagnostics[0].Message
		result.Error = errText
	}

	emitGoEvent(a.ctx, "go:done", map[string]any{
		"runId":       runID,
		"kind":        kind,
		"status":      status,
		"exitCode":    exitCode,
		"durationMs":  result.DurationMs,
		"error":       errText,
		"diagnostics": result.Diagnostics,
	})
	if runErr != nil {
		return result, fmt.Errorf("%s failed: %s", kind, errText)
	}
	return result, nil
}

type streamWriter struct {
	a     *App
	runID string
	buf   *lockedBuffer
}

func (w *streamWriter) Write(p []byte) (int, error) {
	if len(p) == 0 {
		return 0, nil
	}
	_, _ = w.buf.Write(p)
	if w.a != nil && w.a.ctx != nil {
		emitGoEvent(w.a.ctx, "go:output", map[string]any{
			"runId": w.runID,
			"chunk": string(p),
		})
	}
	return len(p), nil
}

var goDiagnosticRe = regexp.MustCompile(`^(.+?):(\d+):(\d+):\s+(.+)$`)

// parseGoDiagnostics turns `go build`/`go test` compiler output into the same
// normalized shape the frontend uses for linter and LSP markers.
func parseGoDiagnostics(output, root string) []LintDiagnostic {
	var diagnostics []LintDiagnostic
	seen := map[string]bool{}
	for _, raw := range strings.Split(output, "\n") {
		line := strings.TrimSpace(raw)
		m := goDiagnosticRe.FindStringSubmatch(line)
		if m == nil {
			continue
		}
		file := m[1]
		if !filepath.IsAbs(file) && root != "" {
			file = filepath.Join(root, file)
		}
		message := strings.TrimSpace(m[4])
		severity := "error"
		lower := strings.ToLower(message)
		if strings.HasPrefix(lower, "warning:") || strings.Contains(lower, "deprecated") {
			severity = "warning"
		}
		key := fmt.Sprintf("%s:%s:%s:%s", file, m[2], m[3], message)
		if seen[key] {
			continue
		}
		seen[key] = true
		lineNo := atoiDefault(m[2])
		col := atoiDefault(m[3])
		diagnostics = append(diagnostics, LintDiagnostic{
			Severity: severity,
			Message:  message,
			Line:     lineNo,
			Column:   col,
			RuleID:   "go",
		})
	}
	return diagnostics
}

func atoiDefault(value string) int {
	n := 0
	for _, r := range value {
		if r < '0' || r > '9' {
			break
		}
		n = n*10 + int(r-'0')
	}
	return n
}
