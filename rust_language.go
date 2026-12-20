package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"
	"regexp"
	"strings"
)

// ============================================================================
// Glue between the Rust environment model and the generic toolchain registry:
// rust-analyzer LSP resolution, rustfmt formatting, cargo clippy linting, and
// rust-analyzer initializationOptions.
// ============================================================================

func ResolveRustLSP(_ context.Context, projectRoot string) (string, []string, []string, error) {
	cfg := loadRustConfig()
	env := cachedRustEnvironment(cfg, projectRoot)
	if env.Selected == nil || !env.Selected.Functional {
		if env.Error != "" {
			return "", nil, nil, fmt.Errorf("Rust toolchain is not functional: %s", env.Error)
		}
		return "", nil, nil, fmt.Errorf("Rust toolchain is not functional. Install Rust with rustup from https://rustup.rs/")
	}
	analyzer := rustToolByID(env.Tools, rustToolAnalyzer)
	if analyzer == nil || !analyzer.Installed || !analyzer.Functional {
		detail := "rust-analyzer was not found"
		if analyzer != nil && analyzer.Error != "" {
			detail = analyzer.Error
		}
		return "", nil, nil, fmt.Errorf("rust-analyzer is not available: %s. Install it with `rustup component add rust-analyzer` using a functional rustup, or set its path in the Rust panel.", detail)
	}
	return analyzer.Path, nil, rustToolEnv(cfg, *env.Selected), nil
}

func rustAnalyzerAvailable() bool {
	env := cachedRustEnvironment(loadRustConfig(), "")
	if env.Selected == nil || !env.Selected.Functional {
		return false
	}
	analyzer := rustToolByID(env.Tools, rustToolAnalyzer)
	return analyzer != nil && analyzer.Functional
}

func rustFormatterAvailable() bool {
	env := cachedRustEnvironment(loadRustConfig(), "")
	if env.Selected == nil || !env.Selected.Functional {
		return false
	}
	formatter := rustToolByID(env.Tools, rustToolRustfmt)
	return formatter != nil && formatter.Functional
}

func rustFormatterEnv(filePath string) []string {
	cfg := loadRustConfig()
	env := cachedRustEnvironment(cfg, filepath.Dir(filePath))
	if env.Selected == nil {
		return nil
	}
	return rustToolEnv(cfg, *env.Selected)
}

func ResolveRustFormatter(filePath string) (string, []string, error) {
	env := cachedRustEnvironment(loadRustConfig(), filenameProjectRoot(filePath, "Cargo.toml"))
	if env.Selected == nil || !env.Selected.Functional {
		return "", nil, fmt.Errorf("Rust toolchain is not installed or not functional: %s", env.Error)
	}
	rustfmt := rustToolByID(env.Tools, rustToolRustfmt)
	if rustfmt == nil || !rustfmt.Functional {
		detail := "rustfmt was not found"
		if rustfmt != nil && rustfmt.Error != "" {
			detail = rustfmt.Error
		}
		return "", nil, fmt.Errorf("rustfmt is not available: %s. Install it with `rustup component add rustfmt`", detail)
	}
	edition := "2021"
	if manifest := findNearestMarker(filepath.Dir(filePath), []string{"Cargo.toml"}); manifest != "" {
		if parsed, err := readRustManifest(filepath.Join(manifest, "Cargo.toml")); err == nil && parsed.Edition != "" {
			edition = parsed.Edition
		}
	}
	return rustfmt.Path, []string{"--edition", edition, "--emit", "stdout"}, nil
}

func rustLinterAvailable() bool {
	env := cachedRustEnvironment(loadRustConfig(), "")
	if env.Selected == nil || !env.Selected.Functional {
		return false
	}
	clippy := rustToolByID(env.Tools, rustToolClippy)
	return clippy != nil && clippy.Functional
}

func rustLinterEnv(filePath string) []string {
	cfg := loadRustConfig()
	env := cachedRustEnvironment(cfg, filepath.Dir(filePath))
	if env.Selected == nil {
		return nil
	}
	return rustToolEnv(cfg, *env.Selected)
}

func ResolveRustLinter(filePath string) (string, []string, error) {
	cfg := loadRustConfig()
	env := cachedRustEnvironment(cfg, "")
	if env.Selected == nil || !env.Selected.Functional {
		return "", nil, fmt.Errorf("Rust toolchain is not installed or not functional: %s", env.Error)
	}
	clippy := rustToolByID(env.Tools, rustToolClippy)
	if clippy == nil || !clippy.Functional {
		detail := "clippy was not found"
		if clippy != nil && clippy.Error != "" {
			detail = clippy.Error
		}
		return "", nil, fmt.Errorf("clippy is not available: %s. Install it with `rustup component add clippy`", detail)
	}
	manifestDir := findNearestMarker(filepath.Dir(filePath), []string{"Cargo.toml"})
	if manifestDir == "" {
		return "", nil, fmt.Errorf("no Cargo.toml found for %s; cargo clippy requires a Cargo project", filePath)
	}
	args := []string{
		"clippy",
		"--manifest-path", filepath.Join(manifestDir, "Cargo.toml"),
		"--message-format=json",
		"--all-targets",
		"--color", "never",
	}
	args = appendRustCargoConfigArgs(args, cfg)
	return env.Selected.CargoPath, args, nil
}

func parseRustClippyOutput(output []byte, filePath string) ([]LintDiagnostic, error) {
	trimmed := bytes.TrimSpace(output)
	if len(trimmed) == 0 {
		return nil, nil
	}
	if bytes.Contains(trimmed, []byte(`"reason"`)) {
		return parseCargoClippyJSON(trimmed, filePath)
	}
	return parseCargoPrettyDiagnostics(string(trimmed), filenameProjectRoot(filePath, "Cargo.toml")), nil
}

type rustCargoMessage struct {
	Reason  string `json:"reason"`
	Message *struct {
		Level   string `json:"level"`
		Message string `json:"message"`
		Code    *struct {
			Code string `json:"code"`
		} `json:"code"`
		Spans []struct {
			FileName    string `json:"file_name"`
			LineStart   int    `json:"line_start"`
			ColumnStart int    `json:"column_start"`
			IsPrimary   bool   `json:"is_primary"`
		} `json:"spans"`
	} `json:"message"`
}

func rustDiagnosticSeverity(level string) string {
	switch strings.ToLower(strings.TrimSpace(level)) {
	case "error":
		return "error"
	case "warning":
		return "warning"
	default:
		return "info"
	}
}

func rustFileMatchesTarget(spanFile, target string) bool {
	if target == "" {
		return true
	}
	spanFile = strings.TrimSpace(spanFile)
	if spanFile == "" {
		return false
	}
	norm := func(p string) string {
		return filepath.ToSlash(filepath.Clean(p))
	}
	targetSlash := norm(target)
	spanSlash := norm(spanFile)
	if targetSlash == spanSlash || strings.EqualFold(targetSlash, spanSlash) {
		return true
	}
	if !filepath.IsAbs(spanFile) {
		if strings.HasSuffix(targetSlash, "/"+strings.TrimPrefix(spanSlash, "./")) {
			return true
		}
	}
	return false
}

// parseCargoClippyJSON parses `cargo clippy --message-format=json` output and
// retains diagnostics whose primary span belongs to target.
func parseCargoClippyJSON(output []byte, target string) ([]LintDiagnostic, error) {
	diagnostics := []LintDiagnostic{}
	seen := map[string]bool{}
	for lineNo, raw := range strings.Split(string(output), "\n") {
		line := strings.TrimSpace(raw)
		if line == "" {
			continue
		}
		if !strings.HasPrefix(line, "{") {
			// Cargo status lines are not JSON diagnostics; only ignore them if
			// they aren't malformed JSON.
			continue
		}
		var msg rustCargoMessage
		if err := json.Unmarshal([]byte(line), &msg); err != nil {
			return nil, fmt.Errorf("parse cargo JSON line %d: %w", lineNo+1, err)
		}
		if msg.Reason != "compiler-message" || msg.Message == nil {
			continue
		}
		spanFile := ""
		lineStart, columnStart := 0, 0
		foundSpan := false
		for _, span := range msg.Message.Spans {
			if !span.IsPrimary {
				continue
			}
			if rustFileMatchesTarget(span.FileName, target) {
				spanFile = span.FileName
				lineStart = span.LineStart
				columnStart = span.ColumnStart
				foundSpan = true
				break
			}
		}
		if !foundSpan {
			continue
		}
		ruleID := ""
		if msg.Message.Code != nil {
			ruleID = msg.Message.Code.Code
		}
		key := fmt.Sprintf("%s:%d:%d:%s:%s", spanFile, lineStart, columnStart, ruleID, msg.Message.Message)
		if seen[key] {
			continue
		}
		seen[key] = true
		diagnostics = append(diagnostics, LintDiagnostic{
			Severity: rustDiagnosticSeverity(msg.Message.Level),
			Message:  msg.Message.Message,
			RuleID:   ruleID,
			Line:     lineStart,
			Column:   columnStart,
		})
	}
	return diagnostics, nil
}

var (
	rustPrettyDiagnosticHeaderRe = regexp.MustCompile(`^(warning|error)(?:\[([^\]]+)\])?:\s*(.+)$`)
	rustPrettyDiagnosticSpanRe   = regexp.MustCompile(`^\s*-->\s+(.+):(\d+):(\d+)\s*$`)
)

// parseCargoPrettyDiagnostics parses Cargo/rustc human-readable diagnostics.
// Only diagnostics with a concrete file:line:column span are returned, so
// summary lines such as "error: could not compile `demo`" are excluded.
func parseCargoPrettyDiagnostics(output, root string) []LintDiagnostic {
	lines := strings.Split(output, "\n")
	diagnostics := []LintDiagnostic{}
	seen := map[string]bool{}
	for i := 0; i < len(lines); i++ {
		line := strings.TrimSpace(lines[i])
		m := rustPrettyDiagnosticHeaderRe.FindStringSubmatch(line)
		if m == nil {
			continue
		}
		var path string
		lineNo, col := 0, 0
		for j := i + 1; j < len(lines) && j <= i+5; j++ {
			next := strings.TrimSpace(lines[j])
			if next == "" {
				continue
			}
			span := rustPrettyDiagnosticSpanRe.FindStringSubmatch(next)
			if span != nil {
				path = strings.TrimSpace(span[1])
				lineNo = atoiDefault(span[2])
				col = atoiDefault(span[3])
				break
			}
			if rustPrettyDiagnosticHeaderRe.MatchString(next) {
				break
			}
		}
		if path == "" || lineNo <= 0 {
			continue
		}
		if !filepath.IsAbs(path) && root != "" {
			path = filepath.Join(root, path)
		}
		message := strings.TrimSpace(m[3])
		ruleID := strings.TrimSpace(m[2])
		key := fmt.Sprintf("%s:%d:%d:%s:%s", path, lineNo, col, ruleID, message)
		if seen[key] {
			continue
		}
		seen[key] = true
		severity := "error"
		if m[1] == "warning" {
			severity = "warning"
		}
		diagnostics = append(diagnostics, LintDiagnostic{
			Severity: severity,
			Message:  message,
			RuleID:   ruleID,
			Line:     lineNo,
			Column:   col,
		})
	}
	return diagnostics
}

// rustInitializationOptions builds rust-analyzer initializationOptions using
// the documented setting names (without the `rust-analyzer.` prefix).
func rustInitializationOptions(cfg RustConfig) map[string]any {
	cfg = normalizeRustConfig(cfg)
	extraEnv := map[string]any{}
	if cfg.Offline {
		extraEnv["CARGO_NET_OFFLINE"] = "true"
	}
	if cfg.Toolchain != "" {
		extraEnv["RUSTUP_TOOLCHAIN"] = cfg.Toolchain
	}
	cargo := map[string]any{}
	if cfg.Target != "" {
		cargo["target"] = cfg.Target
	}
	if cfg.AllFeatures {
		cargo["features"] = "all"
	} else if len(cfg.Features) > 0 {
		cargo["features"] = rustSortedFeatures(cfg.Features)
	}
	if len(extraEnv) > 0 {
		cargo["extraEnv"] = extraEnv
	}
	extraArgs := []string{}
	if cfg.Offline {
		extraArgs = append(extraArgs, "--offline")
	}
	if cfg.Locked {
		extraArgs = append(extraArgs, "--locked")
	}
	if len(extraArgs) > 0 {
		cargo["extraArgs"] = extraArgs
	}
	checkCommand := "check"
	env := cachedRustEnvironment(cfg, "")
	if clippy := rustToolByID(env.Tools, rustToolClippy); clippy != nil && clippy.Functional {
		checkCommand = "clippy"
	}
	return map[string]any{
		"checkOnSave": true,
		"check": map[string]any{
			"command": checkCommand,
		},
		"cargo": cargo,
	}
}

// filenameProjectRoot returns the nearest directory containing marker above a
// file, falling back to the file's own directory.
func filenameProjectRoot(filePath, marker string) string {
	if root := findNearestMarker(filepath.Dir(filePath), []string{marker}); root != "" {
		return root
	}
	return filepath.Dir(filePath)
}
