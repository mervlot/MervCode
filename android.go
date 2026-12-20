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
	"strconv"
	"strings"
	"sync"
	"time"

	"merv-code/internal/logging"
)

// Android SDK / toolchain discovery and user configuration.
//
// Resolution policy (never silently overwrites an existing configuration):
//   1. explicit MervCode configuration (~/.config/MervCode/android.json)
//   2. ANDROID_HOME
//   3. ANDROID_SDK_ROOT
//   4. common per-platform install locations
//   5. tools already on PATH
//
// Environment variables and SDK installs are read-only: MervCode never rewrites
// them. The only file it writes is its own config file (0600).

var (
	androidLog = logging.For("android")
	gradleLog  = logging.For("gradle")
)

const (
	androidVersionTimeout = 12 * time.Second
	androidProbeTimeout   = 10 * time.Second
)

// AndroidConfig is the user-editable subset of Android tool locations.
type AndroidConfig struct {
	SDKPath    string `json:"sdkPath"`
	ScrcpyPath string `json:"scrcpyPath"`
	GradlePath string `json:"gradlePath"`
	JavaHome   string `json:"javaHome"`
}

type androidSDK struct {
	Path   string
	Source string
}

type AndroidPlatform struct {
	API      int    `json:"api"`
	Dir      string `json:"dir"`
	Version  string `json:"version"`
	Codename string `json:"codename"`
}

type AndroidToolInfo struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Path      string `json:"path"`
	Version   string `json:"version"`
	Available bool   `json:"available"`
	Required  bool   `json:"required"`
	Hint      string `json:"hint"`
}

// AndroidEnvironment is the detected SDK/toolchain state used by the panel.
type AndroidEnvironment struct {
	Platform      string            `json:"platform"`
	SDKPath       string            `json:"sdkPath"`
	SDKSource     string            `json:"sdkSource"`
	ADBPath       string            `json:"adbPath"`
	ADBVersion    string            `json:"adbVersion"`
	FastbootPath  string            `json:"fastbootPath"`
	FastbootVer   string            `json:"fastbootVersion"`
	EmulatorPath  string            `json:"emulatorPath"`
	EmulatorVer   string            `json:"emulatorVersion"`
	GradlePath    string            `json:"gradlePath"`
	GradleVersion string            `json:"gradleVersion"`
	JavaPath      string            `json:"javaPath"`
	JavaVersion   string            `json:"javaVersion"`
	KotlinPath    string            `json:"kotlinPath"`
	KotlinVersion string            `json:"kotlinVersion"`
	ScrcpyPath    string            `json:"scrcpyPath"`
	ScrcpyVersion string            `json:"scrcpyVersion"`
	Platforms     []AndroidPlatform `json:"platforms"`
	BuildTools    []string          `json:"buildTools"`
	CmdlineTools  []string          `json:"cmdlineTools"`
	SystemImages  []string          `json:"systemImages"`
	AVDs          []string          `json:"avds"`
	Tools         []AndroidToolInfo `json:"tools"`
	Missing       []string          `json:"missing"`
	Guidance      []string          `json:"guidance"`
}

var (
	androidCfgMu sync.Mutex
	androidEnvMu sync.Mutex
	androidEnv   *AndroidEnvironment
	androidEnvAt time.Time
)

func androidConfigPath() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "MervCode", "android.json"), nil
}

func loadAndroidConfig() AndroidConfig {
	path, err := androidConfigPath()
	if err != nil {
		return AndroidConfig{}
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return AndroidConfig{}
	}
	var cfg AndroidConfig
	if err := json.Unmarshal(data, &cfg); err != nil {
		androidLog.Warnf("ignoring malformed %s: %v", path, err)
		return AndroidConfig{}
	}
	return cfg
}

func saveAndroidConfig(cfg AndroidConfig) error {
	path, err := androidConfigPath()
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

// AndroidConfig returns the current user configuration.
func (a *App) AndroidConfig() AndroidConfig {
	androidCfgMu.Lock()
	defer androidCfgMu.Unlock()
	return loadAndroidConfig()
}

// SetAndroidConfig validates and persists tool overrides. Empty values clear
// the override and fall back to environment/common-path detection. Existing
// ANDROID_HOME/ANDROID_SDK_ROOT values are never modified.
func (a *App) SetAndroidConfig(cfg AndroidConfig) (AndroidEnvironment, error) {
	cfg.SDKPath = strings.TrimSpace(cfg.SDKPath)
	cfg.ScrcpyPath = strings.TrimSpace(cfg.ScrcpyPath)
	cfg.GradlePath = strings.TrimSpace(cfg.GradlePath)
	cfg.JavaHome = strings.TrimSpace(cfg.JavaHome)

	if cfg.SDKPath != "" {
		info, err := os.Stat(cfg.SDKPath)
		if err != nil || !info.IsDir() {
			return AndroidEnvironment{}, fmt.Errorf("Android SDK path is not a directory: %s", cfg.SDKPath)
		}
	}
	if cfg.ScrcpyPath != "" {
		info, err := os.Stat(cfg.ScrcpyPath)
		if err != nil || info.IsDir() {
			return AndroidEnvironment{}, fmt.Errorf("scrcpy path is not a file: %s", cfg.ScrcpyPath)
		}
	}
	if cfg.GradlePath != "" {
		info, err := os.Stat(cfg.GradlePath)
		if err != nil || info.IsDir() {
			return AndroidEnvironment{}, fmt.Errorf("Gradle path is not a file: %s", cfg.GradlePath)
		}
	}
	if cfg.JavaHome != "" {
		if _, err := javaExecutable(cfg.JavaHome); err != nil {
			return AndroidEnvironment{}, err
		}
	}

	androidCfgMu.Lock()
	err := saveAndroidConfig(cfg)
	androidCfgMu.Unlock()
	if err != nil {
		androidLog.Errorf("save config: %v", err)
		return AndroidEnvironment{}, err
	}
	androidLog.Infof("Android configuration updated (sdk=%q scrcpy=%q gradle=%q javaHome=%q)",
		cfg.SDKPath, cfg.ScrcpyPath, cfg.GradlePath, cfg.JavaHome)
	a.invalidateAndroidEnvironment()
	return a.AndroidEnvironment(), nil
}

// ResetAndroidConfig removes the override file and re-detects the environment.
func (a *App) ResetAndroidConfig() (AndroidEnvironment, error) {
	path, err := androidConfigPath()
	if err != nil {
		return AndroidEnvironment{}, err
	}
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return AndroidEnvironment{}, err
	}
	androidLog.Infof("Android configuration reset")
	a.invalidateAndroidEnvironment()
	return a.AndroidEnvironment(), nil
}

func (a *App) invalidateAndroidEnvironment() {
	androidEnvMu.Lock()
	androidEnv = nil
	androidEnvAt = time.Time{}
	androidEnvMu.Unlock()
}

// RefreshAndroidEnvironment forces re-detection.
func (a *App) RefreshAndroidEnvironment() AndroidEnvironment {
	a.invalidateAndroidEnvironment()
	return a.AndroidEnvironment()
}

// AndroidEnvironment detects the SDK and tools, with a short cache so that
// panels and terminal profile lists do not shell out repeatedly.
func (a *App) AndroidEnvironment() AndroidEnvironment {
	androidEnvMu.Lock()
	if androidEnv != nil && time.Since(androidEnvAt) < 5*time.Second {
		defer androidEnvMu.Unlock()
		return *androidEnv
	}
	androidEnvMu.Unlock()

	env := detectAndroidEnvironment()

	androidEnvMu.Lock()
	androidEnv = &env
	androidEnvAt = time.Now()
	androidEnvMu.Unlock()
	return env
}

func detectAndroidEnvironment() AndroidEnvironment {
	cfg := loadAndroidConfig()
	sdk := resolveAndroidSDK(cfg)

	env := AndroidEnvironment{
		Platform:     runtime.GOOS,
		SDKPath:      sdk.Path,
		SDKSource:    sdk.Source,
		Platforms:    []AndroidPlatform{},
		BuildTools:   []string{},
		CmdlineTools: []string{},
		SystemImages: []string{},
		AVDs:         []string{},
		Tools:        []AndroidToolInfo{},
		Missing:      []string{},
	}

	if sdk.Path != "" {
		env.Platforms = scanAndroidPlatforms(sdk.Path)
		env.BuildTools = scanVersionDirs(filepath.Join(sdk.Path, "build-tools"))
		env.CmdlineTools = scanCmdlineTools(sdk.Path)
		env.SystemImages = scanSystemImages(sdk.Path)
	}

	adbPath := firstExecutable(
		filepath.Join(sdk.Path, "platform-tools", exeName("adb")),
		lookPath("adb"),
	)
	fastbootPath := firstExecutable(
		filepath.Join(sdk.Path, "platform-tools", exeName("fastboot")),
		lookPath("fastboot"),
	)
	emulatorPath := firstExecutable(
		filepath.Join(sdk.Path, "emulator", exeName("emulator")),
		lookPath("emulator"),
	)
	gradlePath := firstExecutable(cfg.GradlePath, lookPath("gradle"))
	if gradlePath == "" {
		if status := detectGradle(""); status.Available {
			gradlePath = status.Command
		}
	}
	javaPath := ""
	if cfg.JavaHome != "" {
		if p, err := javaExecutable(cfg.JavaHome); err == nil {
			javaPath = p
		}
	}
	if javaPath == "" {
		if p := lookPath("java"); p != "" {
			javaPath = p
		} else if jdk, err := resolveJDK(loadJVMConfig(), nil); err == nil {
			javaPath = jdk.JavaExe
		}
	}
	kotlinPath := findKotlinBinary("kotlinc")
	scrcpyPath := firstExecutable(cfg.ScrcpyPath, lookPath("scrcpy"))

	env.ADBPath = adbPath
	env.FastbootPath = fastbootPath
	env.EmulatorPath = emulatorPath
	env.GradlePath = gradlePath
	env.JavaPath = javaPath
	env.KotlinPath = kotlinPath
	env.ScrcpyPath = scrcpyPath

	env.ADBVersion = toolVersion(adbPath, "version")
	env.FastbootVer = toolVersion(fastbootPath, "--version")
	env.EmulatorVer = toolVersion(emulatorPath, "-version")
	env.GradleVersion = toolVersion(gradlePath, "--version")
	env.JavaVersion = toolVersion(javaPath, "-version")
	env.KotlinVersion = toolVersion(kotlinPath, "-version")
	env.ScrcpyVersion = toolVersion(scrcpyPath, "--version")

	if emulatorPath != "" {
		env.AVDs = listAVDs(emulatorPath)
	}

	add := func(id, name, path, version string, required bool, hint string) {
		env.Tools = append(env.Tools, AndroidToolInfo{
			ID:        id,
			Name:      name,
			Path:      path,
			Version:   version,
			Available: path != "",
			Required:  required,
			Hint:      hint,
		})
		if path == "" {
			env.Missing = append(env.Missing, name)
		}
	}

	add("sdk", "Android SDK", sdk.Path, sdk.Source, true,
		"Install Android command-line tools or set ANDROID_HOME / a custom SDK path.")
	add("adb", "ADB", adbPath, env.ADBVersion, true,
		"Install Android SDK Platform Tools.")
	add("fastboot", "Fastboot", fastbootPath, env.FastbootVer, false,
		"Included in Android SDK Platform Tools.")
	add("build-tools", "Build Tools", latestOrEmpty(env.BuildTools), latestOrEmpty(env.BuildTools), true,
		"Install build-tools via sdkmanager.")
	add("platforms", "SDK Platform", platformSummary(env.Platforms), platformSummary(env.Platforms), true,
		"Install at least one platform via sdkmanager.")
	add("cmdline-tools", "Command-line Tools", firstOrEmpty(env.CmdlineTools), "", false,
		"Install cmdline-tools for sdkmanager/avdmanager.")
	add("emulator", "Emulator", emulatorPath, env.EmulatorVer, false,
		"Install the Android Emulator package for AVDs.")
	add("gradle", "Gradle", gradlePath, env.GradleVersion, false,
		"Use a Gradle wrapper in the project, or install Gradle and put it on PATH.")
	add("java", "Java JDK", javaPath, env.JavaVersion, true,
		"Install a JDK (17+ recommended) and set JAVA_HOME if it is not on PATH.")
	add("kotlin", "Kotlin", kotlinPath, env.KotlinVersion, false,
		"Optional: install kotlinc for command-line Kotlin builds.")
	add("scrcpy", "scrcpy", scrcpyPath, env.ScrcpyVersion, false,
		"Optional: install scrcpy from https://github.com/Genymobile/scrcpy for screen mirroring.")

	env.Guidance = androidGuidance(env)
	androidLog.Infof("environment: sdk=%q source=%q adb=%q gradle=%q java=%q scrcpy=%q platforms=%d buildTools=%d",
		env.SDKPath, env.SDKSource, env.ADBPath, env.GradlePath, env.JavaPath, env.ScrcpyPath,
		len(env.Platforms), len(env.BuildTools))
	return env
}

func resolveAndroidSDK(cfg AndroidConfig) androidSDK {
	if cfg.SDKPath != "" {
		return androidSDK{Path: cfg.SDKPath, Source: "config"}
	}
	if v := strings.TrimSpace(os.Getenv("ANDROID_HOME")); v != "" {
		return androidSDK{Path: v, Source: "ANDROID_HOME"}
	}
	if v := strings.TrimSpace(os.Getenv("ANDROID_SDK_ROOT")); v != "" {
		return androidSDK{Path: v, Source: "ANDROID_SDK_ROOT"}
	}
	for _, candidate := range commonSDKPaths() {
		if validSDKPath(candidate) {
			return androidSDK{Path: candidate, Source: "common install location"}
		}
	}
	return androidSDK{}
}

func validSDKPath(path string) bool {
	if path == "" {
		return false
	}
	info, err := os.Stat(path)
	if err != nil || !info.IsDir() {
		return false
	}
	for _, child := range []string{"platform-tools", "cmdline-tools", "build-tools", "platforms"} {
		if info, err := os.Stat(filepath.Join(path, child)); err == nil && info.IsDir() {
			return true
		}
	}
	return false
}

func commonSDKPaths() []string {
	home, _ := os.UserHomeDir()
	var paths []string
	switch runtime.GOOS {
	case "windows":
		if local := os.Getenv("LOCALAPPDATA"); local != "" {
			paths = append(paths, filepath.Join(local, "Android", "Sdk"))
		}
		if home != "" {
			paths = append(paths, filepath.Join(home, "AppData", "Local", "Android", "Sdk"))
		}
	case "darwin":
		if home != "" {
			paths = append(paths, filepath.Join(home, "Library", "Android", "sdk"))
		}
	default:
		if home != "" {
			paths = append(paths, filepath.Join(home, "Android", "Sdk"), filepath.Join(home, "Android", "sdk"))
		}
		paths = append(paths, "/opt/android-sdk", "/usr/lib/android-sdk", "/usr/local/android-sdk")
	}
	return paths
}

func exeName(name string) string {
	if runtime.GOOS == "windows" {
		return name + ".exe"
	}
	return name
}

func lookPath(name string) string {
	if name == "" {
		return ""
	}
	p, err := exec.LookPath(name)
	if err != nil {
		return ""
	}
	return p
}

func firstExecutable(candidates ...string) string {
	for _, c := range candidates {
		if c == "" {
			continue
		}
		info, err := os.Stat(c)
		if err == nil && !info.IsDir() {
			return c
		}
	}
	return ""
}

func javaExecutable(javaHome string) (string, error) {
	candidates := []string{
		filepath.Join(javaHome, "bin", exeName("java")),
		filepath.Join(javaHome, "bin", "java"),
	}
	for _, c := range candidates {
		if info, err := os.Stat(c); err == nil && !info.IsDir() {
			return c, nil
		}
	}
	return "", fmt.Errorf("JAVA_HOME does not contain bin/java: %s", javaHome)
}

func toolVersion(path string, args ...string) string {
	if path == "" {
		return ""
	}
	ctx, cancel := context.WithTimeout(context.Background(), androidVersionTimeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, path, args...)
	out, err := cmd.CombinedOutput()
	text := strings.TrimSpace(string(out))
	if err != nil && text == "" {
		return ""
	}
	return firstLine(text)
}

func firstLine(s string) string {
	if i := strings.IndexByte(s, '\n'); i >= 0 {
		return strings.TrimSpace(s[:i])
	}
	return strings.TrimSpace(s)
}

func scanVersionDirs(root string) []string {
	entries, err := os.ReadDir(root)
	if err != nil {
		return []string{}
	}
	out := []string{}
	for _, e := range entries {
		if e.IsDir() {
			out = append(out, e.Name())
		}
	}
	sort.Slice(out, func(i, j int) bool { return versionLess(out[j], out[i]) })
	return out
}

func versionLess(a, b string) bool {
	as := strings.Split(a, "-")[0]
	bs := strings.Split(b, "-")[0]
	ap := strings.Split(as, ".")
	bp := strings.Split(bs, ".")
	for i := 0; i < len(ap) && i < len(bp); i++ {
		ai, aerr := strconv.Atoi(ap[i])
		bi, berr := strconv.Atoi(bp[i])
		if aerr == nil && berr == nil {
			if ai != bi {
				return ai < bi
			}
			continue
		}
		if ap[i] != bp[i] {
			return ap[i] < bp[i]
		}
	}
	return len(ap) < len(bp)
}

func scanAndroidPlatforms(sdk string) []AndroidPlatform {
	root := filepath.Join(sdk, "platforms")
	entries, err := os.ReadDir(root)
	if err != nil {
		return []AndroidPlatform{}
	}
	out := []AndroidPlatform{}
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		p := filepath.Join(root, e.Name())
		props := readProperties(filepath.Join(p, "source.properties"))
		api, _ := strconv.Atoi(props["AndroidVersion.ApiLevel"])
		out = append(out, AndroidPlatform{
			API:      api,
			Dir:      e.Name(),
			Version:  props["Platform.Version"],
			Codename: props["Platform.CodeName"],
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].API > out[j].API })
	return out
}

func scanCmdlineTools(sdk string) []string {
	root := filepath.Join(sdk, "cmdline-tools")
	entries, err := os.ReadDir(root)
	if err != nil {
		return []string{}
	}
	out := []string{}
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		if _, err := os.Stat(filepath.Join(root, e.Name(), "bin", exeName("sdkmanager"))); err == nil {
			out = append(out, e.Name())
		}
	}
	return out
}

func scanSystemImages(sdk string) []string {
	root := filepath.Join(sdk, "system-images")
	out := []string{}
	_ = filepath.WalkDir(root, func(path string, d os.DirEntry, err error) error {
		if err != nil || !d.IsDir() {
			return nil
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			return nil
		}
		depth := len(strings.Split(rel, string(os.PathSeparator)))
		if rel != "." && depth == 3 {
			out = append(out, filepath.ToSlash(rel))
		}
		if depth > 3 {
			return filepath.SkipDir
		}
		return nil
	})
	sort.Strings(out)
	return out
}

func readProperties(path string) map[string]string {
	out := map[string]string{}
	data, err := os.ReadFile(path)
	if err != nil {
		return out
	}
	for _, line := range strings.Split(string(data), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		if i := strings.IndexByte(line, '='); i > 0 {
			out[strings.TrimSpace(line[:i])] = strings.TrimSpace(line[i+1:])
		}
	}
	return out
}

func latestOrEmpty(values []string) string {
	if len(values) == 0 {
		return ""
	}
	return values[0]
}

func firstOrEmpty(values []string) string {
	if len(values) == 0 {
		return ""
	}
	return values[0]
}

func platformSummary(platforms []AndroidPlatform) string {
	if len(platforms) == 0 {
		return ""
	}
	parts := make([]string, 0, len(platforms))
	for _, p := range platforms {
		if p.API > 0 {
			parts = append(parts, fmt.Sprintf("API %d", p.API))
		} else {
			parts = append(parts, p.Dir)
		}
	}
	return strings.Join(parts, ", ")
}

func listAVDs(emulatorPath string) []string {
	ctx, cancel := context.WithTimeout(context.Background(), androidProbeTimeout)
	defer cancel()
	out, err := exec.CommandContext(ctx, emulatorPath, "-list-avds").Output()
	if err == nil {
		avds := []string{}
		for _, line := range strings.Split(string(out), "\n") {
			line = strings.TrimSpace(line)
			if line != "" {
				avds = append(avds, line)
			}
		}
		return avds
	}
	home, _ := os.UserHomeDir()
	if home == "" {
		return []string{}
	}
	entries, err := os.ReadDir(filepath.Join(home, ".android", "avd"))
	if err != nil {
		return []string{}
	}
	avds := []string{}
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".ini") {
			avds = append(avds, strings.TrimSuffix(e.Name(), ".ini"))
		}
	}
	return avds
}

func androidGuidance(env AndroidEnvironment) []string {
	guidance := []string{}
	if env.SDKPath == "" || !validSDKPath(env.SDKPath) {
		guidance = append(guidance,
			"No Android SDK detected. Install the command-line tools from https://developer.android.com/studio#command-line-tools-only, then install platform-tools, build-tools and a platform with sdkmanager.",
			"Alternatively set ANDROID_HOME/ANDROID_SDK_ROOT or a custom SDK path below. Existing environment variables are never modified.")
	}
	if env.ADBPath == "" {
		guidance = append(guidance,
			"ADB not found. Install Android SDK Platform Tools: https://developer.android.com/tools/releases/platform-tools/")
	}
	if env.JavaPath == "" {
		guidance = append(guidance,
			"No Java runtime found. Install a JDK 17+ (for example Temurin: https://adoptium.net/) and set JAVA_HOME if needed.")
	}
	if env.GradlePath == "" {
		guidance = append(guidance,
			"Gradle is not on PATH. Android projects normally include ./gradlew; a system Gradle is only needed for projects without a wrapper.")
	}
	if env.ScrcpyPath == "" {
		guidance = append(guidance,
			"scrcpy not found. Install it from the official project: https://github.com/Genymobile/scrcpy (do not download from unofficial sites).")
	}
	return guidance
}
