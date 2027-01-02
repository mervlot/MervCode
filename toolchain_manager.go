package main

import (
	"context"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"

	wailsRuntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

// findToolBinary resolves name to an executable path. It checks PATH
// first (exec.LookPath), then falls back to common Go tool install
// locations: $GOBIN, $GOPATH/bin, and ~/go/bin. GUI-launched apps
// (especially on Windows/macOS when double-clicked rather than started
// from a terminal) often inherit a shorter PATH than a shell session
// would, so tools installed via `go install ...` — which land in one of
// these directories — can appear "missing" even though they work fine
// from a terminal.
func findToolBinary(name string) (string, error) {
	// Accept an explicit path directly.
	if filepath.IsAbs(name) || strings.ContainsAny(name, `/\`) {
		if info, err := os.Stat(name); err == nil && !info.IsDir() {
			return filepath.Clean(name), nil
		}
	}

	// System PATH.
	if p, err := exec.LookPath(name); err == nil {
		return p, nil
	}

	exeName := name
	if runtime.GOOS == "windows" &&
		filepath.Ext(exeName) == "" {
		exeName += ".exe"
	}

	var candidates []string

	// Common Go installation locations.
	if gobin := os.Getenv("GOBIN"); gobin != "" {
		candidates = append(candidates, filepath.Join(gobin, exeName))
	}

	if gopath := os.Getenv("GOPATH"); gopath != "" {
		candidates = append(candidates, filepath.Join(gopath, "bin", exeName))
	}

	if home, err := os.UserHomeDir(); err == nil {
		candidates = append(candidates, filepath.Join(home, "go", "bin", exeName))
	}

	// Bundled MervCode runtimes. Uses the language-specific resolvers
	// (rather than resolveBundledRuntimeDir directly) so this automatically
	// stays in sync with where each distribution actually lives nested
	// under runtime/java and runtime/kotlin (jdtls/ and kotlin-lsp/
	// respectively - see jdtls.go/kotlin.go).
	// for _, resolve := range []func() (string, error){resolveJDTLSRuntimeDir, resolveKotlinRuntimeDir} {
	// 	runtimeDir, err := resolve()
	// 	if err != nil {
	// 		continue
	// 	}

	// 	candidates = append(candidates,
	// 		filepath.Join(runtimeDir, "bin", exeName),
	// 		filepath.Join(runtimeDir, exeName),
	// 	)
	// }

	for _, candidate := range candidates {
		candidate = filepath.Clean(candidate)

		if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
			return candidate, nil
		}
	}

	return "", fmt.Errorf(
		"%q not found in PATH, bundled runtimes, or common Go bin directories",
		name,
	)
}

type ToolStatus struct {
	LanguageInstalled    bool     `json:"languageInstalled"`
	ToolsInstalled       bool     `json:"toolsInstalled"`
	MissingTools         []string `json:"missingTools"`
	OptionalMissingTools []string `json:"optionalMissingTools,omitempty"`
	LanguageBinary       string   `json:"languageBinary"`
	InstallCommand       string   `json:"installCommand,omitempty"`
	InstallHint          string   `json:"installHint,omitempty"`
	RuntimePath          string   `json:"runtimePath,omitempty"`
	RuntimeVersion       string   `json:"runtimeVersion,omitempty"`
	// AutoInstallable reports whether every missing required tool has a
	// viable automatic installer on this machine. Prompts must not promise
	// automatic installation when this is false.
	AutoInstallable bool `json:"autoInstallable"`
}

func (a *App) CheckLanguageTools(lang string) (*ToolStatus, error) {
	toolchainLang := canonicalToolchainLang(lang)
	log.Printf("[backend] CheckLanguageTools(lang=%q toolchain=%q)", lang, toolchainLang)
	tc := GetToolchain(lang)
	if tc == nil {
		log.Printf("[backend] CheckLanguageTools(%q toolchain=%q) failed: no toolchain configured", lang, toolchainLang)
		return nil, fmt.Errorf("no toolchain configured for %s", lang)
	}

	// Go has a first-class environment model (selected install, managed tools,
	// optional linters). Use it so missing optional tools don't block editing.
	if toolchainLang == "go" {
		status, err := goCheckStatus()
		if err == nil {
			log.Printf("[backend] CheckLanguageTools(%q toolchain=%q) -> runtimeInstalled=%t toolsInstalled=%t missing=%v optionalMissing=%v", lang, toolchainLang, status.LanguageInstalled, status.ToolsInstalled, status.MissingTools, status.OptionalMissingTools)
		}
		return status, err
	}

	if toolchainLang == "cpp" {
		status := cppCheckStatus()
		log.Printf("[backend] CheckLanguageTools(%q toolchain=%q) -> runtimeInstalled=%t toolsInstalled=%t missing=%v optionalMissing=%v", lang, toolchainLang, status.LanguageInstalled, status.ToolsInstalled, status.MissingTools, status.OptionalMissingTools)
		return status, nil
	}

	if toolchainLang == "rust" {
		status, err := rustCheckStatus()
		if err == nil {
			log.Printf("[backend] CheckLanguageTools(%q toolchain=%q) -> runtimeInstalled=%t toolsInstalled=%t missing=%v optionalMissing=%v", lang, toolchainLang, status.LanguageInstalled, status.ToolsInstalled, status.MissingTools, status.OptionalMissingTools)
		}
		return status, err
	}

	status := &ToolStatus{
		MissingTools: []string{},
	}

	// Check language runtime.
	if toolchainLang == "java" {
		// Java tooling resolves its JDK through the JVM manager (configured
		// path, JAVA_HOME, PATH, then discovered JDKs). A bare `java` lookup
		// misses JDKs that are installed but not on PATH.
		status.LanguageBinary = "java"
		jdk, err := resolveJDK(loadJVMConfig(), nil)
		if err != nil {
			status.LanguageInstalled = false
			status.InstallCommand = tc.RuntimeInstallURL
			status.InstallHint = javaRuntimeHint(tc)
			log.Printf("[backend] CheckLanguageTools(%q toolchain=%q) -> java runtime missing: %v", lang, toolchainLang, err)
			return status, nil
		}
		status.LanguageInstalled = true
		status.RuntimePath = jdk.JavaExe
		status.RuntimeVersion = jdk.Version
	} else if tc.RuntimeBinary != "" {
		status.LanguageBinary = tc.RuntimeBinary
		// Kotlin: the "runtime" is the bundled intellij-server (not on PATH) and
		// the compiler (kotlinc) is independent. Treat Kotlin as installed when the
		// language server is available OR a Kotlin compiler is present.
		if toolchainLang == "kotlin" {
			installed, path, version := detectKotlinCompiler()
			if installed {
				status.LanguageInstalled = true
				status.RuntimePath = path
				status.RuntimeVersion = version
			} else if kotlinLSAvailable() {
				// LSP is present but compiler is missing; keep language usable for
				// editor features and report compiler as missing.
				status.LanguageInstalled = true
			} else {
				status.LanguageInstalled = false
				status.InstallCommand = "https://kotlinlang.org/docs/command-line.html"
				status.InstallHint = "Kotlin compiler (kotlinc) was not found and the bundled Kotlin LSP is unavailable. Install Kotlin from https://kotlinlang.org/docs/command-line.html, or configure the Kotlin LSP directory in the Java & Kotlin panel."
				log.Printf("[backend] CheckLanguageTools(%q toolchain=%q) -> kotlin runtime/compiler missing", lang, toolchainLang)
				return status, nil
			}
		} else if resolved, err := findToolBinary(tc.RuntimeBinary); err != nil {
			status.LanguageInstalled = false
			status.InstallCommand = installCommandFor(tc.RuntimeBinary)
			if status.InstallCommand == "" {
				status.InstallCommand = tc.RuntimeInstallURL
			}
			if hint := tc.ManualInstallHints[tc.RuntimeBinary]; hint != "" {
				status.InstallHint = hint
			}
			log.Printf("[backend] CheckLanguageTools(%q toolchain=%q) -> runtime missing: %s", lang, toolchainLang, tc.RuntimeBinary)
			return status, nil
		} else {
			status.LanguageInstalled = true
			status.RuntimePath = resolved
		}
	} else {
		status.LanguageInstalled = true
	}

	// Check LSP tool. Java gets a reason instead of the bare command name:
	// "java" as a missing tool reads as "Java is not installed", which is
	// wrong when a JDK is present and simply too old for the server.
	if tc.LSP != nil && !lspToolAvailable(tc.LSP) {
		name, hint := tc.LSP.Command, ""
		if toolchainLang == "java" {
			name, hint = jdtlsMissingTool()
		}
		status.MissingTools = append(status.MissingTools, name)
		if hint != "" {
			status.InstallHint = hint
		}
	}

	// Check formatter tool
	if tc.Formatter != nil && !formatterToolAvailable(tc.Formatter) {
		status.MissingTools = append(status.MissingTools, tc.Formatter.Command)
	}

	// Check linter tool
	if tc.Linter != nil && !linterToolAvailable(tc.Linter) {
		// Linters are optional for editing; report but don't block.
		if toolchainLang == "go" {
			status.OptionalMissingTools = append(status.OptionalMissingTools, tc.Linter.Command)
		} else {
			status.MissingTools = append(status.MissingTools, tc.Linter.Command)
		}
	}

	if len(status.MissingTools) == 0 {
		status.ToolsInstalled = true
	} else {
		status.AutoInstallable = true
		for _, tool := range status.MissingTools {
			if !toolHasViableInstaller(tc, tool) {
				status.AutoInstallable = false
				break
			}
		}
		if status.AutoInstallable {
			if status.InstallHint == "" {
				status.InstallHint = fmt.Sprintf("MervCode can install the missing %s tools automatically using the detected toolchain.", tc.Name)
			}
		} else {
			var hints []string
			for _, tool := range status.MissingTools {
				if hint := tc.ManualInstallHints[tool]; hint != "" {
					hints = append(hints, hint)
				}
			}
			if len(hints) > 0 {
				status.InstallHint = strings.Join(hints, "\n")
			} else if status.InstallHint == "" {
				status.InstallHint = "Automatic installation is not available for the missing tools on this machine. Install them manually, then reopen the file."
			}
		}
	}

	log.Printf("[backend] CheckLanguageTools(%q toolchain=%q) -> runtimeInstalled=%t toolsInstalled=%t missing=%v autoInstallable=%t", lang, toolchainLang, status.LanguageInstalled, status.ToolsInstalled, status.MissingTools, status.AutoInstallable)
	return status, nil
}

// jdtlsMissingTool explains why JDTLS cannot run, in the words the toolchain
// prompt shows. Saying "java" is missing when a JDK is installed - just too old
// for the server - is what sends someone off to install something they already
// have.
func jdtlsMissingTool() (string, string) {
	runtimeDir := resolveJDTLSRuntimeDirOrEmpty()
	if runtimeDir == "" {
		return "JDTLS (bundled runtime)", "The bundled JDTLS runtime is missing. Restore runtime/java/jdtls or reinstall MervCode's runtime bundle."
	}
	if _, err := resolveJDTLSRunJDK(runtimeDir); err != nil {
		return fmt.Sprintf("JDTLS (needs JDK %d+)", jdtlsRequiredJava(runtimeDir)), err.Error()
	}
	return "JDTLS", "The bundled JDTLS launcher or configuration is incomplete. Reinstall MervCode's runtime bundle."
}

func javaRuntimeHint(tc *LanguageToolchain) string {
	if tc != nil {
		if hint := tc.ManualInstallHints["java"]; hint != "" {
			return hint
		}
	}
	return "Install a JDK 17+ from https://adoptium.net/, then select it in the Java & Kotlin panel."
}

// toolHasViableInstaller reports whether at least one configured installer for
// tool can actually be launched on this machine right now.
func toolHasViableInstaller(tc *LanguageToolchain, tool string) bool {
	for _, installer := range tc.ToolInstallers[tool] {
		if _, err := findToolBinary(installer.Binary); err == nil {
			return true
		}
	}
	return false
}

func (a *App) InstallTools(lang string) error {
	toolchainLang := canonicalToolchainLang(lang)
	log.Printf("[backend] InstallTools(lang=%q toolchain=%q)", lang, toolchainLang)
	tc := GetToolchain(lang)
	if tc == nil {
		log.Printf("[backend] InstallTools(%q toolchain=%q) failed: no toolchain configured", lang, toolchainLang)
		return fmt.Errorf("no toolchain configured for %s", lang)
	}

	// Go: install missing required tools using the selected Go toolchain.
	if toolchainLang == "go" {
		status, err := goCheckStatus()
		if err != nil {
			return err
		}
		if !status.LanguageInstalled {
			return fmt.Errorf("Go is not installed. Install Go from https://go.dev/dl/ or use the Go panel")
		}
		var failures []string
		for _, tool := range status.MissingTools {
			wailsRuntime.EventsEmit(a.ctx, "toolchain:installProgress", map[string]any{
				"tool":    tool,
				"status":  "installing",
				"message": fmt.Sprintf("Installing %s...", tool),
			})
			if err := installGoMissingTool(a, tool); err != nil {
				wailsRuntime.EventsEmit(a.ctx, "toolchain:installProgress", map[string]any{
					"tool":    tool,
					"status":  "error",
					"message": err.Error(),
				})
				failures = append(failures, err.Error())
				continue
			}
			wailsRuntime.EventsEmit(a.ctx, "toolchain:installProgress", map[string]any{
				"tool":    tool,
				"status":  "success",
				"message": fmt.Sprintf("%s installed successfully", tool),
			})
		}
		if len(failures) > 0 {
			return fmt.Errorf("%s", strings.Join(failures, "\n"))
		}
		return nil
	}

	if toolchainLang == "cpp" {
		return a.installCppTools()
	}

	if toolchainLang == "rust" {
		return a.installRustTools()
	}

	// Check language runtime first
	if tc.RuntimeBinary != "" {
		if toolchainLang == "java" {
			if _, err := resolveJDK(loadJVMConfig(), nil); err != nil {
				return fmt.Errorf("Java runtime not installed. Install a JDK 17+ from %s or choose one in the Java & Kotlin panel: %w", tc.RuntimeInstallURL, err)
			}
		} else if toolchainLang == "kotlin" {
			// Kotlin compiler/LSP have independent detection; don't block on the
			// placeholder runtime binary name.
			if !kotlinLSAvailable() {
				installed, _, _ := detectKotlinCompiler()
				if !installed {
					return fmt.Errorf("Kotlin is not installed. Install kotlinc from https://kotlinlang.org/docs/command-line.html or configure the Kotlin LSP directory in the Java & Kotlin panel")
				}
			}
		} else if _, err := findToolBinary(tc.RuntimeBinary); err != nil {
			return fmt.Errorf("%s runtime not installed. Please install %s from %s",
				tc.Name, tc.RuntimeBinary, tc.RuntimeInstallURL)
		}
	}

	var failures []string
	for _, tool := range missingTools(tc) {
		wailsRuntime.EventsEmit(a.ctx, "toolchain:installProgress", map[string]any{
			"tool":    tool,
			"status":  "installing",
			"message": fmt.Sprintf("Installing %s...", tool),
		})

		if err := installTool(tc, tool); err != nil {
			wailsRuntime.EventsEmit(a.ctx, "toolchain:installProgress", map[string]any{
				"tool":    tool,
				"status":  "error",
				"message": err.Error(),
			})
			failures = append(failures, err.Error())
			continue
		}

		wailsRuntime.EventsEmit(a.ctx, "toolchain:installProgress", map[string]any{
			"tool":    tool,
			"status":  "success",
			"message": fmt.Sprintf("%s installed successfully", tool),
		})
	}

	if len(failures) > 0 {
		return fmt.Errorf("%s", strings.Join(failures, "\n"))
	}
	return nil
}

// installTool runs the first candidate installer for tool whose own binary
// (go, npm, brew, scoop, ...) is actually resolvable on this machine, using
// the same PATH-tolerant findToolBinary lookup used for LSP/formatter
// discovery - a GUI-launched MervCode often inherits a shorter PATH than a
// terminal session, which would otherwise make an installed package manager
// look "missing" even when it works fine from a shell.
//
// If no candidate's binary is found (or the tool has no candidates at all),
// this returns a clear, actionable error instead of guessing at a shell
// command - previously InstallTools executed human-readable instruction
// strings like "Homebrew: brew install X | Scoop: ... | Manual: ..."
// directly as commands, which could never succeed.
func installTool(tc *LanguageToolchain, tool string) error {
	candidates := tc.ToolInstallers[tool]
	if len(candidates) == 0 {
		if hint, ok := tc.ManualInstallHints[tool]; ok {
			return fmt.Errorf("%s has no automatic installer available. %s", tool, hint)
		}
		return fmt.Errorf("no installation method configured for %s", tool)
	}

	var lastErr error
	for _, installer := range candidates {
		resolvedBinary, err := findToolBinary(installer.Binary)
		if err != nil {
			lastErr = fmt.Errorf("%s not found", installer.Binary)
			continue
		}

		cmd := exec.CommandContext(context.Background(), resolvedBinary, installer.Args...)
		output, err := cmd.CombinedOutput()
		if err != nil {
			return fmt.Errorf("install %s via %s: %w\n%s", tool, installer.Binary, err, string(output))
		}
		return nil
	}

	if hint, ok := tc.ManualInstallHints[tool]; ok {
		return fmt.Errorf("could not install %s automatically (%v). %s", tool, lastErr, hint)
	}
	return fmt.Errorf("could not install %s automatically: %v", tool, lastErr)
}

func missingTools(tc *LanguageToolchain) []string {
	var missing []string
	if tc.LSP != nil && !lspToolAvailable(tc.LSP) {
		missing = append(missing, tc.LSP.Command)
	}
	if tc.Formatter != nil && !formatterToolAvailable(tc.Formatter) {
		missing = append(missing, tc.Formatter.Command)
	}
	if tc.Linter != nil && !linterToolAvailable(tc.Linter) {
		missing = append(missing, tc.Linter.Command)
	}
	return missing
}

// formatterToolAvailable mirrors lspToolAvailable for formatters whose
// "is it installed" check needs to be more involved than a plain PATH
// lookup (e.g. a bundled jar plus a bundled JBR to run it with).
func formatterToolAvailable(formatter *FormatterConfig) bool {
	if formatter.IsAvailable != nil {
		return formatter.IsAvailable()
	}
	_, err := findToolBinary(formatter.Command)
	return err == nil
}

// linterToolAvailable mirrors lspToolAvailable for linters whose "is it
// installed" check needs to be more involved than a plain PATH lookup.
func linterToolAvailable(linter *LinterConfig) bool {
	if linter.IsAvailable != nil {
		return linter.IsAvailable()
	}
	_, err := findToolBinary(linter.Command)
	return err == nil
}

// lspToolAvailable checks whether an LSP server can actually be launched:
// its own IsAvailable check when one is provided (needed for servers like
// the bundled JDTLS/Kotlin LSP, whose Command is just a placeholder, not
// a real PATH binary), otherwise the plain PATH/GOPATH lookup.
func lspToolAvailable(lsp *LSPConfig) bool {
	if lsp.IsAvailable != nil {
		return lsp.IsAvailable()
	}
	_, err := findToolBinary(lsp.Command)
	return err == nil
}

func installCommandFor(binary string) string {
	switch binary {
	case "go":
		switch runtime.GOOS {
		case "windows":
			return "winget install GoLang.Go"
		case "darwin":
			return "brew install go"
		case "linux":
			return "sudo apt install golang-go"
		}
	case "node":
		switch runtime.GOOS {
		case "windows":
			return "winget install OpenJS.NodeJS.LTS"
		case "darwin":
			return "brew install node"
		case "linux":
			return "sudo apt install nodejs npm"
		}
	}
	return ""
}
