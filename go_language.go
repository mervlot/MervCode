package main

import (
	"bytes"
	"context"
	"fmt"
	"path/filepath"
	"regexp"
	"strings"
)

// ============================================================================
// Glue between the Go environment model and the generic toolchain registry:
// LSP resolution (gopls), formatter selection (gofmt/goimports), linter
// selection (golangci-lint/staticcheck), and the status object shown by the
// generic missing-tool prompt.
// ============================================================================

func ResolveGoLSP(_ context.Context, _ string) (string, []string, []string, error) {
	cfg := loadGoConfig()
	install, err := selectedGoInstallation()
	if err != nil {
		return "", nil, nil, err
	}
	gopls := resolveGoToolPath(cfg, *install, goToolGopls)
	if gopls == "" {
		return "", nil, nil, fmt.Errorf("gopls is not installed for Go %s. Install it from the Go panel, which selects a release compatible with that toolchain", install.Version)
	}
	env := goToolEnv(*install)
	return gopls, nil, env, nil
}

func goGoplsAvailable() bool {
	cfg := loadGoConfig()
	install, err := selectedGoInstallation()
	if err != nil {
		return false
	}
	return resolveGoToolPath(cfg, *install, goToolGopls) != ""
}

func ResolveGoFormatter(_ string) (string, []string, error) {
	cfg := loadGoConfig()
	install, err := selectedGoInstallation()
	if err != nil {
		return "", nil, err
	}
	name := goToolGofmt
	if cfg.Formatter == "goimports" {
		if path := resolveGoToolPath(cfg, *install, goToolGoimports); path != "" {
			return path, nil, nil
		}
		// Fall back to gofmt rather than failing formatting entirely when the
		// optional goimports tool is absent.
	}
	path := resolveGoToolPath(cfg, *install, name)
	if path == "" {
		return "", nil, fmt.Errorf("gofmt was not found in Go %s; the installation is incomplete", install.Version)
	}
	return path, nil, nil
}

func goFormatterAvailable() bool {
	cfg := loadGoConfig()
	install, err := selectedGoInstallation()
	if err != nil {
		return false
	}
	return resolveGoToolPath(cfg, *install, goToolGofmt) != ""
}

func goLinterSelected() (tool string, path string) {
	cfg := loadGoConfig()
	install, err := selectedGoInstallation()
	if err != nil || cfg.Linter == "none" {
		return "", ""
	}
	if cfg.Linter == "staticcheck" {
		return goToolStaticcheck, resolveGoToolPath(cfg, *install, goToolStaticcheck)
	}
	if p := resolveGoToolPath(cfg, *install, goToolGolangciLint); p != "" {
		return goToolGolangciLint, p
	}
	if p := resolveGoToolPath(cfg, *install, goToolStaticcheck); p != "" {
		return goToolStaticcheck, p
	}
	return "", ""
}

func goLinterAvailable() bool {
	_, path := goLinterSelected()
	return path != ""
}

func ResolveGoLinter(filePath string) (string, []string, error) {
	tool, path := goLinterSelected()
	if path == "" {
		return "", nil, fmt.Errorf("no optional Go linter is installed (golangci-lint or staticcheck)")
	}
	switch tool {
	case goToolStaticcheck:
		// staticcheck operates on packages, not stdin/file arguments. The
		// toolchain runner sets the working directory to the file's folder.
		return path, []string{"-f", "text", "."}, nil
	default:
		return path, golangciLintArgs(filePath), nil
	}
}

func parseGoLintOutput(output []byte, filePath string) ([]LintDiagnostic, error) {
	trimmed := bytes.TrimSpace(output)
	if len(trimmed) == 0 {
		return nil, nil
	}
	if trimmed[0] == '{' {
		return parseGolangciLintJSON(trimmed, filePath)
	}
	return parseStaticcheckText(trimmed, filePath)
}

var staticcheckLineRe = regexp.MustCompile(`^(.+?):(\d+):(\d+):\s+(.+?)(?:\s+\(([^)]+)\))?$`)

func parseStaticcheckText(output []byte, filePath string) ([]LintDiagnostic, error) {
	target := filepath.Base(filePath)
	var diagnostics []LintDiagnostic
	for _, raw := range strings.Split(string(output), "\n") {
		line := strings.TrimSpace(raw)
		if line == "" {
			continue
		}
		m := staticcheckLineRe.FindStringSubmatch(line)
		if m == nil {
			continue
		}
		if filepath.Base(m[1]) != target {
			continue
		}
		diagnostics = append(diagnostics, LintDiagnostic{
			Severity: "warning",
			Message:  strings.TrimSpace(m[4]),
			RuleID:   strings.TrimSpace(m[5]),
			Line:     atoiDefault(m[2]),
			Column:   atoiDefault(m[3]),
		})
	}
	return diagnostics, nil
}

// goCheckStatus adapts the Go environment to the generic ToolStatus contract.
// A missing optional linter never makes ToolsInstalled false.
func goCheckStatus() (*ToolStatus, error) {
	cfg := loadGoConfig()
	env := cachedGoEnvironment(cfg, "")
	status := &ToolStatus{MissingTools: []string{}, OptionalMissingTools: []string{}, LanguageBinary: "go"}
	if env.Selected == nil {
		status.LanguageInstalled = false
		status.InstallCommand = "https://go.dev/dl/"
		status.InstallHint = "No functional Go installation was found. Install Go from https://go.dev/dl/ or use the Go panel to install a MervCode-managed version."
		status.RuntimeVersion = ""
		return status, nil
	}
	status.LanguageInstalled = true
	status.RuntimePath = env.Selected.Path
	status.RuntimeVersion = env.Selected.Version

	for _, tool := range env.Tools {
		if tool.Installed && tool.Functional {
			continue
		}
		if tool.Required {
			status.MissingTools = append(status.MissingTools, tool.ID)
		} else if tool.Installable {
			status.OptionalMissingTools = append(status.OptionalMissingTools, tool.ID)
		}
	}
	status.ToolsInstalled = len(status.MissingTools) == 0
	if len(status.MissingTools) > 0 {
		status.AutoInstallable = true
		for _, tool := range env.Tools {
			if tool.Installed && tool.Functional {
				continue
			}
			if tool.Required && !tool.Installable {
				status.AutoInstallable = false
				break
			}
		}
		if status.AutoInstallable {
			status.InstallHint = "MervCode can install the missing Go tools with the selected Go toolchain."
		} else {
			status.InstallHint = "One or more required Go tools cannot be installed automatically. Open the Go panel for diagnostics and manual guidance."
		}
	}
	return status, nil
}

func installGoMissingTool(a *App, tool string) error {
	if a == nil {
		return fmt.Errorf("Go tool installation requires an application context")
	}
	_, err := a.GoInstallTool(tool)
	return err
}

// goEnvForSelected is a small helper shared by the DAP/debug integration.
func goEnvForSelected() (GoInstallation, []string, error) {
	install, err := selectedGoInstallation()
	if err != nil {
		return GoInstallation{}, nil, err
	}
	return *install, goToolEnv(*install), nil
}
