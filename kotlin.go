package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

// ============================================================================
// JetBrains Kotlin LSP launcher (Kotlin/kotlin-lsp).
//
// MervCode supports per-platform Kotlin LSP distributions under runtime/kotlin.
// The distribution bundles its own JetBrains Runtime (jbr/), which is the
// preferred way to run it because it matches what JetBrains tested. If the JBR
// is absent (some repackaged builds), the configured system JDK is used
// instead.
//
// Observed layouts:
//
//	Linux/macOS:  bin/intellij-server        (or bin/kotlin-lsp)
//	Windows:      bin/intellij-server.exe
//	all:          jbr/ (optional), lib/, plugins/, modules/
//
// Invocation: intellij-server --stdio --system-path <per-project cache dir>
// ============================================================================

const kotlinLSPLegacyRelDir = "kotlin-lsp"

// kotlinLSPPlatformDirs returns candidate distribution directory names,
// most-specific first.
func kotlinLSPPlatformDirs() []string {
	osName := runtime.GOOS
	arch := runtime.GOARCH
	switch arch {
	case "amd64":
		arch = "x64"
	case "arm64":
		arch = "arm64"
	case "386":
		arch = "x86"
	}
	osLabel := osName
	if osName == "darwin" {
		osLabel = "macos"
	}
	return []string{
		fmt.Sprintf("kotlin-lsp-%s-%s", osLabel, arch),
		fmt.Sprintf("kotlin-lsp-%s_%s", osName, arch),
		fmt.Sprintf("kotlin-lsp-%s-%s", osName, arch),
		kotlinLSPLegacyRelDir,
	}
}

// resolveKotlinLSRuntimeDir locates the Kotlin LSP distribution for this
// platform. An explicitly configured directory wins.
func resolveKotlinLSRuntimeDir() (string, error) {
	if configured := strings.TrimSpace(loadJVMConfig().KotlinLSPPath); configured != "" {
		if info, err := os.Stat(configured); err == nil && info.IsDir() {
			return configured, nil
		}
		return "", fmt.Errorf("configured Kotlin LSP path is not a directory: %s", configured)
	}

	kotlinDir, err := resolveBundledRuntimeDir("kotlin")
	if err != nil {
		return "", err
	}

	var tried []string
	for _, name := range kotlinLSPPlatformDirs() {
		dir := filepath.Join(kotlinDir, name)
		tried = append(tried, dir)
		if info, err := os.Stat(dir); err == nil && info.IsDir() {
			if _, err := kotlinLSPEntrypoint(dir); err == nil {
				return dir, nil
			}
		}
	}
	return "", fmt.Errorf("no Kotlin LSP distribution for %s/%s under %s (looked in: %s)", runtime.GOOS, runtime.GOARCH, kotlinDir, strings.Join(tried, ", "))
}

// kotlinLSPEntrypoint returns the native launcher for this platform.
func kotlinLSPEntrypoint(runtimeDir string) (string, error) {
	names := []string{"intellij-server"}
	if runtime.GOOS == "windows" {
		names = []string{"intellij-server.exe", "intellij-server"}
	} else {
		names = []string{"intellij-server", "kotlin-lsp"}
	}
	for _, name := range names {
		p := filepath.Join(runtimeDir, "bin", name)
		if info, err := os.Stat(p); err == nil && !info.IsDir() {
			return p, nil
		}
	}
	// Some builds only ship a shell/batch launcher at the root.
	fallbacks := []string{
		filepath.Join(runtimeDir, "kotlin-lsp.sh"),
		filepath.Join(runtimeDir, "kotlin-lsp.cmd"),
	}
	for _, p := range fallbacks {
		if info, err := os.Stat(p); err == nil && !info.IsDir() {
			return p, nil
		}
	}
	return "", fmt.Errorf("Kotlin LSP launcher not found under %s/bin", runtimeDir)
}

// kotlinLSPJBRDir returns the bundled JetBrains Runtime directory, if present.
func kotlinLSPJBRDir(runtimeDir string) string {
	return filepath.Join(runtimeDir, "jbr")
}

// kotlinLSPJavaExecutable returns the bundled JBR's java executable, or "".
func kotlinLSPJavaExecutable(jbrDir string) string {
	name := "java"
	if runtime.GOOS == "windows" {
		name = "java.exe"
	}
	p := filepath.Join(jbrDir, "bin", name)
	if info, err := os.Stat(p); err == nil && !info.IsDir() {
		return p
	}
	return ""
}

// kotlinWorkspaceDir returns a stable per-project cache/index directory.
func kotlinWorkspaceDir(projectRoot string) (string, error) {
	cacheDir, err := os.UserCacheDir()
	if err != nil {
		return "", fmt.Errorf("resolve user cache directory: %w", err)
	}
	dir := filepath.Join(cacheDir, "MervCode", "kotlin-lsp-workspaces", projectHash(projectRoot))
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", fmt.Errorf("create Kotlin LSP workspace directory: %w", err)
	}
	return dir, nil
}

func kotlinLSAvailable() bool {
	if _, err := resolveKotlinLSRuntimeDir(); err != nil {
		return false
	}
	cfg := loadJVMConfig()
	if dir, err := resolveKotlinLSRuntimeDir(); err == nil {
		if kotlinLSPJavaExecutable(kotlinLSPJBRDir(dir)) != "" {
			return true
		}
	}
	// No bundled JBR: a system JDK is required.
	_, err := resolveJDK(cfg, nil)
	return err == nil
}

// kotlinLSEnv returns environment overrides for the Kotlin LSP and its helper
// tools (ktfmt/ktlint): bundled JBR first, configured/system JDK second.
func kotlinLSEnv(runtimeDir string) []string {
	jbr := kotlinLSPJBRDir(runtimeDir)
	if java := kotlinLSPJavaExecutable(jbr); java != "" {
		return []string{
			"JAVA_HOME=" + jbr,
			"PATH=" + filepath.Join(jbr, "bin") + string(os.PathListSeparator) + os.Getenv("PATH"),
		}
	}
	if jdk, err := resolveJDK(loadJVMConfig(), nil); err == nil {
		return []string{
			"JAVA_HOME=" + jdk.Home,
			"PATH=" + filepath.Join(jdk.Home, "bin") + string(os.PathListSeparator) + os.Getenv("PATH"),
		}
	}
	return nil
}

// ResolveKotlinLS builds the invocation for the Kotlin LSP against projectRoot.
func ResolveKotlinLS(_ context.Context, projectRoot string) (string, []string, []string, error) {
	runtimeDir, err := resolveKotlinLSRuntimeDir()
	if err != nil {
		return "", nil, nil, err
	}
	entrypoint, err := kotlinLSPEntrypoint(runtimeDir)
	if err != nil {
		return "", nil, nil, err
	}
	workspaceDir, err := kotlinWorkspaceDir(projectRoot)
	if err != nil {
		return "", nil, nil, err
	}

	args := []string{"--stdio", "--system-path", workspaceDir}

	// The .sh/.cmd wrappers need a shell; run them through it.
	if strings.HasSuffix(entrypoint, ".sh") {
		return "sh", append([]string{entrypoint}, args...), kotlinLSEnv(runtimeDir), nil
	}
	if strings.HasSuffix(entrypoint, ".cmd") {
		if runtime.GOOS != "windows" {
			return "", nil, nil, fmt.Errorf("cannot run Windows Kotlin LSP launcher on %s", runtime.GOOS)
		}
		return "cmd.exe", append([]string{"/c", entrypoint}, args...), kotlinLSEnv(runtimeDir), nil
	}
	return entrypoint, args, kotlinLSEnv(runtimeDir), nil
}

// kotlinLSPJavaHome returns the java executable used for Kotlin helper jars
// (ktfmt, ktlint), preferring the bundled JBR and otherwise using the same JDK
// resolver as the language server.
func kotlinLSPJavaHome() (string, error) {
	if dir, err := resolveKotlinLSRuntimeDir(); err == nil {
		if java := kotlinLSPJavaExecutable(kotlinLSPJBRDir(dir)); java != "" {
			return java, nil
		}
	}
	if jdk, err := resolveJDK(loadJVMConfig(), nil); err == nil {
		return jdk.JavaExe, nil
	}
	return "", fmt.Errorf("no Java runtime available for Kotlin tools; install a JDK 17+ or configure one in the Java & Kotlin panel")
}
