package main

import (
	"encoding/xml"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// ============================================================================
// Checkstyle - the Java style/code-quality linter, bundled under
// runtime/java/checkstyle as a single "-all" jar. Wired into the "java"
// entry in toolchain.go via LinterConfig.Resolve/Parse.
//
// Checkstyle has no stdin mode, so - like golangci-lint (see
// golangci-lint.go) - this always analyzes the file's last-saved contents
// on disk, not live unsaved edits. Unlike golangci-lint, it operates on a
// single file directly rather than needing whole-package/compiled
// context, so it's given filePath itself rather than a directory.
//
// The rules come from MervCode's own configuration (mervcodeCheckstyleConfig,
// written to the user cache dir and passed with -c), not from Google's
// google_checks.xml. Google's file is a *style* guide: Javadoc, indentation,
// whitespace, naming, line length. Run as a live linter it paints a brand new
// hello-world file yellow for reasons the author cannot act on, which is worse
// than no linter at all. google-java-format already owns the shape of the
// code, so this config keeps only the checks that find something actually
// wrong - an unused import, a missing break, an equals without hashCode.
// ============================================================================

// checkstyleConfig is the config checkstyle falls back to when the MervCode
// one cannot be written to disk: Google's bundled classpath resource.
const checkstyleConfig = "/google_checks.xml"

// mervcodeCheckstyleConfig is the XML MervCode lints Java with. Kept as a
// string constant so it is versioned with the code and can be asserted on in
// tests without a JVM.
const mervcodeCheckstyleConfig = `<?xml version="1.0"?>
<!DOCTYPE module PUBLIC
  "-//Checkstyle//DTD Checkstyle Configuration 1.3//EN"
  "https://checkstyle.org/dtds/configuration_1_3.dtd">
<!--
  MervCode's Java lint configuration.

  google-java-format owns the shape of the code, so this file only reports
  what is actually wrong. Style findings - Javadoc, indentation, whitespace,
  naming, line length - are deliberately absent: on their own they are yellow
  lines that do not tell you anything you can act on.
-->
<module name="Checker">
  <property name="charset" value="UTF-8" />
  <property name="severity" value="warning" />

  <module name="TreeWalker">
    <!-- An import nothing uses, or one a wildcard import already covers. -->
    <module name="UnusedImports" />
    <module name="RedundantImport" />

    <!-- Code that does not do what it looks like it does. -->
    <module name="EmptyStatement" />
    <module name="InnerAssignment" />
    <module name="StringLiteralEquality" />
    <module name="SimplifyBooleanExpression" />
    <module name="SimplifyBooleanReturn" />
    <module name="DefaultComesLast" />
    <module name="FallThrough" />
    <module name="MissingSwitchDefault" />

    <!-- Contracts a class breaks without noticing. -->
    <module name="EqualsHashCode" />
    <module name="CovariantEquals" />
    <module name="NoFinalizer" />
    <module name="EmptyCatchBlock">
      <property name="exceptionVariableName" value="expected|ignore" />
    </module>
  </module>
</module>
`

// checkstyleConfigFile writes mervcodeCheckstyleConfig to the user cache
// directory and returns its path. The file is rewritten when it is missing or
// its contents differ, so an upgraded MervCode picks up new rules without the
// user clearing a cache by hand.
func checkstyleConfigFile() (string, error) {
	cacheDir, err := os.UserCacheDir()
	if err != nil {
		return "", fmt.Errorf("resolve user cache directory: %w", err)
	}

	dir := filepath.Join(cacheDir, "MervCode", "checkstyle")
	path := filepath.Join(dir, "mervcode_checks.xml")

	if existing, err := os.ReadFile(path); err == nil && string(existing) == mervcodeCheckstyleConfig {
		return path, nil
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", fmt.Errorf("create checkstyle config directory: %w", err)
	}
	if err := os.WriteFile(path, []byte(mervcodeCheckstyleConfig), 0o644); err != nil {
		return "", fmt.Errorf("write checkstyle config: %w", err)
	}
	return path, nil
}

// resolveCheckstyleJar locates the bundled checkstyle "-all" jar under
// runtime/java/checkstyle.
func resolveCheckstyleJar() (string, error) {
	javaDir, err := resolveBundledRuntimeDir("java")
	if err != nil {
		return "", err
	}

	dir := filepath.Join(javaDir, "checkstyle")
	jar, err := findJarByPrefix(dir, "checkstyle-")
	if err != nil {
		return "", fmt.Errorf("locate bundled checkstyle jar: %w", err)
	}
	return jar, nil
}

// checkstyleAvailable is a cheap, network-free check for whether
// checkstyle can actually be launched right now: a JDK-capable java resolves
// through the JVM manager and the bundled jar is present. Never panics - any
// failure just makes it return false.
func checkstyleAvailable() bool {
	if _, err := resolveJavaRuntimeExecutable(); err != nil {
		return false
	}
	_, err := resolveCheckstyleJar()
	return err == nil
}

// ResolveCheckstyle builds the exact `java -jar ... -c ... -f xml <file>`
// invocation: -f xml gives a stable, machine-parseable result shape (see
// parseCheckstyleXML), and the file is passed by path since checkstyle has
// no stdin mode.
func ResolveCheckstyle(filePath string) (string, []string, error) {
	javaPath, err := resolveJavaRuntimeExecutable()
	if err != nil {
		return "", nil, fmt.Errorf("Java runtime not found. Checkstyle requires a JDK 17+ - install one and select it in the Java & Kotlin panel: %w", err)
	}

	jar, err := resolveCheckstyleJar()
	if err != nil {
		return "", nil, err
	}

	// MervCode's own rule set; Google's bundled config if it cannot be written.
	configPath, err := checkstyleConfigFile()
	if err != nil {
		configPath = checkstyleConfig
	}

	return javaPath, checkstyleArgs(jar, configPath, filePath), nil
}

// checkstyleArgs is the argument list ResolveCheckstyle builds, split out so
// tests can assert on it without a JVM on PATH.
func checkstyleArgs(jar, configPath, filePath string) []string {
	return []string{"-jar", jar, "-c", configPath, "-f", "xml", filePath}
}

type checkstyleXMLReport struct {
	XMLName xml.Name         `xml:"checkstyle"`
	Files   []checkstyleFile `xml:"file"`
}

type checkstyleFile struct {
	Name   string               `xml:"name,attr"`
	Errors []checkstyleXMLError `xml:"error"`
}

type checkstyleXMLError struct {
	Line     int    `xml:"line,attr"`
	Column   int    `xml:"column,attr"`
	Severity string `xml:"severity,attr"`
	Message  string `xml:"message,attr"`
	Source   string `xml:"source,attr"`
}

// parseCheckstyleXML parses `checkstyle -f xml`'s stdout into normalized
// LintDiagnostics, keeping only violations reported against filePath
// itself (checkstyle is only ever invoked against exactly one file - see
// ResolveCheckstyle - so this is mostly a defensive safety net rather
// than a real filter). Matched by base name for the same reason
// golangci-lint's parser is: checkstyle's own reported path can be
// absolute or relative depending on how it was invoked.
func parseCheckstyleXML(output []byte, filePath string) ([]LintDiagnostic, error) {
	var report checkstyleXMLReport
	if err := xml.Unmarshal(output, &report); err != nil {
		return nil, err
	}

	targetName := filepath.Base(filePath)
	var diagnostics []LintDiagnostic
	for _, file := range report.Files {
		if filepath.Base(file.Name) != targetName {
			continue
		}
		for _, e := range file.Errors {
			diagnostics = append(diagnostics, LintDiagnostic{
				Severity: normalizeCheckstyleSeverity(e.Severity),
				Message:  e.Message,
				RuleID:   simplifyCheckstyleSource(e.Source),
				Line:     e.Line,
				Column:   e.Column,
			})
		}
	}
	return diagnostics, nil
}

// normalizeCheckstyleSeverity maps checkstyle's own severity attribute
// ("error", "warning", "info", "ignore") to MervCode's normalized set.
// "ignore"-severity violations are never actually reported by checkstyle
// in the first place, so they're mapped defensively rather than expected.
func normalizeCheckstyleSeverity(severity string) string {
	switch severity {
	case "error":
		return "error"
	case "info", "ignore":
		return "info"
	default:
		return "warning"
	}
}

// simplifyCheckstyleSource trims a checkstyle check's fully-qualified
// class name (e.g. "com.puppycrawl.tools.checkstyle.checks.naming.
// MemberNameCheck") down to just the check name, which is what's actually
// meaningful to a MervCode user.
func simplifyCheckstyleSource(source string) string {
	if idx := strings.LastIndex(source, "."); idx >= 0 {
		return source[idx+1:]
	}
	return source
}
