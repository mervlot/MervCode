package main

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	wailsRuntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

// Android project detection, Gradle builds, install and launch.
//
// MervCode runs the project's own Gradle wrapper when present. It does not
// claim Android Studio-equivalent debugging: there is no JDWP/LLDB integration
// here. "Run" means build -> install -> launch, with logs available separately.

type AndroidModule struct {
	Path          string `json:"path"`
	Name          string `json:"name"`
	BuildFile     string `json:"buildFile"`
	ApplicationID string `json:"applicationId"`
	Namespace     string `json:"namespace"`
}

type AndroidProjectInfo struct {
	Root             string          `json:"root"`
	IsAndroidProject bool            `json:"isAndroidProject"`
	GradleWrapper    string          `json:"gradleWrapper"`
	GradleCommand    string          `json:"gradleCommand"`
	GradleAvailable  bool            `json:"gradleAvailable"`
	Modules          []AndroidModule `json:"modules"`
	Manifest         string          `json:"manifest"`
	ApplicationID    string          `json:"applicationId"`
	Variants         []string        `json:"variants"`
	APKs             []string        `json:"apks"`
	Notes            []string        `json:"notes"`
}

type AndroidBuildRequest struct {
	Root    string `json:"root"`
	Variant string `json:"variant"`
	Module  string `json:"module"`
}

type AndroidBuildResult struct {
	OK         bool     `json:"ok"`
	Command    string   `json:"command"`
	Output     string   `json:"output"`
	ExitCode   int      `json:"exitCode"`
	APKs       []string `json:"apks"`
	DurationMs int64    `json:"durationMs"`
	RunID      string   `json:"runId"`
}

type AndroidRunStep struct {
	Name   string `json:"name"`
	OK     bool   `json:"ok"`
	Output string `json:"output"`
}

type AndroidRunResult struct {
	OK      bool             `json:"ok"`
	Steps   []AndroidRunStep `json:"steps"`
	APK     string           `json:"apk"`
	Package string           `json:"package"`
	Serial  string           `json:"serial"`
}

var (
	androidBuildMu     sync.Mutex
	androidBuildCancel context.CancelFunc
	reApplicationID    = regexp.MustCompile(`(?m)^\s*applicationId\s*[= ]\s*["']([^"']+)["']`)
	reNamespace        = regexp.MustCompile(`(?m)^\s*namespace\s*[= ]\s*["']([^"']+)["']`)
	reManifestPkg      = regexp.MustCompile(`package\s*=\s*"([^"]+)"`)
	reBadgingPkg       = regexp.MustCompile(`package: name='([^']+)'`)
)

// AndroidProject inspects a directory without modifying it.
func (a *App) AndroidProject(root string) (AndroidProjectInfo, error) {
	root = strings.TrimSpace(root)
	if root == "" {
		return AndroidProjectInfo{}, errors.New("no workspace folder is open")
	}
	abs, err := filepath.Abs(root)
	if err != nil {
		return AndroidProjectInfo{}, err
	}
	info, err := os.Stat(abs)
	if err != nil || !info.IsDir() {
		return AndroidProjectInfo{Root: abs}, fmt.Errorf("project folder not found: %s", abs)
	}

	out := AndroidProjectInfo{
		Root:     abs,
		Modules:  []AndroidModule{},
		Variants: []string{"debug", "release"},
		APKs:     []string{},
		Notes:    []string{},
	}

	if wrapper := findGradleWrapper(abs); wrapper != "" {
		out.GradleWrapper = wrapper
		out.GradleCommand = wrapper
		out.GradleAvailable = true
	} else if gradle := lookPath("gradle"); gradle != "" {
		out.GradleCommand = gradle
		out.GradleAvailable = true
		out.Notes = append(out.Notes, "No Gradle wrapper found; using system Gradle. Add a wrapper for reproducible builds.")
	}

	out.Modules = discoverAndroidModules(abs)
	for _, module := range out.Modules {
		if out.ApplicationID == "" && module.ApplicationID != "" {
			out.ApplicationID = module.ApplicationID
		}
		if out.Manifest == "" {
			manifest := filepath.Join(abs, filepath.FromSlash(module.Path), "src", "main", "AndroidManifest.xml")
			if _, err := os.Stat(manifest); err == nil {
				out.Manifest = manifest
			}
		}
	}
	if out.Manifest == "" {
		candidate := filepath.Join(abs, "src", "main", "AndroidManifest.xml")
		if _, err := os.Stat(candidate); err == nil {
			out.Manifest = candidate
		}
	}
	if out.Manifest != "" && out.ApplicationID == "" {
		if pkg := manifestPackage(out.Manifest); pkg != "" {
			out.ApplicationID = pkg
			out.Notes = append(out.Notes, "applicationId derived from AndroidManifest.xml package attribute (legacy).")
		}
	}

	out.APKs = findAPKs(abs)
	out.IsAndroidProject = out.Manifest != "" || len(out.Modules) > 0

	if !out.IsAndroidProject {
		out.Notes = append(out.Notes, "No AndroidManifest.xml or Gradle Android module found in this folder.")
	}
	androidLog.Infof("project %q: android=%t modules=%d appId=%q gradle=%t apks=%d",
		abs, out.IsAndroidProject, len(out.Modules), out.ApplicationID, out.GradleAvailable, len(out.APKs))
	return out, nil
}

func findGradleWrapper(root string) string {
	names := []string{"gradlew.bat", "gradlew"}
	for _, name := range names {
		candidate := filepath.Join(root, name)
		if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
			return candidate
		}
	}
	return ""
}

func discoverAndroidModules(root string) []AndroidModule {
	modules := []AndroidModule{}
	entries, err := os.ReadDir(root)
	if err != nil {
		return modules
	}
	add := func(dir string) {
		buildFile := ""
		for _, name := range []string{"build.gradle.kts", "build.gradle"} {
			candidate := filepath.Join(dir, name)
			if _, err := os.Stat(candidate); err == nil {
				buildFile = candidate
				break
			}
		}
		if buildFile == "" {
			return
		}
		data, err := os.ReadFile(buildFile)
		if err != nil {
			return
		}
		text := string(data)
		if !strings.Contains(text, "com.android") && !strings.Contains(text, "android {") {
			return
		}
		appID := firstMatch(reApplicationID, text)
		namespace := firstMatch(reNamespace, text)
		rel, err := filepath.Rel(root, dir)
		if err != nil {
			rel = filepath.Base(dir)
		}
		modules = append(modules, AndroidModule{
			Path:          filepath.ToSlash(rel),
			Name:          filepath.Base(dir),
			BuildFile:     buildFile,
			ApplicationID: appID,
			Namespace:     namespace,
		})
	}
	add(root)
	for _, entry := range entries {
		if entry.IsDir() {
			name := entry.Name()
			if strings.HasPrefix(name, ".") || name == "build" || name == "gradle" {
				continue
			}
			add(filepath.Join(root, name))
		}
	}
	return modules
}

func firstMatch(re *regexp.Regexp, text string) string {
	m := re.FindStringSubmatch(text)
	if len(m) < 2 {
		return ""
	}
	return m[1]
}

func manifestPackage(path string) string {
	data, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	return firstMatch(reManifestPkg, string(data))
}

func findAPKs(root string) []string {
	type apk struct {
		path string
		mod  time.Time
	}
	found := []apk{}
	_ = filepath.WalkDir(root, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.IsDir() {
			name := d.Name()
			if name == ".git" || name == "node_modules" || name == ".gradle" {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(strings.ToLower(path), ".apk") {
			return nil
		}
		normalized := filepath.ToSlash(path)
		if !strings.Contains(normalized, "/build/outputs/apk/") {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		found = append(found, apk{path: path, mod: info.ModTime()})
		return nil
	})
	sort.Slice(found, func(i, j int) bool { return found[i].mod.After(found[j].mod) })
	out := make([]string, 0, len(found))
	for _, f := range found {
		out = append(out, f.path)
	}
	return out
}

func (a *App) gradleInvocation(projectRoot string) (string, []string, error) {
	wrapper := findGradleWrapper(projectRoot)
	if wrapper != "" {
		if strings.HasSuffix(strings.ToLower(wrapper), ".bat") {
			if runtimeIsWindows() {
				return "cmd.exe", []string{"/c", wrapper}, nil
			}
			return "", nil, fmt.Errorf("Windows Gradle wrapper cannot run on this platform: %s", wrapper)
		}
		return wrapper, nil, nil
	}
	gradle := firstExecutable(loadAndroidConfig().GradlePath, lookPath("gradle"))
	if gradle == "" {
		return "", nil, errors.New("Gradle not found: add a Gradle wrapper (gradlew) or install Gradle")
	}
	return gradle, nil, nil
}

func runtimeIsWindows() bool {
	return os.PathSeparator == '\\'
}

// AndroidBuild runs a Gradle assemble task and streams output to the panel.
func (a *App) AndroidBuild(req AndroidBuildRequest) (AndroidBuildResult, error) {
	info, err := a.AndroidProject(req.Root)
	if err != nil {
		return AndroidBuildResult{}, err
	}
	if !info.IsAndroidProject {
		return AndroidBuildResult{}, errors.New("not an Android project: no AndroidManifest.xml or Android module found")
	}
	gradle, prefix, err := a.gradleInvocation(info.Root)
	if err != nil {
		return AndroidBuildResult{}, err
	}
	variant := strings.TrimSpace(req.Variant)
	if variant == "" {
		variant = "debug"
	}
	if !regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_-]{0,31}$`).MatchString(variant) {
		return AndroidBuildResult{}, fmt.Errorf("invalid build variant %q", variant)
	}
	taskVariant := strings.ToUpper(variant[:1]) + variant[1:]
	task := "assemble" + taskVariant
	module := strings.TrimSpace(req.Module)
	if module != "" {
		if !regexp.MustCompile(`^[A-Za-z0-9_.-]+$`).MatchString(module) {
			return AndroidBuildResult{}, fmt.Errorf("invalid module %q", module)
		}
		task = ":" + module + ":" + task
	}
	args := append(append([]string{}, prefix...), task, "--console=plain")

	runID := fmt.Sprintf("build-%d", time.Now().UnixNano())
	section := loggingSection("gradle", runID)
	_ = section
	gradleLog.Infof("build %q task=%s", info.Root, task)

	androidBuildMu.Lock()
	if androidBuildCancel != nil {
		androidBuildMu.Unlock()
		return AndroidBuildResult{}, errors.New("a Gradle build is already running")
	}
	ctx, cancel := context.WithTimeout(a.baseContext(), adbBuildTimeout)
	androidBuildCancel = cancel
	androidBuildMu.Unlock()
	defer func() {
		cancel()
		androidBuildMu.Lock()
		androidBuildCancel = nil
		androidBuildMu.Unlock()
	}()
	cmd := exec.CommandContext(ctx, gradle, args...)
	configureProcessTree(cmd)
	cmd.Dir = info.Root
	cmd.Env = gradleEnv()

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return AndroidBuildResult{}, err
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return AndroidBuildResult{}, err
	}

	started := time.Now()
	var outMu sync.Mutex
	var output strings.Builder
	capped := int64(0)
	appendOutput := func(chunk string) {
		wailsRuntime.EventsEmit(a.ctx, "android:buildOutput", map[string]any{
			"runId": runID,
			"chunk": chunk,
		})
		outMu.Lock()
		if capped < adbLogcatMaxBytes {
			output.WriteString(chunk)
			capped += int64(len(chunk))
		}
		outMu.Unlock()
	}

	var wg sync.WaitGroup
	read := func(r io.Reader) {
		defer wg.Done()
		scanner := bufio.NewScanner(r)
		scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
		for scanner.Scan() {
			appendOutput(scanner.Text() + "\n")
		}
	}
	wg.Add(2)
	go read(stdout)
	go read(stderr)

	if err := cmd.Start(); err != nil {
		return AndroidBuildResult{}, err
	}
	wg.Wait()
	waitErr := cmd.Wait()
	duration := time.Since(started)

	result := AndroidBuildResult{
		OK:         waitErr == nil,
		Command:    strings.Join(append([]string{gradle}, args...), " "),
		Output:     output.String(),
		APKs:       findAPKs(info.Root),
		DurationMs: duration.Milliseconds(),
		RunID:      runID,
	}
	if waitErr != nil {
		if exitErr, ok := waitErr.(*exec.ExitError); ok {
			result.ExitCode = exitErr.ExitCode()
		} else if ctx.Err() == context.DeadlineExceeded {
			result.ExitCode = -1
			result.Output += "\nbuild timed out"
		} else {
			result.ExitCode = 1
			result.Output += "\n" + waitErr.Error()
		}
		gradleLog.Errorf("build failed (exit %d) in %s", result.ExitCode, duration)
	} else {
		gradleLog.Infof("build succeeded in %s (%d APK(s))", duration, len(result.APKs))
	}
	wailsRuntime.EventsEmit(a.ctx, "android:buildFinished", map[string]any{
		"runId": runID,
		"ok":    result.OK,
	})
	return result, nil
}

func (a *App) baseContext() context.Context {
	if a.ctx != nil {
		return a.ctx
	}
	return context.Background()
}

func gradleEnv() []string {
	env := os.Environ()
	sdk, javaHome := androidSDKEnv()
	if sdk != "" {
		hasHome := false
		hasRoot := false
		for _, e := range env {
			if strings.HasPrefix(e, "ANDROID_HOME=") {
				hasHome = true
			}
			if strings.HasPrefix(e, "ANDROID_SDK_ROOT=") {
				hasRoot = true
			}
		}
		// Prefer values the user explicitly set; otherwise expose the detected SDK
		// to the child Gradle process only.
		if !hasHome {
			env = append(env, "ANDROID_HOME="+sdk)
		}
		if !hasRoot {
			env = append(env, "ANDROID_SDK_ROOT="+sdk)
		}
	}
	if javaHome != "" {
		hasJava := false
		for _, e := range env {
			if strings.HasPrefix(e, "JAVA_HOME=") {
				hasJava = true
			}
		}
		if !hasJava {
			env = append(env, "JAVA_HOME="+javaHome)
		}
	}
	return env
}

// CancelAndroidBuild stops the currently running Gradle build, if any. The
// install/launch phases that follow a successful build are separate commands
// and are not affected.
func (a *App) CancelAndroidBuild() error {
	androidBuildMu.Lock()
	cancel := androidBuildCancel
	androidBuildMu.Unlock()
	if cancel == nil {
		return errors.New("no Gradle build is running")
	}
	gradleLog.Warnf("build cancellation requested")
	cancel()
	return nil
}

// AndroidInstallAndLaunch installs an APK and launches its launcher activity.
func (a *App) AndroidInstallAndLaunch(serial, apk, pkg string) (AndroidRunResult, error) {
	if err := validateSerial(serial); err != nil {
		return AndroidRunResult{}, err
	}
	apk = strings.TrimSpace(apk)
	if apk == "" {
		return AndroidRunResult{}, errors.New("no APK selected")
	}
	if pkg == "" {
		pkg = apkPackageName(apk)
	}
	if pkg == "" {
		return AndroidRunResult{}, errors.New("could not determine application ID; select the module/APK from an Android project")
	}
	if err := validatePackage(pkg); err != nil {
		return AndroidRunResult{}, err
	}

	result := AndroidRunResult{APK: apk, Package: pkg, Serial: serial}
	install, err := a.AdbInstall(serial, apk, true, false)
	if err != nil {
		return result, err
	}
	result.Steps = append(result.Steps, AndroidRunStep{Name: "install", OK: install.OK, Output: install.Output})
	if !install.OK {
		return result, nil
	}
	launch, err := a.AdbStartApp(serial, pkg)
	if err != nil {
		return result, err
	}
	result.Steps = append(result.Steps, AndroidRunStep{Name: "launch", OK: launch.OK, Output: launch.Output})
	result.OK = launch.OK
	return result, nil
}

// AndroidRun builds the project, then installs and launches the freshest APK.
func (a *App) AndroidRun(req AndroidBuildRequest, serial string) (AndroidRunResult, error) {
	if err := validateSerial(serial); err != nil {
		return AndroidRunResult{}, err
	}
	build, err := a.AndroidBuild(req)
	if err != nil {
		return AndroidRunResult{}, err
	}
	result := AndroidRunResult{Serial: serial}
	result.Steps = append(result.Steps, AndroidRunStep{Name: "build", OK: build.OK, Output: build.Output})
	if !build.OK {
		return result, nil
	}
	if len(build.APKs) == 0 {
		result.Steps = append(result.Steps, AndroidRunStep{Name: "locate-apk", OK: false, Output: "Build succeeded but no APK was found under build/outputs/apk."})
		return result, nil
	}
	apk := build.APKs[0]
	pkg := apkPackageName(apk)
	if pkg == "" {
		project, _ := a.AndroidProject(req.Root)
		pkg = project.ApplicationID
	}
	result.APK = apk
	result.Package = pkg
	if pkg == "" {
		result.Steps = append(result.Steps, AndroidRunStep{Name: "application-id", OK: false, Output: "Could not determine the application ID from the APK or Gradle files."})
		return result, nil
	}

	install, err := a.AdbInstall(serial, apk, true, false)
	if err != nil {
		return result, err
	}
	result.Steps = append(result.Steps, AndroidRunStep{Name: "install", OK: install.OK, Output: install.Output})
	if !install.OK {
		return result, nil
	}
	launch, err := a.AdbStartApp(serial, pkg)
	if err != nil {
		return result, err
	}
	result.Steps = append(result.Steps, AndroidRunStep{Name: "launch", OK: launch.OK, Output: launch.Output})
	result.OK = launch.OK
	return result, nil
}

func apkPackageName(apk string) string {
	aapt := findAapt()
	if aapt == "" {
		return ""
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, aapt, "dump", "badging", apk).Output()
	if err != nil {
		return ""
	}
	return firstMatch(reBadgingPkg, string(out))
}

func findAapt() string {
	cfg := loadAndroidConfig()
	sdk := resolveAndroidSDK(cfg)
	buildTools := scanVersionDirs(filepath.Join(sdk.Path, "build-tools"))
	for _, version := range buildTools {
		for _, name := range []string{"aapt2", "aapt"} {
			candidate := filepath.Join(sdk.Path, "build-tools", version, exeName(name))
			if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
				return candidate
			}
		}
	}
	return ""
}

// loggingSection is a small hook for future per-build log files. Kept
// intentionally simple so builds don't create a file per invocation.
func loggingSection(component, id string) string {
	return component + ":" + id
}

// StopAndroidBuild cancels a running Gradle build (app shutdown).
func (a *App) StopAndroidBuild() {
	androidBuildMu.Lock()
	cancel := androidBuildCancel
	androidBuildCancel = nil
	androidBuildMu.Unlock()
	if cancel != nil {
		cancel()
	}
}
