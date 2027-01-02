package main

import (
	"reflect"
	"strconv"
	"testing"
)

// The Java profile has two distinct shapes:
//
//   - initialize:       initializationOptions = { settings: { java: {...} } }
//   - didChangeConfiguration / workspace/configuration: settings = { java: {...} }
//
// JDTLS reads params.settings as the Java settings map directly, so these must
// not be the same nesting level.

func TestJDTLSInitializationOptionsNestsJavaSettings(t *testing.T) {
	isolateJVMRuntime(t)
	root := t.TempDir()

	settings := jdtlsJavaSettings(root)
	if settings == nil {
		t.Fatal("jdtlsJavaSettings returned nil")
	}
	if _, ok := settings["import"].(map[string]any); !ok {
		t.Fatalf("java settings missing import map: %#v", settings)
	}
	if _, ok := settings["configuration"].(map[string]any); !ok {
		t.Fatalf("java settings missing configuration map: %#v", settings)
	}

	initOpts := jdtlsInitializationOptions(root)
	top, ok := initOpts["settings"].(map[string]any)
	if !ok {
		t.Fatalf("initializationOptions missing settings map: %#v", initOpts)
	}
	java, ok := top["java"].(map[string]any)
	if !ok {
		t.Fatalf("initializationOptions.settings missing java map: %#v", top)
	}
	if !reflect.DeepEqual(java, settings) {
		t.Fatalf("initializationOptions.settings.java != jdtlsJavaSettings")
	}
}

// A plain Java folder has no build file, so JDTLS would otherwise mark the
// file "Classpath is incomplete. Only syntax errors will be reported" - a
// yellow warning about the project model, not about the code. It is muted.
func TestJDTLSMutesTheIncompleteClasspathWarning(t *testing.T) {
	isolateJVMRuntime(t)

	settings := jdtlsJavaSettings(t.TempDir())
	errors, ok := settings["errors"].(map[string]any)
	if !ok {
		t.Fatalf("java settings missing errors map: %#v", settings)
	}
	classpath, ok := errors["incompleteClasspath"].(map[string]any)
	if !ok {
		t.Fatalf("errors missing incompleteClasspath: %#v", errors)
	}
	if got := classpath["severity"]; got != "ignore" {
		t.Fatalf("incompleteClasspath severity = %v, want ignore", got)
	}
}

func TestJDTLSJavaRuntimeMatchesProjectJDK(t *testing.T) {
	isolateJVMRuntime(t)
	root := t.TempDir()

	settings := jdtlsJavaSettings(root)
	configuration, ok := settings["configuration"].(map[string]any)
	if !ok {
		t.Fatalf("missing configuration map: %#v", settings)
	}
	runtimes, _ := configuration["runtimes"].([]map[string]any)

	jdk, err := resolveJDKForProject(root)
	if err != nil {
		if len(runtimes) != 0 {
			t.Fatalf("no project JDK but settings declare runtimes: %#v", runtimes)
		}
		t.Skipf("no JDK available: %v", err)
	}

	if len(runtimes) != 1 {
		t.Fatalf("expected exactly one runtime, got %#v", runtimes)
	}
	if got := runtimes[0]["path"]; got != jdk.Home {
		t.Fatalf("runtime path = %v, want resolved JDK home %q", got, jdk.Home)
	}
	if got := runtimes[0]["name"]; got != "JavaSE-"+strconv.Itoa(jdk.Major) {
		t.Fatalf("runtime name = %v, want JavaSE-%d", got, jdk.Major)
	}

	importSection, _ := settings["import"].(map[string]any)
	gradle, _ := importSection["gradle"].(map[string]any)
	gradleJava, _ := gradle["java"].(map[string]any)
	if got := gradleJava["home"]; got != jdk.Home {
		t.Fatalf("gradle java home = %v, want resolved JDK home %q", got, jdk.Home)
	}
}

func TestGetLanguageProfileSeparatesJavaSettings(t *testing.T) {
	isolateJVMRuntime(t)
	root := t.TempDir()

	profile, err := (&App{}).GetLanguageProfile("java", root)
	if err != nil {
		t.Fatal(err)
	}
	if profile.Settings == nil {
		t.Fatal("java profile did not expose a settings map")
	}
	if _, ok := profile.Settings["import"].(map[string]any); !ok {
		t.Fatalf("profile settings missing import map: %#v", profile.Settings)
	}

	top, ok := profile.InitializationOptions["settings"].(map[string]any)
	if !ok {
		t.Fatalf("profile initializationOptions missing settings map: %#v", profile.InitializationOptions)
	}
	java, ok := top["java"].(map[string]any)
	if !ok {
		t.Fatalf("profile initializationOptions.settings missing java map: %#v", top)
	}
	if !reflect.DeepEqual(java, profile.Settings) {
		t.Fatalf("profile initializationOptions.settings.java != profile.Settings")
	}
}
