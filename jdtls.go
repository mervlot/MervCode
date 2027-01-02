package main

import (
	"archive/zip"
	"context"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
)

// ============================================================================
// Bundled Eclipse JDT Language Server (JDTLS) launcher.
//
// MervCode ships JDTLS under runtime/java/jdtls instead of requiring the user
// to install a `jdtls` wrapper script. We launch the Equinox launcher jar
// directly - the same invocation the official `jdtls` script uses - with:
//
//   - a stable per-project -data workspace (so reopening a project reuses
//     its index instead of rebuilding it),
//   - a JDK chosen by jdk.go (project JDK when set, otherwise a compatible
//     installed JDK; never a bare JRE for the compiler-dependent features),
//   - initializationOptions that enable Gradle import with the project's own
//     wrapper and Maven import via the embedded m2e.
//
// If the bundled runtime is absent but a `jdtls` launcher is on PATH, that is
// used instead so power users are not blocked.
// ============================================================================

func resolveJDTLSRuntimeDir() (string, error) {
	javaDir, err := resolveBundledRuntimeDir("java")
	if err != nil {
		return "", err
	}

	jdtlsDir := filepath.Join(javaDir, "jdtls")
	if info, err := os.Stat(jdtlsDir); err != nil || !info.IsDir() {
		return "", fmt.Errorf("bundled JDTLS directory not found at %s", jdtlsDir)
	}
	return jdtlsDir, nil
}

// jdtlsConfigDirName maps the current OS/architecture to the matching
// bundled config directory name.
func jdtlsConfigDirName() (string, error) {
	switch runtime.GOOS {
	case "windows":
		if runtime.GOARCH == "amd64" {
			return "config_win", nil
		}
	case "linux":
		switch runtime.GOARCH {
		case "amd64":
			return "config_linux", nil
		case "arm64":
			return "config_linux_arm", nil
		}
	case "darwin":
		switch runtime.GOARCH {
		case "amd64":
			return "config_mac", nil
		case "arm64":
			return "config_mac_arm", nil
		}
	}
	return "", fmt.Errorf("unsupported JDTLS platform: %s/%s", runtime.GOOS, runtime.GOARCH)
}

// findEquinoxLauncher scans pluginsDir for the base Equinox launcher jar,
// excluding the platform-specific fragments that sit alongside it.
func findEquinoxLauncher(pluginsDir string) (string, error) {
	entries, err := os.ReadDir(pluginsDir)
	if err != nil {
		return "", fmt.Errorf("read JDTLS plugins directory: %w", err)
	}

	const prefix = "org.eclipse.equinox.launcher_"
	fragments := []string{".win32.", ".gtk.", ".cocoa."}

	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		name := e.Name()
		if !strings.HasPrefix(name, prefix) || !strings.HasSuffix(name, ".jar") {
			continue
		}
		skip := false
		for _, marker := range fragments {
			if strings.Contains(name, marker) {
				skip = true
				break
			}
		}
		if skip {
			continue
		}
		return filepath.Join(pluginsDir, name), nil
	}
	return "", fmt.Errorf("JDTLS Equinox launcher jar not found in %s", pluginsDir)
}

// jdtlsWorkspaceDir returns a stable, writable per-project workspace
// directory for JDTLS's `-data` flag.
func jdtlsWorkspaceDir(projectRoot string) (string, error) {
	cacheDir, err := os.UserCacheDir()
	if err != nil {
		return "", fmt.Errorf("resolve user cache directory: %w", err)
	}

	dir := filepath.Join(cacheDir, "MervCode", "jdtls-workspaces", projectHash(projectRoot))
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", fmt.Errorf("create JDTLS workspace directory: %w", err)
	}
	return dir, nil
}

// jdtlsAvailable is a cheap, process-free check for whether JDTLS can be
// launched right now: the bundle (or a PATH launcher) is present *and* a JDK
// that satisfies the server's own requirement is installed. Checking the JDK
// version here rather than only that some JDK exists is what keeps the panel
// from saying "available" while the server dies during OSGi resolution.
func jdtlsAvailable() bool {
	if _, err := resolveJDTLSRunJDK(resolveJDTLSRuntimeDirOrEmpty()); err != nil {
		return false
	}
	if _, err := exec.LookPath("jdtls"); err == nil {
		return true
	}
	runtimeDir, err := resolveJDTLSRuntimeDir()
	if err != nil {
		return false
	}
	configName, err := jdtlsConfigDirName()
	if err != nil {
		return false
	}
	if info, err := os.Stat(filepath.Join(runtimeDir, configName, "config.ini")); err != nil || info.IsDir() {
		return false
	}
	_, err = findEquinoxLauncher(filepath.Join(runtimeDir, "plugins"))
	return err == nil
}

// jdtlsDefaultMinJava is the floor used when the bundled plugins do not
// declare an execution environment of their own. JDTLS 1.44 (2025) raised its
// minimum to 21; recent builds ship bundles that declare JavaSE-25 in their
// manifests, and launching those on an older JDK dies during OSGi resolution
// with "Application org.eclipse.jdt.ls.core.id1 could not be found in the
// registry" (exit code 13) - a failure that is impossible to diagnose from
// the outside, so the real number is read from the bundles below.
const jdtlsDefaultMinJava = 21

var (
	javaSERe = regexp.MustCompile(`JavaSE[- ]?(\d+)`)
	eeFilter = regexp.MustCompile(`osgi\.ee`)
	eeVer    = regexp.MustCompile(`version="?\s*(\d+)`)
)

// jdtlsMinJava scans the bundled plugins for the highest JavaSE execution
// environment any of them requires, which is the minimum JDK the server can
// run on. Returns 0 when nothing declares one. The scan reads every plugin
// manifest, so it is cached per runtime directory: it runs on every LSP
// session start and on every panel render, and the answer only changes when
// the bundle is replaced.
func jdtlsMinJava(runtimeDir string) int {
	jdtlsMinJavaCache.mu.Lock()
	cached, ok := jdtlsMinJavaCache.byDir[runtimeDir]
	jdtlsMinJavaCache.mu.Unlock()
	if ok {
		return cached
	}

	min := scanJDTLSMinJava(runtimeDir)

	jdtlsMinJavaCache.mu.Lock()
	jdtlsMinJavaCache.byDir[runtimeDir] = min
	jdtlsMinJavaCache.mu.Unlock()
	return min
}

var jdtlsMinJavaCache = struct {
	mu    sync.Mutex
	byDir map[string]int
}{byDir: map[string]int{}}

// resetJDTLSMinJavaCache drops the scan cache. Tests use it between steps.
func resetJDTLSMinJavaCache() {
	jdtlsMinJavaCache.mu.Lock()
	jdtlsMinJavaCache.byDir = map[string]int{}
	jdtlsMinJavaCache.mu.Unlock()
}

// scanJDTLSMinJava is the uncached half of jdtlsMinJava.
func scanJDTLSMinJava(runtimeDir string) int {
	plugins := filepath.Join(runtimeDir, "plugins")
	entries, err := os.ReadDir(plugins)
	if err != nil {
		return 0
	}
	best := 0
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".jar") {
			continue
		}
		if n := jarRequiredJava(filepath.Join(plugins, entry.Name())); n > best {
			best = n
		}
	}
	return best
}

// jarRequiredJava reads a jar's manifest and returns the highest JavaSE level
// it requires.
func jarRequiredJava(path string) int {
	reader, err := zip.OpenReader(path)
	if err != nil {
		return 0
	}
	defer reader.Close()

	for _, file := range reader.File {
		if file.Name != "META-INF/MANIFEST.MF" {
			continue
		}
		rc, err := file.Open()
		if err != nil {
			return 0
		}
		data, err := io.ReadAll(rc)
		rc.Close()
		if err != nil {
			return 0
		}
		return requiredJavaFromManifest(string(data))
	}
	return 0
}

// requiredJavaFromManifest picks the highest JavaSE level out of a manifest.
// Both spellings carry it: Bundle-RequiredExecutionEnvironment: JavaSE-21 and
// the osgi.ee capability filter (&(osgi.ee=JavaSE)(version=25)).
func requiredJavaFromManifest(manifest string) int {
	// Manifest attributes wrap at 72 bytes; continuation lines start with a
	// space, so joining them is enough to see whole attributes.
	unwrapped := strings.ReplaceAll(manifest, "\r\n ", "")
	unwrapped = strings.ReplaceAll(unwrapped, "\n ", "")
	unwrapped = strings.ReplaceAll(unwrapped, "\r\n", "\n")

	best := 0
	for _, line := range strings.Split(unwrapped, "\n") {
		lower := strings.ToLower(line)
		isExecutionEnv := strings.Contains(lower, "bundle-requiredexecutionenvironment")
		isEEFilter := strings.Contains(lower, "require-capability") && eeFilter.MatchString(line)
		if !isExecutionEnv && !isEEFilter {
			continue
		}
		// A line can carry several levels ("JavaSE-1.8,JavaSE-17") and the
		// highest one is what the bundle actually requires.
		for _, m := range javaSERe.FindAllStringSubmatch(line, -1) {
			if n, err := strconv.Atoi(m[1]); err == nil && n > best {
				best = n
			}
		}
		if isEEFilter {
			for _, m := range eeVer.FindAllStringSubmatch(line, -1) {
				if n, err := strconv.Atoi(m[1]); err == nil && n > best {
					best = n
				}
			}
		}
	}
	return best
}

// jdtlsRequiredJava is the JDK the bundled JDTLS needs to run.
func jdtlsRequiredJava(runtimeDir string) int {
	if n := jdtlsMinJava(runtimeDir); n > 0 {
		return n
	}
	return jdtlsDefaultMinJava
}

// resolveJDTLSRunJDK picks the JDK that *launches* JDTLS. This is not the
// project JDK: the project may legitimately be Java 17 while the server itself
// needs 21 (or 25 for the newest bundles). Candidates are tried in
// jdkCandidates order - configured, JAVA_HOME, PATH, then discovered - and the
// first one that satisfies the server's requirement wins, so an explicit
// choice is honoured as long as it can actually run the server.
func resolveJDTLSRunJDK(runtimeDir string) (JDKInfo, error) {
	return pickJDTLSRunJDK(jdkCandidates(loadJVMConfig(), nil), jdtlsRequiredJava(runtimeDir))
}

// pickJDTLSRunJDK is the pure part of resolveJDTLSRunJDK: first candidate that
// can run the server, or an error that says what was found and what is needed.
func pickJDTLSRunJDK(candidates []JDKInfo, required int) (JDKInfo, error) {
	for _, jdk := range candidates {
		if jdk.Major >= required {
			return jdk, nil
		}
	}
	if len(candidates) == 0 {
		return JDKInfo{}, fmt.Errorf("no JDK found, and JDTLS needs JDK %d or newer to run: install one from https://adoptium.net/ and put `java` on PATH, set JAVA_HOME, or choose it in Settings → Languages → Java", required)
	}
	return JDKInfo{}, fmt.Errorf("JDTLS needs JDK %d or newer to run and none is installed (found %s): install JDK %d+ from https://adoptium.net/ or point Settings → Languages → Java at one", required, describeJDKs(candidates), required)
}

// jdtlsVersion is reported in logs and errors so a failing launch is traceable
// to the bundle that produced it.
func jdtlsVersion(runtimeDir string) string {
	entries, err := os.ReadDir(filepath.Join(runtimeDir, "plugins"))
	if err != nil {
		return ""
	}
	names := make([]string, 0, len(entries))
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), "org.eclipse.jdt.ls.core_") {
			names = append(names, entry.Name())
		}
	}
	if len(names) == 0 {
		return ""
	}
	sort.Strings(names)
	return strings.TrimSuffix(strings.TrimPrefix(names[len(names)-1], "org.eclipse.jdt.ls.core_"), ".jar")
}

// ResolveJDTLS builds the exact JVM invocation for JDTLS against projectRoot.
func ResolveJDTLS(_ context.Context, projectRoot string) (string, []string, []string, error) {
	// The JDK that runs the server and the JDK that compiles the project are
	// two different questions; only the first one has to satisfy the server's
	// own requirement (see resolveJDTLSRunJDK).
	runJDK, err := resolveJDTLSRunJDK(resolveJDTLSRuntimeDirOrEmpty())
	if err != nil {
		return "", nil, nil, err
	}

	var env []string
	env = append(env,
		"JAVA_HOME="+runJDK.Home,
		"PATH="+filepath.Join(runJDK.Home, "bin")+string(os.PathListSeparator)+os.Getenv("PATH"),
	)

	// Respect a project's org.gradle.java.home for Gradle import too.
	if projectRoot != "" {
		if home := gradleJavaHomeFromProperties(projectRoot); home != "" {
			env = append(env, "GRADLE_OPTS=-Dorg.gradle.java.home="+home)
		}
	}

	workspaceDir, err := jdtlsWorkspaceDir(projectRoot)
	if err != nil {
		return "", nil, nil, err
	}

	// Prefer the bundled distribution; fall back to a PATH launcher.
	runtimeDir, runtimeErr := resolveJDTLSRuntimeDir()
	if runtimeErr == nil {
		configName, err := jdtlsConfigDirName()
		if err != nil {
			return "", nil, nil, err
		}
		configDir := filepath.Join(runtimeDir, configName)
		if info, err := os.Stat(filepath.Join(configDir, "config.ini")); err != nil || info.IsDir() {
			return "", nil, nil, fmt.Errorf("JDTLS config.ini not found at %s", filepath.Join(configDir, "config.ini"))
		}
		launcherJar, err := findEquinoxLauncher(filepath.Join(runtimeDir, "plugins"))
		if err != nil {
			return "", nil, nil, err
		}

		args := jdtlsLaunchArgs(configDir, launcherJar, workspaceDir, runJDK)
		jvmLog.Infof("JDTLS %s will run on %s (%s, JDK %d), minimum %d, project root %s",
			jdtlsVersion(runtimeDir), runJDK.Home, runJDK.Version, runJDK.Major,
			jdtlsRequiredJava(runtimeDir), projectRoot)
		return runJDK.JavaExe, args, env, nil
	}

	if p, err := exec.LookPath("jdtls"); err == nil {
		// The official launcher script honours -data itself.
		return p, []string{"-data", workspaceDir}, env, nil
	}

	return "", nil, nil, fmt.Errorf("JDTLS is not available: %v, and no `jdtls` launcher was found on PATH", runtimeErr)
}

// resolveJDTLSRuntimeDirOrEmpty is resolveJDTLSRuntimeDir for the one caller
// that wants to fall back to a PATH `jdtls` launcher when the bundle is
// missing: an empty string means "unknown", and jdtlsRequiredJava falls back to
// its documented default in that case.
func resolveJDTLSRuntimeDirOrEmpty() string {
	dir, err := resolveJDTLSRuntimeDir()
	if err != nil {
		return ""
	}
	return dir
}

// jdtlsLaunchArgs builds the JVM invocation, mirroring the official `jdtls`
// launcher script (org.eclipse.jdt.ls.product/scripts/jdtls.py):
//
//   - the bundled config_<platform> is handed over as the *shared*
//     configuration area and marked read-only, with cascading enabled, so
//     JDTLS never writes into the application bundle and every project keeps
//     its own configuration under its -data directory. Passing it as
//     -configuration instead (what MervCode used to do) makes JDTLS write
//     there - which fails on a read-only install and can leave a half-written
//     config.ini behind for the next launch.
//   - -Xms1G, --add-modules=ALL-SYSTEM and the two --add-opens the platform
//     needs, all before -jar so the launcher JVM sees them.
//   - the JDK 24+ XML entity limits, which the official script prepends when
//     the runtime is new enough to need them (large Maven POMs otherwise
//     blow up with "DOCTYPE is disallowed").
func jdtlsLaunchArgs(configDir, launcherJar, workspaceDir string, jdk JDKInfo) []string {
	var args []string
	if jdk.Major >= 24 {
		args = append(args,
			"-Djdk.xml.maxGeneralEntitySizeLimit=0",
			"-Djdk.xml.totalEntitySizeLimit=0",
		)
	}
	args = append(args,
		"-Declipse.application=org.eclipse.jdt.ls.core.id1",
		"-Dosgi.bundles.defaultStartLevel=4",
		"-Declipse.product=org.eclipse.jdt.ls.core.product",
		"-Dlog.level=WARNING",
		"-Dosgi.checkConfiguration=true",
		"-Dosgi.sharedConfiguration.area="+configDir,
		"-Dosgi.sharedConfiguration.area.readOnly=true",
		"-Dosgi.configuration.cascaded=true",
		"-Xms1G",
		"-Xmx1G",
		"--add-modules=ALL-SYSTEM",
		"--add-opens", "java.base/java.util=ALL-UNNAMED",
		"--add-opens", "java.base/java.lang=ALL-UNNAMED",
		"-jar", launcherJar,
		"-data", workspaceDir,
	)
	return args
}

// jdtlsJavaSettings builds the `java` settings map JDTLS reads from its
// workspace configuration. It is the single source of truth for both the
// `initializationOptions.settings.java` payload and the
// `workspace/didChangeConfiguration` / `workspace/configuration` answers.
//
// The JDK used here must match the one ResolveJDTLS starts the server with, so
// both go through resolveJDKForProject and honour project-local overrides such
// as org.gradle.java.home.
func jdtlsJavaSettings(projectRoot string) map[string]any {
	javaSettings := map[string]any{
		"import": map[string]any{
			"gradle": map[string]any{
				"enabled": true,
				// Let Buildship use the project's own ./gradlew.
				"wrapper": map[string]any{"enabled": true},
			},
			"maven": map[string]any{"enabled": true},
		},
		"configuration": map[string]any{
			// Ask before touching a Gradle build file; "automatic"
			// would rewrite user builds on every JDK change.
			"updateBuildConfiguration": "interactive",
		},
		"autobuild": map[string]any{"enabled": true},
		"completion": map[string]any{
			"guessMethodArguments": "insertBestGuessedArguments",
			"favoriteStaticMembers": []string{
				"org.junit.jupiter.api.Assertions.*",
				"org.junit.Assert.*",
			},
		},
		"errors": map[string]any{
			// A folder with no pom.xml / build.gradle has no classpath by
			// definition, and JDTLS then marks the file "Classpath is
			// incomplete. Only syntax errors will be reported" as a
			// warning. That is a property of the project model, not of
			// the code - there is nothing to fix - so it is not shown as
			// a problem. A real build file still gets the full classpath.
			"incompleteClasspath": map[string]any{"severity": "ignore"},
		},
		"signatureHelp": map[string]any{"enabled": true},
		"format":        map[string]any{"enabled": true},
		"saveActions":   map[string]any{"organizeImports": false},
		"references": map[string]any{
			"includeDecompiledSources": true,
		},
		"contentProvider": map[string]any{
			"preferred": "standard",
		},
		"implementationCodeLens": "all",
		"referencesCodeLens":     map[string]any{"enabled": true},
	}

	// Give JDTLS an explicit runtime so standalone projects don't default to
	// an old compliance level (which causes "var is a restricted type name"
	// and similar false diagnostics).
	if jdk, err := resolveJDKForProject(projectRoot); err == nil {
		name := "JavaSE-" + fmt.Sprintf("%d", jdk.Major)
		if jdk.Major <= 0 {
			name = "JavaSE-21"
		}
		runtimes := []map[string]any{{"name": name, "path": jdk.Home, "default": true}}
		javaSettings["configuration"].(map[string]any)["runtimes"] = runtimes
		javaSettings["import"].(map[string]any)["gradle"].(map[string]any)["java"] = map[string]any{"home": jdk.Home}
		if jdk.Major > 0 {
			javaSettings["project"] = map[string]any{
				"encoding": "UTF-8",
			}
		}
	}

	return javaSettings
}

// jdtlsInitializationOptions is sent in the LSP initialize request. JDTLS
// understands a `settings.java` map here (the same keys as its workspace
// settings), which lets import/formatting behave correctly before the user
// opens any settings file. Gradle import uses the project wrapper by default;
// Maven import is handled by the embedded m2e.
func jdtlsInitializationOptions(projectRoot string) map[string]any {
	return map[string]any{
		"settings": map[string]any{
			"java": jdtlsJavaSettings(projectRoot),
		},
	}
}

// JavaEnvironment reports the Java/Kotlin environment to the settings UI.
type JavaEnvironment struct {
	JDKs        []JDKInfo `json:"jdks"`
	SelectedJDK *JDKInfo  `json:"selectedJdk"`
	JDKError    string    `json:"jdkError,omitempty"`

	// JDTLS runs on its own JDK, which may be a different one from the project
	// JDK: the server needs 21+ (25 for the newest bundles), a project may
	// legitimately compile against 17.
	JDTLSRunJDK       *JDKInfo `json:"jdtlsRunJdk,omitempty"`
	JDTLSRequiredJava int      `json:"jdtlsRequiredJava,omitempty"`

	JDTLSAvailable  bool         `json:"jdtlsAvailable"`
	JDTLError       string       `json:"jdtlsError,omitempty"`
	KotlinAvailable bool         `json:"kotlinAvailable"`
	KotlinError     string       `json:"kotlinError,omitempty"`
	Gradle          GradleStatus `json:"gradle"`
	Config          JVMConfig    `json:"config"`
}

// JavaEnv returns the resolved Java/Kotlin environment for the settings UI.
func (a *App) JavaEnv() JavaEnvironment {
	cfg := loadJVMConfig()
	env := JavaEnvironment{
		JDKs:   a.DetectJDKs(),
		Config: cfg,
		Gradle: detectGradle(""),
	}
	if jdk, err := resolveJDK(cfg, nil); err == nil {
		env.SelectedJDK = &jdk
	} else {
		env.JDKError = err.Error()
	}
	env.JDTLSRequiredJava = jdtlsRequiredJava(resolveJDTLSRuntimeDirOrEmpty())
	if runJDK, err := resolveJDTLSRunJDK(resolveJDTLSRuntimeDirOrEmpty()); err == nil {
		env.JDTLSRunJDK = &runJDK
	}
	if jdtlsAvailable() {
		env.JDTLSAvailable = true
	} else if _, err := resolveJDTLSRuntimeDir(); err != nil {
		env.JDTLError = err.Error()
	} else if _, err := resolveJDTLSRunJDK(resolveJDTLSRuntimeDirOrEmpty()); err != nil {
		// The bundle is there but nothing can run it: say which JDKs were
		// found and what the server needs, rather than "not installed".
		env.JDTLError = err.Error()
	} else {
		env.JDTLError = "bundled JDTLS launcher or configuration is incomplete"
	}
	if kotlinLSAvailable() {
		env.KotlinAvailable = true
	} else if _, err := resolveKotlinLSRuntimeDir(); err != nil {
		env.KotlinError = err.Error()
	} else {
		env.KotlinError = "Kotlin language server launcher not found"
	}
	return env
}
