package main

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

// KotlinComponentStatus describes one independently-installable Kotlin component.
// The compiler, runtime launcher, stdlib, language server, and Java runtime are
// reported separately so a missing optional component never makes the compiler
// look missing.
type KotlinComponentStatus struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Path        string `json:"path,omitempty"`
	Version     string `json:"version,omitempty"`
	Installed   bool   `json:"installed"`
	Required    bool   `json:"required"`
	Functional  bool   `json:"functional"`
	Error       string `json:"error,omitempty"`
	InstallHint string `json:"installHint,omitempty"`
}

type KotlinEnvironment struct {
	Compiler   KotlinComponentStatus   `json:"compiler"`
	Runtime    KotlinComponentStatus   `json:"runtime"`
	Stdlib     KotlinComponentStatus   `json:"stdlib"`
	Language   KotlinComponentStatus   `json:"languageServer"`
	Java       KotlinComponentStatus   `json:"javaRuntime"`
	Components []KotlinComponentStatus `json:"components"`
}

// KotlinEnvironment reports Kotlin component status independently.
func (a *App) KotlinEnvironment() KotlinEnvironment {
	return detectKotlinEnvironment()
}

var (
	kotlinEnvMu    sync.Mutex
	kotlinEnvCache *KotlinEnvironment
	kotlinEnvWhen  time.Time
)

func invalidateKotlinCache() {
	kotlinEnvMu.Lock()
	kotlinEnvCache = nil
	kotlinEnvWhen = time.Time{}
	kotlinEnvMu.Unlock()
}

// detectKotlinEnvironment caches the (JVM/probe based) result briefly so
// repeated sidebar refreshes and editor prompts stay responsive.
func detectKotlinEnvironment() KotlinEnvironment {
	kotlinEnvMu.Lock()
	if kotlinEnvCache != nil && time.Since(kotlinEnvWhen) < 10*time.Second {
		cached := *kotlinEnvCache
		kotlinEnvMu.Unlock()
		return cached
	}
	kotlinEnvMu.Unlock()

	env := buildKotlinEnvironment()

	kotlinEnvMu.Lock()
	kotlinEnvCache = &env
	kotlinEnvWhen = time.Now()
	kotlinEnvMu.Unlock()
	return env
}

func buildKotlinEnvironment() KotlinEnvironment {
	compiler := detectKotlinCompilerStatus()
	runtimeLauncher := detectKotlinRuntimeStatus()
	stdlib := detectKotlinStdlibStatus(compiler.Path)
	lsp := detectKotlinLSPStatus()
	java := detectKotlinJavaStatus()

	env := KotlinEnvironment{
		Compiler: compiler,
		Runtime:  runtimeLauncher,
		Stdlib:   stdlib,
		Language: lsp,
		Java:     java,
	}
	env.Components = []KotlinComponentStatus{compiler, runtimeLauncher, stdlib, lsp, java}
	return env
}

func detectKotlinCompiler() (installed bool, path string, version string) {
	status := detectKotlinCompilerStatus()
	return status.Functional, status.Path, status.Version
}

func detectKotlinCompilerStatus() KotlinComponentStatus {
	status := KotlinComponentStatus{
		ID:          "kotlinc",
		Name:        "Kotlin compiler (kotlinc)",
		Required:    true,
		InstallHint: "Install Kotlin from https://kotlinlang.org/docs/command-line.html or via SDKMAN/Homebrew/your package manager.",
	}
	path := findKotlinBinary("kotlinc")
	if path == "" {
		status.Error = "kotlinc not found"
		return status
	}
	status.Path = path
	status.Installed = true
	// Reading build.txt is instant; `kotlinc -version` starts a JVM and can
	// take 10-20s on some machines, which must never block the editor.
	version, err := kotlinVersionFromHome(path)
	if err != nil {
		version, err = probeKotlinVersion(path, "-version")
		if err != nil {
			status.Error = err.Error()
			return status
		}
	}
	status.Version = version
	status.Functional = true
	return status
}

func detectKotlinRuntimeStatus() KotlinComponentStatus {
	status := KotlinComponentStatus{
		ID:          "kotlin",
		Name:        "Kotlin runtime launcher (kotlin)",
		Required:    false,
		InstallHint: "The kotlin launcher is usually installed alongside kotlinc.",
	}
	path := findKotlinBinary("kotlin")
	if path == "" {
		status.Error = "kotlin launcher not found"
		return status
	}
	status.Path = path
	status.Installed = true
	version, err := kotlinVersionFromHome(path)
	if err != nil {
		version, err = probeKotlinVersion(path, "-version")
		if err != nil {
			status.Error = err.Error()
			return status
		}
	}
	status.Version = version
	status.Functional = true
	return status
}

func detectKotlinStdlibStatus(compilerPath string) KotlinComponentStatus {
	status := KotlinComponentStatus{
		ID:          "stdlib",
		Name:        "Kotlin standard library",
		Required:    false,
		InstallHint: "The Kotlin stdlib is normally bundled with the Kotlin compiler distribution.",
	}
	if compilerPath == "" {
		status.Error = "compiler not found; stdlib location unknown"
		return status
	}
	root := kotlinHomeFor(compilerPath)
	candidates := []string{
		filepath.Join(root, "lib", "kotlin-stdlib.jar"),
		filepath.Join(root, "libexec", "lib", "kotlin-stdlib.jar"),
	}
	for _, candidate := range candidates {
		if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
			status.Installed = true
			status.Functional = true
			status.Path = candidate
			return status
		}
	}
	// Homebrew/cellar layouts may keep libs elsewhere; do a shallow glob.
	for _, pattern := range []string{
		filepath.Join(root, "lib", "kotlin-stdlib*.jar"),
		filepath.Join(root, "libexec", "lib", "kotlin-stdlib*.jar"),
	} {
		matches, _ := filepath.Glob(pattern)
		if len(matches) > 0 {
			status.Installed = true
			status.Functional = true
			status.Path = matches[0]
			return status
		}
	}
	status.Error = "kotlin-stdlib.jar not found near compiler"
	return status
}

func detectKotlinLSPStatus() KotlinComponentStatus {
	status := KotlinComponentStatus{
		ID:          "kotlin-lsp",
		Name:        "Kotlin language server",
		Required:    true,
		InstallHint: "The Kotlin language server is bundled with MervCode under runtime/kotlin/kotlin-lsp-<platform>, or install from https://github.com/Kotlin/kotlin-lsp.",
	}
	dir, err := resolveKotlinLSRuntimeDir()
	if err != nil {
		status.Error = err.Error()
		return status
	}
	entry, err := kotlinLSPEntrypoint(dir)
	if err != nil {
		status.Error = err.Error()
		return status
	}
	status.Installed = true
	status.Path = entry
	// Functional means we can actually run it (has bundled JBR or a JDK).
	if kotlinLSAvailable() {
		status.Functional = true
		// Try to surface a version from VERSION.txt if present.
		if data, readErr := os.ReadFile(filepath.Join(dir, "VERSION.txt")); readErr == nil {
			status.Version = strings.TrimSpace(string(data))
		}
	} else {
		status.Error = "Kotlin LSP is present but no compatible Java runtime was found"
	}
	return status
}

func detectKotlinJavaStatus() KotlinComponentStatus {
	status := KotlinComponentStatus{
		ID:          "java-runtime",
		Name:        "Java runtime (for Kotlin LSP/tools)",
		Required:    false,
		InstallHint: "Install a JDK 17+ or use MervCode's JDK manager.",
	}
	// Prefer the Kotlin LSP's bundled JBR.
	if dir, err := resolveKotlinLSRuntimeDir(); err == nil {
		if java := kotlinLSPJavaExecutable(kotlinLSPJBRDir(dir)); java != "" {
			status.Installed = true
			status.Functional = true
			status.Path = java
			status.Version = "bundled JBR"
			return status
		}
	}
	if jdk, err := resolveJDK(loadJVMConfig(), nil); err == nil {
		status.Installed = true
		status.Functional = true
		status.Path = jdk.JavaExe
		status.Version = jdk.Version
		return status
	}
	status.Error = "no compatible Java runtime found"
	return status
}

func findKotlinBinary(name string) string {
	exe := name
	if runtime.GOOS == "windows" {
		exe += ".bat"
		if p, err := exec.LookPath(exe); err == nil {
			return p
		}
		exe = name + ".cmd"
		if p, err := exec.LookPath(exe); err == nil {
			return p
		}
		exe = name
	}
	if p, err := exec.LookPath(exe); err == nil {
		return p
	}

	var candidates []string
	if home, err := os.UserHomeDir(); err == nil {
		candidates = append(candidates,
			filepath.Join(home, ".sdkman", "candidates", "kotlin", "current", "bin", name),
			filepath.Join(home, ".local", "share", "mise", "installs", "kotlin", "latest", "bin", name),
		)
	}
	switch runtime.GOOS {
	case "darwin":
		candidates = append(candidates,
			"/opt/homebrew/bin/"+name,
			"/usr/local/bin/"+name,
		)
		for _, pattern := range []string{"/opt/homebrew/Cellar/kotlin/*/bin/" + name, "/usr/local/Cellar/kotlin/*/bin/" + name} {
			candidates = append(candidates, globPaths(pattern)...)
		}
	case "linux":
		candidates = append(candidates,
			"/usr/bin/"+name,
			"/usr/local/bin/"+name,
			"/snap/bin/"+name,
		)
		candidates = append(candidates, globPaths("/usr/share/kotlin*/bin/"+name)...)
	case "windows":
		if local := os.Getenv("LOCALAPPDATA"); local != "" {
			candidates = append(candidates, filepath.Join(local, "Programs", "Kotlin", "bin", name+".bat"))
		}
	}
	for _, candidate := range candidates {
		if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
			return candidate
		}
	}
	return ""
}

// kotlinHomeFor resolves the distribution root for a launcher, following the
// bin/ wrapper (and symlinks, e.g. /usr/local/bin/kotlinc -> /opt/kotlinc/bin).
func kotlinHomeFor(binary string) string {
	path := binary
	if resolved, err := filepath.EvalSymlinks(binary); err == nil {
		path = resolved
	}
	return filepath.Dir(filepath.Dir(path))
}

// kotlinVersionFromHome reads <home>/build.txt, which is how the official
// Kotlin distribution records its version. This avoids a multi-second JVM
// start just to display a version string.
func kotlinVersionFromHome(binary string) (string, error) {
	home := kotlinHomeFor(binary)
	for _, candidate := range []string{
		filepath.Join(home, "build.txt"),
		filepath.Join(home, "lib", "build.txt"),
	} {
		data, err := os.ReadFile(candidate)
		if err != nil {
			continue
		}
		version := strings.TrimSpace(string(data))
		if version != "" {
			return version, nil
		}
	}
	return "", fmt.Errorf("Kotlin build.txt not found under %s", home)
}

func probeKotlinVersion(binary string, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, binary, args...)
	out, err := cmd.CombinedOutput()
	text := strings.TrimSpace(string(out))
	if err != nil && text == "" {
		return "", err
	}
	// Typical: "info: kotlinc-jvm 2.0.21 (JRE 21.0.7+6-Ubuntu-0ubuntu124.04)"
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		lower := strings.ToLower(line)
		if strings.Contains(lower, "kotlin") || strings.Contains(lower, "kotlinc") {
			// extract version token
			for _, field := range strings.Fields(line) {
				field = strings.Trim(field, "(),")
				if len(field) > 0 && field[0] >= '0' && field[0] <= '9' && strings.Contains(field, ".") {
					return field, nil
				}
			}
			return line, nil
		}
	}
	if text != "" {
		return strings.Split(text, "\n")[0], nil
	}
	return "", fmt.Errorf("no version output")
}

// KotlinInstallComponent installs a Kotlin component where MervCode can do so
// safely. We do NOT install a JDK if one is already suitable; JDK management
// belongs to the existing JDK manager.
func (a *App) KotlinInstallComponent(component string) (KotlinEnvironment, error) {
	invalidateKotlinCache()
	switch component {
	case "kotlin-lsp":
		// The Kotlin LSP is a bundled/distributed runtime; point users at the
		// supported manual/configured paths instead of pretending to automate it.
		return detectKotlinEnvironment(), fmt.Errorf("Kotlin language server installation is not automated; unpack the official distribution under runtime/kotlin/kotlin-lsp-<platform> or set the Kotlin LSP directory in the Java & Kotlin panel")
	case "kotlinc", "kotlin", "compiler":
		return detectKotlinEnvironment(), fmt.Errorf("automatic Kotlin compiler installation is not configured; install Kotlin via SDKMAN (sdk install kotlin), Homebrew (brew install kotlin), or https://kotlinlang.org/docs/command-line.html")
	default:
		return detectKotlinEnvironment(), fmt.Errorf("unknown Kotlin component %q", component)
	}
}
