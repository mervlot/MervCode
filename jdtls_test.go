package main

import (
	"archive/zip"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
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

// JDTLS dies during OSGi resolution when the JDK that launches it is older
// than what the bundled plugins declare - "Application
// org.eclipse.jdt.ls.core.id1 could not be found in the registry" (exit 13).
// The requirement is read from the manifests, not guessed.
func TestJDTLSMinJavaReadsBundledManifests(t *testing.T) {
	runtimeDir := t.TempDir()
	plugins := filepath.Join(runtimeDir, "plugins")
	if err := os.MkdirAll(plugins, 0o755); err != nil {
		t.Fatal(err)
	}

	writeJAR := func(name, manifest string) {
		t.Helper()
		path := filepath.Join(plugins, name)
		file, err := os.Create(path)
		if err != nil {
			t.Fatal(err)
		}
		zw := zip.NewWriter(file)
		entry, err := zw.Create("META-INF/MANIFEST.MF")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := entry.Write([]byte(manifest)); err != nil {
			t.Fatal(err)
		}
		if err := zw.Close(); err != nil {
			t.Fatal(err)
		}
		if err := file.Close(); err != nil {
			t.Fatal(err)
		}
	}

	// Nothing declares anything yet.
	if got := jdtlsMinJava(runtimeDir); got != 0 {
		t.Fatalf("jdtlsMinJava(empty) = %d, want 0", got)
	}
	if got := jdtlsRequiredJava(runtimeDir); got != jdtlsDefaultMinJava {
		t.Fatalf("jdtlsRequiredJava(empty) = %d, want the documented default %d", got, jdtlsDefaultMinJava)
	}

	writeJAR("org.eclipse.jdt.ls.core_1.60.0.jar", "Manifest-Version: 1.0\r\nBundle-Requiredexecutionenvironment: JavaSE-17\r\n\r\n")
	resetJDTLSMinJavaCache()
	if got := jdtlsMinJava(runtimeDir); got != 17 {
		t.Fatalf("jdtlsMinJava(java 17) = %d, want 17", got)
	}

	// The newest bundles declare the level in an osgi.ee capability filter,
	// with a wrapped attribute value.
	writeJAR("org.eclipse.core.filesystem_1.12.0.jar", "Manifest-Version: 1.0\r\nRequire-Capability: osgi.ee;\r\n filter:=\"(&(osgi.ee=JavaSE)(version=25))\"\r\n\r\n")
	resetJDTLSMinJavaCache()
	if got := jdtlsMinJava(runtimeDir); got != 25 {
		t.Fatalf("jdtlsMinJava(osgi.ee 25) = %d, want 25", got)
	}
	if got := jdtlsRequiredJava(runtimeDir); got != 25 {
		t.Fatalf("jdtlsRequiredJava = %d, want 25", got)
	}

	// A jar without a manifest is skipped rather than fatal.
	writeJAR("org.eclipse.jdt.ls.product_1.0.0.jar", "")
	if got := jdtlsMinJava(runtimeDir); got != 25 {
		t.Fatalf("jdtlsMinJava(manifest-less jar) = %d, want 25", got)
	}
}

func TestRequiredJavaFromManifest(t *testing.T) {
	cases := []struct {
		name     string
		manifest string
		want     int
	}{
		{"empty", "", 0},
		{"unrelated attribute", "Manifest-Version: 1.0\nBundle-SymbolicName: x\n", 0},
		{"execution environment", "Bundle-RequiredExecutionEnvironment: JavaSE-21\n", 21},
		{"wrapped execution environment", "Bundle-RequiredExecutionEnvironment: JavaSE-1.\n 8,JavaSE-17\n", 17},
		{"ee filter", `Require-Capability: osgi.ee; filter:="(&(osgi.ee=JavaSE)(version=25))"` + "\n", 25},
		{"highest wins", "Bundle-RequiredExecutionEnvironment: JavaSE-17,JavaSE-21\n", 21},
	}
	for _, testCase := range cases {
		if got := requiredJavaFromManifest(testCase.manifest); got != testCase.want {
			t.Errorf("%s: requiredJavaFromManifest = %d, want %d", testCase.name, got, testCase.want)
		}
	}
}

// The JDK that launches JDTLS is not the project JDK: a Java 17 project is fine,
// a JDK 17 *server* is not.
func TestPickJDTLSRunJDK(t *testing.T) {
	jdk := func(major int, home string) JDKInfo {
		return JDKInfo{Home: home, JavaExe: home, Major: major, Version: "test"}
	}

	// First candidate that satisfies the requirement wins, so an explicit
	// choice is honoured when it can actually run the server.
	if _, err := pickJDTLSRunJDK([]JDKInfo{jdk(17, "/explicit"), jdk(21, "/next")}, 25); err == nil {
		t.Fatal("picked a JDK for a requirement none of them satisfies")
	}
	got, err := pickJDTLSRunJDK([]JDKInfo{jdk(17, "/explicit"), jdk(21, "/next"), jdk(25, "/newer")}, 21)
	if err != nil {
		t.Fatalf("pickJDTLSRunJDK: %v", err)
	}
	if got.Major != 21 {
		t.Fatalf("picked JDK %d, want the first one that satisfies the requirement (21)", got.Major)
	}

	// Nothing new enough: the error names what was found and what is needed.
	_, err = pickJDTLSRunJDK([]JDKInfo{jdk(17, "/a"), jdk(11, "/b")}, 25)
	if err == nil {
		t.Fatal("expected an error when no JDK can run the server")
	}
	if !strings.Contains(err.Error(), "JDK 25") || !strings.Contains(err.Error(), "/a") {
		t.Fatalf("error should name the requirement and the JDKs found: %v", err)
	}

	if _, err := pickJDTLSRunJDK(nil, 21); err == nil || !strings.Contains(err.Error(), "no JDK found") {
		t.Fatalf("error with no JDKs at all = %v", err)
	}
}

// The invocation mirrors the official `jdtls` launcher script: the bundled
// config_<platform> is a read-only *shared* configuration area (never passed as
// -configuration, which would make JDTLS write into the application bundle),
// with cascading enabled so each project keeps its own config under -data.
func TestJDTLSLaunchArgsMirrorTheOfficialScript(t *testing.T) {
	args := jdtlsLaunchArgs("/runtime/config_linux", "/runtime/plugins/launcher.jar", "/data/ws", JDKInfo{Major: 21})
	joined := strings.Join(args, " ")

	for _, want := range []string{
		"-Dosgi.checkConfiguration=true",
		"-Dosgi.sharedConfiguration.area=/runtime/config_linux",
		"-Dosgi.sharedConfiguration.area.readOnly=true",
		"-Dosgi.configuration.cascaded=true",
		"-Xms1G",
		"--add-modules=ALL-SYSTEM",
		"--add-opens java.base/java.util=ALL-UNNAMED",
		"--add-opens java.base/java.lang=ALL-UNNAMED",
		"-jar /runtime/plugins/launcher.jar",
		"-data /data/ws",
	} {
		if !strings.Contains(joined, want) {
			t.Errorf("launch args missing %q: %s", want, joined)
		}
	}
	if strings.Contains(joined, "-configuration") {
		t.Errorf("launch args must not pass -configuration (it makes JDTLS write into the bundle): %s", joined)
	}

	// JVM options have to precede -jar, or the launcher treats them as program
	// arguments and the JVM never sees them.
	jar := indexOf(args, "-jar")
	for i, arg := range args {
		if strings.HasPrefix(arg, "--add-opens") || strings.HasPrefix(arg, "-D") || strings.HasPrefix(arg, "-X") {
			if i > jar {
				t.Errorf("%q appears after -jar: %v", arg, args)
			}
		}
	}

	// JDK 24+ needs the XML entity limits, and they go first.
	modern := jdtlsLaunchArgs("/cfg", "/launcher.jar", "/ws", JDKInfo{Major: 25})
	if modern[0] != "-Djdk.xml.maxGeneralEntitySizeLimit=0" {
		t.Errorf("JDK 24+ args should start with the XML limits: %v", modern[:3])
	}
	if got := indexOf(modern, "-Djdk.xml.totalEntitySizeLimit=0"); got < 0 {
		t.Errorf("JDK 24+ args missing the total entity limit: %v", modern)
	}
	if got := indexOf(args, "-Djdk.xml.maxGeneralEntitySizeLimit=0"); got >= 0 {
		t.Errorf("JDK 21 args should not carry the JDK 24 XML limits: %v", args)
	}
}

func indexOf(args []string, want string) int {
	for i, arg := range args {
		if arg == want {
			return i
		}
	}
	return -1
}
