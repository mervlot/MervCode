package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
)

// ktlint is the Kotlin linter, bundled under runtime/kotlin/ktlint as the
// plain executable jar. ktfmt remains MervCode's designated Kotlin formatter;
// ktlint is used for diagnostics only.

func resolveKtlintJar() (string, error) {
	kotlinDir, err := resolveBundledRuntimeDir("kotlin")
	if err != nil {
		return "", err
	}
	jar := filepath.Join(kotlinDir, "ktlint", "ktlint")
	if info, err := os.Stat(jar); err != nil || info.IsDir() {
		return "", fmt.Errorf("bundled ktlint jar not found at %s", jar)
	}
	return jar, nil
}

func ktlintAvailable() bool {
	if _, err := resolveKtlintJar(); err != nil {
		return false
	}
	_, err := kotlinLSPJavaHome()
	return err == nil
}

// ResolveKtlint builds `java -jar ktlint --stdin --reporter=json`.
func ResolveKtlint(_ string) (string, []string, error) {
	javaExe, err := kotlinLSPJavaHome()
	if err != nil {
		return "", nil, err
	}
	jar, err := resolveKtlintJar()
	if err != nil {
		return "", nil, err
	}
	return javaExe, []string{"-jar", jar, "--stdin", "--reporter=json"}, nil
}

type ktlintFileResult struct {
	File   string        `json:"file"`
	Errors []ktlintError `json:"errors"`
}

type ktlintError struct {
	Line    int    `json:"line"`
	Column  int    `json:"column"`
	Message string `json:"message"`
	Rule    string `json:"rule"`
}

// parseKtlintJSON parses `ktlint --reporter=json` output. ktlint has
// historically printed warnings before the JSON array, so the array start is
// located explicitly.
func parseKtlintJSON(output []byte, _ string) ([]LintDiagnostic, error) {
	start := bytes.IndexByte(output, '[')
	if start < 0 {
		return nil, fmt.Errorf("no JSON array found in ktlint output")
	}
	output = output[start:]

	var results []ktlintFileResult
	if err := json.Unmarshal(output, &results); err != nil {
		return nil, err
	}

	var diagnostics []LintDiagnostic
	for _, result := range results {
		for _, e := range result.Errors {
			diagnostics = append(diagnostics, LintDiagnostic{
				Severity: "warning",
				Message:  e.Message,
				RuleID:   e.Rule,
				Line:     e.Line,
				Column:   e.Column,
			})
		}
	}
	return diagnostics, nil
}
