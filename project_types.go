package main

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
	"unicode"
)

// Projects are folders with a type. The type decides which toolchain panel the
// sidebar shows (one icon, dedicated to the project) and which files a new
// project is scaffolded with. Only a handful of types are predefined; anything
// else is a plain folder opened as a generic project.
//
// The UI metadata (names, blurbs, file lists shown in the picker) lives in
// frontend/src/lib/projects.ts and mirrors this file - keep the two in step.

const (
	ProjectTypeGo      = "go"
	ProjectTypeJava    = "java"
	ProjectTypeKotlin  = "kotlin"
	ProjectTypeAndroid = "android"
)

// ProjectSummary is what the project picker and the sidebar's Projects tab
// list: no buffers, no folder state.
type ProjectSummary struct {
	RootPath  string `json:"rootPath"`
	Name      string `json:"name"`
	Type      string `json:"type"`
	UpdatedAt string `json:"updatedAt"`
}

// normalizeProjectType keeps only the predefined ids; anything else (including
// the empty string) means "a plain folder".
func normalizeProjectType(value string) string {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case ProjectTypeGo, ProjectTypeJava, ProjectTypeKotlin, ProjectTypeAndroid:
		return strings.ToLower(strings.TrimSpace(value))
	default:
		return ""
	}
}

// projectTemplate returns the files a new project of this type starts with.
// Paths are relative to the project root.
func projectTemplate(projectType, name string) ([]templateFile, error) {
	switch normalizeProjectType(projectType) {
	case ProjectTypeGo:
		return []templateFile{
			{
				Path:    "go.mod",
				Content: fmt.Sprintf("module %s\n\ngo 1.23\n", sanitizeFolderName(name)),
			},
			{
				Path: "main.go",
				Content: fmt.Sprintf(`package main

import "fmt"

func main() {
	fmt.Println("Hello from %s!")
}
`, name),
			},
		}, nil
	case ProjectTypeJava:
		return []templateFile{
			{
				Path: "Main.java",
				Content: fmt.Sprintf(`public class %s {
    public static void main(String[] args) {
        System.out.println("Hello from %s!");
    }
}
`, javaClassName(name), name),
			},
		}, nil
	case ProjectTypeKotlin:
		return []templateFile{
			{
				Path: "Main.kt",
				Content: fmt.Sprintf(`fun main() {
    println("Hello from %s!")
}
`, name),
			},
		}, nil
	case ProjectTypeAndroid:
		return androidTemplate(name), nil
	default:
		return nil, fmt.Errorf("unknown project type %q", projectType)
	}
}

type templateFile struct {
	Path    string
	Content string
}

func androidTemplate(name string) []templateFile {
	pkg := "com.example." + sanitizePackageSegment(name)
	activityDir := filepath.Join("app", "src", "main", "java", filepath.FromSlash(strings.ReplaceAll(pkg, ".", "/")))

	settings := fmt.Sprintf(`pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = %q
include(":app")
`, name)

	rootBuild := `plugins {
    id("com.android.application") version "8.7.3" apply false
    id("org.jetbrains.kotlin.android") version "2.0.21" apply false
}
`

	appBuild := fmt.Sprintf(`plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = %q
    compileSdk = 35

    defaultConfig {
        applicationId = %q
        minSdk = 24
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
}
`, pkg, pkg)

	manifest := fmt.Sprintf(`<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <application
        android:label=%q
        android:theme="@style/Theme.AppCompat.DayNight.NoActionBar">
        <activity
            android:name=".MainActivity"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>

</manifest>
`, name)

	activity := fmt.Sprintf(`package %s

import android.os.Bundle
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity

class MainActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(TextView(this).apply { text = "Hello from %s!" })
    }
}
`, pkg, name)

	return []templateFile{
		{Path: "settings.gradle.kts", Content: settings},
		{Path: "build.gradle.kts", Content: rootBuild},
		{Path: "gradle.properties", Content: "org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8\nandroid.useAndroidX=true\nkotlin.code.style=official\nandroid.nonTransitiveRClass=true\n"},
		{Path: filepath.Join("app", "build.gradle.kts"), Content: appBuild},
		{Path: filepath.Join("app", "src", "main", "AndroidManifest.xml"), Content: manifest},
		{Path: filepath.Join(activityDir, "MainActivity.kt"), Content: activity},
	}
}

// sanitizeFolderName turns a project name into something safe to use as a
// directory name on every platform the app ships on.
func sanitizeFolderName(name string) string {
	var b strings.Builder
	var lastDash bool
	for _, r := range strings.TrimSpace(name) {
		switch {
		case unicode.IsLetter(r) || unicode.IsDigit(r) || r == '-' || r == '_':
			b.WriteRune(r)
			lastDash = false
		case unicode.IsSpace(r) || r == '.':
			if b.Len() > 0 && !lastDash {
				b.WriteByte('-')
				lastDash = true
			}
		default:
			// Drop anything that could escape the parent directory.
		}
	}
	out := strings.Trim(b.String(), "-_.")
	if out == "" {
		return "project"
	}
	return out
}

func sanitizePackageSegment(name string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(sanitizeFolderName(name)) {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		}
	}
	out := b.String()
	if out == "" {
		return "app"
	}
	if out[0] >= '0' && out[0] <= '9' {
		out = "app" + out
	}
	return out
}

// javaClassName derives a valid Java class name from the project name.
func javaClassName(name string) string {
	var b strings.Builder
	upperNext := true
	for _, r := range sanitizeFolderName(name) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			if b.Len() == 0 && unicode.IsDigit(r) {
				continue
			}
			if upperNext {
				b.WriteRune(unicode.ToUpper(r))
				upperNext = false
			} else {
				b.WriteRune(r)
			}
			continue
		}
		upperNext = true
	}
	out := b.String()
	if out == "" {
		return "Main"
	}
	return out
}

// CreateProject scaffolds a new project of the given type inside parentDir and
// registers it, so it shows up in the picker and reopens on the next launch.
func (a *App) CreateProject(projectType, name, parentDir string) (*ProjectSummary, error) {
	projectType = normalizeProjectType(projectType)
	if projectType == "" {
		return nil, fmt.Errorf("choose a project type (go, java, kotlin or android)")
	}
	name = strings.TrimSpace(name)
	if name == "" {
		return nil, fmt.Errorf("give the project a name")
	}
	if parentDir == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return nil, fmt.Errorf("choose where to save the project: %w", err)
		}
		parentDir = home
	}
	parentDir, err := absoluteDirectory(parentDir)
	if err != nil {
		return nil, fmt.Errorf("choose where to save the project: %w", err)
	}

	root := filepath.Join(parentDir, sanitizeFolderName(name))
	if _, err := os.Stat(root); err == nil {
		return nil, fmt.Errorf("%s already exists - pick another name or location", root)
	} else if !os.IsNotExist(err) {
		return nil, err
	}

	files, err := projectTemplate(projectType, name)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(root, 0o755); err != nil {
		return nil, fmt.Errorf("create project folder: %w", err)
	}
	for _, file := range files {
		target := filepath.Join(root, filepath.FromSlash(file.Path))
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return nil, fmt.Errorf("create %s: %w", file.Path, err)
		}
		if err := os.WriteFile(target, []byte(file.Content), 0o644); err != nil {
			return nil, fmt.Errorf("write %s: %w", file.Path, err)
		}
	}

	project := ProjectWorkspaceState{
		RootPath:    root,
		Name:        name,
		ProjectType: projectType,
		UpdatedAt:   time.Now().UTC().Format(time.RFC3339),
	}
	if err := a.SaveProjectWorkspaceState(project); err != nil {
		return nil, err
	}
	return &ProjectSummary{RootPath: root, Name: name, Type: projectType, UpdatedAt: project.UpdatedAt}, nil
}

// DetectProjectType guesses the type of an existing folder from its marker
// files, the way an IDE's "import project" does. It never walks far: three
// levels, skipping build output and dependency folders.
func (a *App) DetectProjectType(rootPath string) (string, error) {
	root, err := absoluteDirectory(rootPath)
	if err != nil {
		return "", err
	}
	return detectProjectType(root), nil
}

func detectProjectType(root string) string {
	var sawKotlin, sawJava, sawGradle, sawMaven bool
	entries, err := os.ReadDir(root)
	if err != nil {
		return ""
	}
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		switch name := entry.Name(); {
		case name == "go.mod":
			return ProjectTypeGo
		case name == "pom.xml":
			sawMaven = true
		case strings.HasPrefix(name, "build.gradle") || strings.HasPrefix(name, "settings.gradle"):
			sawGradle = true
		case strings.HasSuffix(name, ".kt") || strings.HasSuffix(name, ".kts"):
			sawKotlin = true
		case strings.HasSuffix(name, ".java"):
			sawJava = true
		}
	}
	// An Android project is a Gradle project with an app module / manifest.
	if sawGradle {
		if _, err := os.Stat(filepath.Join(root, "app", "src", "main", "AndroidManifest.xml")); err == nil {
			return ProjectTypeAndroid
		}
		if hasAndroidManifest(filepath.Join(root, "app")) {
			return ProjectTypeAndroid
		}
	}
	if sawKotlin {
		return ProjectTypeKotlin
	}
	if sawJava || sawMaven || sawGradle {
		return ProjectTypeJava
	}
	return ""
}

func hasAndroidManifest(dir string) bool {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return false
	}
	for _, entry := range entries {
		if entry.Name() == "AndroidManifest.xml" {
			return true
		}
	}
	return false
}

// SetProjectType records the type of an existing project without touching the
// rest of its saved state (tabs, folders, editor positions).
func (a *App) SetProjectType(rootPath, projectType string) error {
	root, err := absoluteDirectory(rootPath)
	if err != nil {
		return err
	}
	projectType = normalizeProjectType(projectType)

	workspaceRegistryMu.Lock()
	defer workspaceRegistryMu.Unlock()

	registry, err := readWorkspaceRegistryUnlocked()
	if err != nil {
		return err
	}
	project, ok := registry.Projects[root]
	if !ok {
		project = newProjectWorkspaceState(root)
		registry.Projects[root] = project
	}
	project.ProjectType = projectType
	project.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
	registry.LastOpenedRoot = root
	return writeWorkspaceRegistryUnlocked(registry)
}

// ListProjects returns every project the app knows about, newest first.
func (a *App) ListProjects() ([]ProjectSummary, error) {
	registry, err := readWorkspaceRegistry()
	if err != nil {
		return nil, err
	}
	out := make([]ProjectSummary, 0, len(registry.Projects))
	for _, project := range registry.Projects {
		out = append(out, ProjectSummary{
			RootPath:  project.RootPath,
			Name:      project.Name,
			Type:      normalizeProjectType(project.ProjectType),
			UpdatedAt: project.UpdatedAt,
		})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].UpdatedAt == out[j].UpdatedAt {
			return out[i].Name < out[j].Name
		}
		return out[i].UpdatedAt > out[j].UpdatedAt
	})
	return out, nil
}
