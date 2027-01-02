package main

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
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
// launched right now.
func jdtlsAvailable() bool {
	_, err := resolveJDK(loadJVMConfig(), nil)
	if err != nil {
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

// ResolveJDTLS builds the exact JVM invocation for JDTLS against projectRoot.
func ResolveJDTLS(_ context.Context, projectRoot string) (string, []string, []string, error) {
	jdk, err := resolveJDKForProject(projectRoot)
	if err != nil {
		return "", nil, nil, err
	}

	var env []string
	env = append(env,
		"JAVA_HOME="+jdk.Home,
		"PATH="+filepath.Join(jdk.Home, "bin")+string(os.PathListSeparator)+os.Getenv("PATH"),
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

		args := []string{
			"-Declipse.application=org.eclipse.jdt.ls.core.id1",
			"-Dosgi.bundles.defaultStartLevel=4",
			"-Declipse.product=org.eclipse.jdt.ls.core.product",
			"-Dlog.level=WARNING",
			"-Xmx1G",
			"--add-modules=ALL-SYSTEM",
			"--add-opens", "java.base/java.util=ALL-UNNAMED",
			"--add-opens", "java.base/java.lang=ALL-UNNAMED",
			"-jar", launcherJar,
			"-configuration", configDir,
			"-data", workspaceDir,
		}
		return jdk.JavaExe, args, env, nil
	}

	if p, err := exec.LookPath("jdtls"); err == nil {
		// The official launcher script honours -data itself.
		return p, []string{"-data", workspaceDir}, env, nil
	}

	return "", nil, nil, fmt.Errorf("JDTLS is not available: %v, and no `jdtls` launcher was found on PATH", runtimeErr)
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
	JDKs            []JDKInfo    `json:"jdks"`
	SelectedJDK     *JDKInfo     `json:"selectedJdk"`
	JDKError        string       `json:"jdkError,omitempty"`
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
	if jdtlsAvailable() {
		env.JDTLSAvailable = true
	} else {
		if _, err := resolveJDTLSRuntimeDir(); err != nil {
			env.JDTLError = err.Error()
		} else if _, err := resolveJDK(cfg, nil); err != nil {
			env.JDTLError = err.Error()
		} else {
			env.JDTLError = "bundled JDTLS launcher or configuration is incomplete"
		}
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
