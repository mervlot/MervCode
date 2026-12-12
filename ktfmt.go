package main

import (
	"fmt"
	"path/filepath"
)

// ktfmt is the Kotlin formatter, bundled under runtime/kotlin/ktfmt as a
// single "-with-dependencies" jar. It runs on the Kotlin LSP's bundled JBR
// when available, falling back to a discovered JDK.

func resolveKtfmtJar() (string, error) {
	kotlinDir, err := resolveBundledRuntimeDir("kotlin")
	if err != nil {
		return "", err
	}
	jar, err := findJarByPrefix(filepath.Join(kotlinDir, "ktfmt"), "ktfmt-")
	if err != nil {
		return "", fmt.Errorf("locate bundled ktfmt jar: %w", err)
	}
	return jar, nil
}

func ktfmtAvailable() bool {
	if _, err := resolveKtfmtJar(); err != nil {
		return false
	}
	_, err := kotlinLSPJavaHome()
	return err == nil
}

// ResolveKtfmt builds `java -jar ktfmt-*.jar --google-style -`: the trailing
// "-" reads Kotlin source from stdin and writes the formatted result to
// stdout, matching FormatterConfig's Stdin convention.
func ResolveKtfmt(_ string) (string, []string, error) {
	javaExe, err := kotlinLSPJavaHome()
	if err != nil {
		return "", nil, err
	}
	jar, err := resolveKtfmtJar()
	if err != nil {
		return "", nil, err
	}
	return javaExe, []string{"-jar", jar, "--google-style", "-"}, nil
}
