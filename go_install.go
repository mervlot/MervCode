package main

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"
)

// ============================================================================
// Managed Go installation + tool installation.
//
// Only official distributions are accepted: releases and checksums come from
// https://go.dev/dl/?mode=json, and the archive host is derived from those
// entries. We never execute a remote install script and never claim success
// before re-running the installed binary and checking its version.
// ============================================================================

const goDownloadsURL = "https://go.dev/dl/?mode=json&include=all"

// Managed installs are long downloads that spawn child processes. Track their
// cancel functions so app shutdown can stop them instead of leaving orphaned
// `go`/compile processes behind after a dev reload or window close.
var (
	goInstallMu    sync.Mutex
	goInstallStops = map[string]context.CancelFunc{}
	goInstallSeq   int
)

func trackGoInstall(cancel context.CancelFunc) func() {
	goInstallMu.Lock()
	goInstallSeq++
	id := fmt.Sprintf("install-%d", goInstallSeq)
	goInstallStops[id] = cancel
	goInstallMu.Unlock()
	return func() {
		goInstallMu.Lock()
		delete(goInstallStops, id)
		goInstallMu.Unlock()
	}
}

func stopAllGoInstalls() {
	goInstallMu.Lock()
	stops := make([]context.CancelFunc, 0, len(goInstallStops))
	for _, cancel := range goInstallStops {
		stops = append(stops, cancel)
	}
	goInstallMu.Unlock()
	for _, cancel := range stops {
		cancel()
	}
}

type goReleaseFile struct {
	Filename string `json:"filename"`
	OS       string `json:"os"`
	Arch     string `json:"arch"`
	Version  string `json:"version"`
	SHA256   string `json:"sha256"`
	Size     int64  `json:"size"`
	Kind     string `json:"kind"`
}

type goRelease struct {
	Version string          `json:"version"`
	Stable  bool            `json:"stable"`
	Files   []goReleaseFile `json:"files"`
}

func managedGoRoot(cfg GoConfig) string {
	if strings.TrimSpace(cfg.ManagedRoot) != "" {
		return filepath.Clean(cfg.ManagedRoot)
	}
	if dir, err := os.UserConfigDir(); err == nil {
		return filepath.Join(dir, goConfigDirName, "go")
	}
	if dir, err := os.UserCacheDir(); err == nil {
		return filepath.Join(dir, goConfigDirName, "go")
	}
	if home, err := os.UserHomeDir(); err == nil {
		return filepath.Join(home, ".mervcode", "go")
	}
	return filepath.Join(os.TempDir(), "mervcode-go")
}

func managedGoVersions() []string {
	return managedGoVersionsInRoot(loadGoConfig())
}

func managedGoVersionsInRoot(cfg GoConfig) []string {
	root := managedGoRoot(cfg)
	entries, err := os.ReadDir(filepath.Join(root, "versions"))
	if err != nil {
		return nil
	}
	var versions []string
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		version := strings.TrimPrefix(entry.Name(), "go")
		if version == "" {
			continue
		}
		if fileExists(filepath.Join(root, "versions", entry.Name(), "go", "bin", goExecutableName())) {
			versions = append(versions, version)
		}
	}
	sort.SliceStable(versions, func(i, j int) bool {
		return compareGoVersions(versions[i], versions[j]) > 0
	})
	return versions
}

func managedGoVersionDir(version string) (string, error) {
	version = strings.TrimPrefix(strings.TrimSpace(version), "go")
	if version == "" {
		return "", errors.New("empty Go version")
	}
	return filepath.Join(managedGoRoot(loadGoConfig()), "versions", "go"+version), nil
}

func goInstallationForManagedVersion(version string) (*GoInstallation, error) {
	dir, err := managedGoVersionDir(version)
	if err != nil {
		return nil, err
	}
	goBinary := filepath.Join(dir, "go", "bin", goExecutableName())
	if !fileExists(goBinary) {
		return nil, fmt.Errorf("managed Go %s is not installed", version)
	}
	install := inspectGoInstallation(goBinary, "managed", true)
	if install == nil || !install.Functional {
		msg := "managed Go installation is not functional"
		if install != nil && install.Error != "" {
			msg += ": " + install.Error
		}
		return nil, errors.New(msg)
	}
	return install, nil
}

// managedGoToolsDir is where `go install` writes managed developer tools for
// a specific Go version. Keeping it per-version avoids a tool built by one
// Go release unexpectedly being used by another.
func managedGoToolsDir(version string) string {
	version = strings.TrimPrefix(strings.TrimSpace(version), "go")
	if version == "" {
		return ""
	}
	return filepath.Join(managedGoRoot(loadGoConfig()), "tools", "go"+version, "bin")
}

func goPlatformArch() string {
	switch runtime.GOARCH {
	case "amd64":
		return "amd64"
	case "arm64":
		return "arm64"
	case "386":
		return "386"
	case "arm":
		return "armv6l"
	default:
		return runtime.GOARCH
	}
}

func goArchiveForRelease(release goRelease) (*goReleaseFile, error) {
	wantArch := goPlatformArch()
	for i := range release.Files {
		file := &release.Files[i]
		if file.Kind != "archive" {
			continue
		}
		if file.OS == runtime.GOOS && file.Arch == wantArch {
			return file, nil
		}
	}
	return nil, fmt.Errorf("no official %s/%s archive for Go %s", runtime.GOOS, wantArch, release.Version)
}

func fetchGoReleases(ctx context.Context) ([]goRelease, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, goDownloadsURL, nil)
	if err != nil {
		return nil, err
	}
	client := &http.Client{Timeout: 45 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("fetch Go release list: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("fetch Go release list: HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 16<<20))
	if err != nil {
		return nil, fmt.Errorf("read Go release list: %w", err)
	}
	var releases []goRelease
	if err := json.Unmarshal(data, &releases); err != nil {
		return nil, fmt.Errorf("parse Go release list: %w", err)
	}
	return releases, nil
}

func findGoRelease(releases []goRelease, version string) (*goRelease, error) {
	want := "go" + strings.TrimPrefix(strings.TrimSpace(version), "go")
	for i := range releases {
		if releases[i].Version == want {
			return &releases[i], nil
		}
	}
	return nil, fmt.Errorf("Go %s is not an official release", version)
}

// GoAvailableVersions returns official releases with local install/marker
// flags so the UI can offer stable versions, installed versions, and current
// selection without guessing.
func (a *App) GoAvailableVersions() ([]GoReleaseInfo, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	releases, err := fetchGoReleases(ctx)
	if err != nil {
		return nil, err
	}
	cfg := loadGoConfig()
	installed := map[string]bool{}
	for _, version := range managedGoVersionsInRoot(cfg) {
		installed[version] = true
	}
	selectedVersion := ""
	if env := cachedGoEnvironment(cfg, ""); env.Selected != nil {
		selectedVersion = env.Selected.Version
	}
	var out []GoReleaseInfo
	for _, release := range releases {
		version := strings.TrimPrefix(release.Version, "go")
		out = append(out, GoReleaseInfo{
			Version:   version,
			Stable:    release.Stable,
			Installed: installed[version],
			Selected:  cfg.ManagedVersion == version,
			Current:   selectedVersion == version,
		})
	}
	return out, nil
}

func emitGoInstallProgress(a *App, phase string, percent int, message string) {
	if a == nil || a.ctx == nil {
		return
	}
	payload := map[string]any{
		"phase":   phase,
		"percent": percent,
		"message": message,
	}
	emitGoEvent(a.ctx, "go:installProgress", payload)
	// Mirror to generic channel so the missing-tools modal can show progress.
	emitGoEvent(a.ctx, "toolchain:installProgress", map[string]any{
		"tool":    "go",
		"status":  "installing",
		"message": message,
	})
}

// GoInstall downloads and installs an official Go distribution, verifies its
// SHA-256 checksum, extracts it into the managed directory, and finally runs
// the installed binary before selecting it.
func (a *App) GoInstall(version string) (GoEnvironment, error) {
	version = strings.TrimPrefix(strings.TrimSpace(version), "go")
	if version == "" {
		return GoEnvironment{}, errors.New("a Go version is required")
	}

	cfg := loadGoConfig()
	root := managedGoRoot(cfg)
	if err := os.MkdirAll(filepath.Join(root, "versions"), 0o755); err != nil {
		return GoEnvironment{}, fmt.Errorf("create managed Go directory: %w", err)
	}

	// Idempotent: reuse a previously installed, functional version.
	if install, err := goInstallationForManagedVersion(version); err == nil {
		cfg.GoPath = ""
		cfg.ManagedVersion = install.Version
		if err := saveGoConfig(cfg); err != nil {
			return GoEnvironment{}, err
		}
		invalidateGoCache()
		return a.GoEnvironment(""), nil
	}

	emitGoInstallLog(a, "$ fetch official Go releases")
	emitGoInstallProgress(a, "listing", 0, "Fetching official Go releases…")
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
	defer cancel()
	defer trackGoInstall(cancel)()
	releases, err := fetchGoReleases(ctx)
	if err != nil {
		return GoEnvironment{}, err
	}
	release, err := findGoRelease(releases, version)
	if err != nil {
		return GoEnvironment{}, err
	}
	file, err := goArchiveForRelease(*release)
	if err != nil {
		return GoEnvironment{}, err
	}
	if len(file.SHA256) != sha256.Size*2 {
		return GoEnvironment{}, fmt.Errorf("official release metadata for %s has no valid SHA-256 checksum", file.Filename)
	}

	downloadURL := "https://go.dev/dl/" + file.Filename
	emitGoInstallLog(a, "$ download "+downloadURL)
	emitGoInstallLog(a, "  sha256: "+file.SHA256)
	tmpDir, err := os.MkdirTemp("", "mervcode-go-install-*")
	if err != nil {
		return GoEnvironment{}, err
	}
	defer os.RemoveAll(tmpDir)
	archive := filepath.Join(tmpDir, file.Filename)

	emitGoInstallProgress(a, "download", 0, "Downloading Go "+version+"…")
	lastLogged := -10
	err = downloadWithProgress(ctx, downloadURL, archive, func(read, total int64) {
		percent := 0
		if total > 0 {
			percent = int(read * 100 / total)
			if percent > 100 {
				percent = 100
			}
		}
		emitGoInstallProgress(a, "download", percent, fmt.Sprintf("Downloading Go %s (%d%%)", version, percent))
		if percent >= lastLogged+10 {
			lastLogged = percent
			emitGoInstallLog(a, fmt.Sprintf("  downloaded %d%% (%d/%d bytes)", percent, read, total))
		}
	})
	if err != nil {
		return GoEnvironment{}, fmt.Errorf("download Go %s: %w", version, err)
	}

	emitGoInstallProgress(a, "verify", 100, "Verifying SHA-256 checksum…")
	emitGoInstallLog(a, "$ sha256sum "+file.Filename)
	sum, err := fileSHA256(archive)
	if err != nil {
		return GoEnvironment{}, fmt.Errorf("checksum Go %s: %w", version, err)
	}
	if !strings.EqualFold(sum, file.SHA256) {
		return GoEnvironment{}, fmt.Errorf("checksum mismatch for %s: expected %s, got %s", file.Filename, file.SHA256, sum)
	}
	emitGoInstallLog(a, "  checksum ok: "+sum)

	extractDir := filepath.Join(tmpDir, "extract")
	if err := os.MkdirAll(extractDir, 0o755); err != nil {
		return GoEnvironment{}, err
	}
	emitGoInstallProgress(a, "extract", 100, "Extracting Go "+version+"…")
	emitGoInstallLog(a, "$ extract "+file.Filename)
	if strings.HasSuffix(strings.ToLower(file.Filename), ".zip") {
		if err := unzip(archive, extractDir); err != nil {
			return GoEnvironment{}, fmt.Errorf("extract Go %s: %w", version, err)
		}
	} else {
		if err := untarGz(archive, extractDir); err != nil {
			return GoEnvironment{}, fmt.Errorf("extract Go %s: %w", version, err)
		}
	}
	extractedGo := filepath.Join(extractDir, "go")
	if !fileExists(filepath.Join(extractedGo, "bin", goExecutableName())) {
		return GoEnvironment{}, fmt.Errorf("downloaded archive did not contain go/bin/%s", goExecutableName())
	}

	finalDir, err := managedGoVersionDir(version)
	if err != nil {
		return GoEnvironment{}, err
	}
	_ = os.RemoveAll(finalDir)
	if err := os.MkdirAll(filepath.Dir(finalDir), 0o755); err != nil {
		return GoEnvironment{}, err
	}
	if err := os.Rename(extractedGo, filepath.Join(finalDir, "go")); err != nil {
		return GoEnvironment{}, fmt.Errorf("install Go %s: %w", version, err)
	}

	// Post-install verification: never report success based only on files.
	emitGoInstallLog(a, "$ verify "+filepath.Join(finalDir, "go", "bin", goExecutableName())+" version")
	installed, err := goInstallationForManagedVersion(version)
	if err != nil {
		_ = os.RemoveAll(finalDir)
		return GoEnvironment{}, fmt.Errorf("verify installed Go %s: %w", version, err)
	}
	if installed.Version != version {
		_ = os.RemoveAll(finalDir)
		return GoEnvironment{}, fmt.Errorf("verify installed Go %s: reported version %s", version, installed.Version)
	}
	emitGoInstallLog(a, "  verified: go"+installed.Version+" ("+installed.Path+")")

	cfg.GoPath = ""
	cfg.ManagedVersion = installed.Version
	if err := saveGoConfig(cfg); err != nil {
		return GoEnvironment{}, err
	}
	invalidateGoCache()
	emitGoInstallLog(a, "done: Go "+version+" installed and selected")
	emitGoInstallProgress(a, "done", 100, "Go "+version+" installed and verified")
	return a.GoEnvironment(""), nil
}

func (a *App) GoUninstall(version string) (GoEnvironment, error) {
	version = strings.TrimPrefix(strings.TrimSpace(version), "go")
	dir, err := managedGoVersionDir(version)
	if err != nil {
		return GoEnvironment{}, err
	}
	if !dirExists(dir) {
		return GoEnvironment{}, fmt.Errorf("managed Go %s is not installed", version)
	}
	if err := os.RemoveAll(dir); err != nil {
		return GoEnvironment{}, fmt.Errorf("remove managed Go %s: %w", version, err)
	}
	cfg := loadGoConfig()
	if cfg.ManagedVersion == version {
		cfg.ManagedVersion = ""
	}
	if err := saveGoConfig(cfg); err != nil {
		return GoEnvironment{}, err
	}
	invalidateGoCache()
	return a.GoEnvironment(""), nil
}

// goToolPackage describes where a developer tool is published. Module is the
// module whose go.mod declares the minimum Go version; Package is what is
// passed to `go install` (they differ for tools living in a cmd/ subpackage).
type goToolPackage struct {
	Module  string
	Package string
}

func goToolPackageForTool(tool string) (goToolPackage, error) {
	switch tool {
	case goToolGopls:
		return goToolPackage{Module: "golang.org/x/tools/gopls", Package: "golang.org/x/tools/gopls"}, nil
	case goToolGoimports:
		return goToolPackage{Module: "golang.org/x/tools", Package: "golang.org/x/tools/cmd/goimports"}, nil
	case goToolStaticcheck:
		return goToolPackage{Module: "honnef.co/go/tools", Package: "honnef.co/go/tools/cmd/staticcheck"}, nil
	case goToolGolangciLint:
		return goToolPackage{Module: "github.com/golangci/golangci-lint", Package: "github.com/golangci/golangci-lint/cmd/golangci-lint"}, nil
	case goToolDlv:
		return goToolPackage{Module: "github.com/go-delve/delve", Package: "github.com/go-delve/delve/cmd/dlv"}, nil
	case goToolGofmt:
		return goToolPackage{}, errors.New("gofmt ships with Go and cannot be installed separately")
	default:
		return goToolPackage{}, fmt.Errorf("unknown Go tool %q", tool)
	}
}

const (
	goModuleProxyURL = "https://proxy.golang.org"
	goProxyMaxProbes = 40
)

type goToolCandidate struct {
	Version   string
	GoVersion string
}

// resolveGoInstallPackage chooses the newest stable release of a tool whose
// go.mod requires no newer toolchain than the selected Go installation. The
// newest release frequently needs a newer Go (for example gopls@latest requires
// Go 1.27 while the selected toolchain is 1.24), and `go install` with
// GOTOOLCHAIN=local then fails. When the proxy cannot be reached, fall back to
// @latest and let Go surface the real error.
func resolveGoInstallPackage(ctx context.Context, tool, goVersion string) (string, error) {
	pkg, err := goToolPackageForTool(tool)
	if err != nil {
		return "", err
	}
	version, err := newestCompatibleGoToolVersion(ctx, pkg.Module, goVersion)
	if err != nil || version == "" {
		return pkg.Package + "@latest", nil
	}
	return pkg.Package + "@" + version, nil
}

func newestCompatibleGoToolVersion(ctx context.Context, module, goVersion string) (string, error) {
	if strings.TrimSpace(goVersion) == "" {
		return "", errors.New("empty Go version")
	}
	versions, err := goProxyVersionList(ctx, module)
	if err != nil {
		return "", err
	}
	if len(versions) > goProxyMaxProbes {
		versions = versions[:goProxyMaxProbes]
	}
	candidates := make([]goToolCandidate, 0, len(versions))
	for _, version := range versions {
		required, err := goProxyGoDirective(ctx, module, version)
		if err != nil {
			continue
		}
		candidates = append(candidates, goToolCandidate{Version: version, GoVersion: required})
	}
	version, ok := selectCompatibleGoToolVersion(goVersion, candidates)
	if !ok {
		return "", fmt.Errorf("no release of %s supports Go %s", module, goVersion)
	}
	return version, nil
}

// selectCompatibleGoToolVersion expects candidates ordered newest first.
func selectCompatibleGoToolVersion(goVersion string, candidates []goToolCandidate) (string, bool) {
	for _, candidate := range candidates {
		if candidate.GoVersion == "" || compareGoVersions(goVersion, candidate.GoVersion) >= 0 {
			return candidate.Version, true
		}
	}
	return "", false
}

func goProxyVersionList(ctx context.Context, module string) ([]string, error) {
	body, err := getGoProxy(ctx, "/"+escapeGoModulePath(module)+"/@v/list")
	if err != nil {
		return nil, err
	}
	var versions []string
	for _, line := range strings.Split(string(body), "\n") {
		version := strings.TrimSpace(line)
		if isStableGoSemver(version) {
			versions = append(versions, version)
		}
	}
	sort.SliceStable(versions, func(i, j int) bool {
		return compareGoVersions(versions[i], versions[j]) > 0
	})
	return versions, nil
}

func goProxyGoDirective(ctx context.Context, module, version string) (string, error) {
	body, err := getGoProxy(ctx, "/"+escapeGoModulePath(module)+"/@v/"+version+".mod")
	if err != nil {
		return "", err
	}
	return parseGoModGoDirective(string(body)), nil
}

func parseGoModGoDirective(content string) string {
	for _, line := range strings.Split(content, "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "go ") {
			return strings.TrimSpace(strings.TrimPrefix(line, "go "))
		}
	}
	return ""
}

func getGoProxy(ctx context.Context, path string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, goModuleProxyURL+path, nil)
	if err != nil {
		return nil, err
	}
	client := &http.Client{Timeout: 20 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("proxy HTTP %d for %s", resp.StatusCode, path)
	}
	return io.ReadAll(io.LimitReader(resp.Body, 1<<20))
}

// escapeGoModulePath applies the module-proxy escaping rules for uppercase
// letters (a -> !a). All current Go tools are lowercase, but keep this correct.
func escapeGoModulePath(module string) string {
	var b strings.Builder
	for _, r := range module {
		if r >= 'A' && r <= 'Z' {
			b.WriteByte('!')
			b.WriteRune(r + ('a' - 'A'))
			continue
		}
		b.WriteRune(r)
	}
	return b.String()
}

func isStableGoSemver(version string) bool {
	matched, _ := regexp.MatchString(`^v\d+\.\d+\.\d+$`, version)
	return matched
}

func emitGoInstallLog(a *App, line string) {
	if a == nil || a.ctx == nil || line == "" {
		return
	}
	payload := map[string]any{
		"phase":   "installing",
		"message": line,
		"line":    line,
		"append":  true,
	}
	emitGoEvent(a.ctx, "go:installProgress", payload)
	// Also emit on the generic toolchain channel so the missing-tools modal
	// can show live command output (it does not listen to go:* events).
	emitGoEvent(a.ctx, "toolchain:installProgress", map[string]any{
		"tool":    "go",
		"status":  "installing",
		"message": line,
		"line":    line,
		"append":  true,
	})
}

func runStreamingInstallCommand(ctx context.Context, a *App, emit func(string), dir string, env []string, name string, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, name, args...)
	configureProcessTree(cmd)
	if dir != "" {
		cmd.Dir = dir
	}
	if len(env) > 0 {
		cmd.Env = env
	}
	pr, pw := io.Pipe()
	cmd.Stdout = pw
	cmd.Stderr = pw
	if err := cmd.Start(); err != nil {
		_ = pr.Close()
		_ = pw.Close()
		return "", err
	}

	var out strings.Builder
	done := make(chan struct{})
	go func() {
		defer close(done)
		buf := make([]byte, 4096)
		for {
			n, readErr := pr.Read(buf)
			if n > 0 {
				chunk := string(buf[:n])
				out.WriteString(chunk)
				// Normalize CR progress updates into lines for the UI log.
				chunk = strings.ReplaceAll(chunk, "\r", "\n")
				for _, line := range strings.Split(chunk, "\n") {
					line = strings.TrimRight(line, " \t")
					if strings.TrimSpace(line) == "" {
						continue
					}
					emit(line)
				}
			}
			if readErr != nil {
				return
			}
		}
	}()

	runErr := cmd.Wait()
	_ = pw.Close()
	<-done
	_ = pr.Close()
	return out.String(), runErr
}

// GoInstallTool installs one developer tool with the selected Go toolchain
// into MervCode's per-version tool directory, then verifies it.
func (a *App) GoInstallTool(tool string) (GoEnvironment, error) {
	cfg := loadGoConfig()
	install, err := selectedGoInstallation()
	if err != nil {
		return GoEnvironment{}, err
	}

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Minute)
	defer cancel()
	defer trackGoInstall(cancel)()

	emitGoInstallProgress(a, "installing", 0, "Resolving "+tool+" for Go "+install.Version+"…")
	emitGoInstallLog(a, "$ resolve "+tool+" (compatible with go "+install.Version+")")
	pkg, err := resolveGoInstallPackage(ctx, tool, install.Version)
	if err != nil {
		return GoEnvironment{}, err
	}
	emitGoInstallLog(a, "selected: "+pkg)

	binDir := managedGoToolsDir(install.Version)
	if err := os.MkdirAll(binDir, 0o755); err != nil {
		return GoEnvironment{}, err
	}
	emitGoInstallProgress(a, "installing", 0, "Installing "+tool+" with Go "+install.Version+"…")
	emitGoInstallLog(a, "$ "+install.Path+" install "+pkg)
	emitGoInstallLog(a, "  GOBIN="+binDir)
	emitGoInstallLog(a, "  GOTOOLCHAIN=local")

	env := mergeEnv(os.Environ(), []string{
		"GOROOT=" + install.Root,
		"GOBIN=" + binDir,
		"GOWORK=off",
		"GOTOOLCHAIN=local",
		"GO111MODULE=on",
	})
	output, runErr := runStreamingInstallCommand(ctx, a, func(line string) { emitGoInstallLog(a, line) }, binDir, env, install.Path, "install", pkg)
	if runErr != nil {
		emitGoInstallProgress(a, "error", 0, fmt.Sprintf("Failed to install %s: %v", tool, runErr))
		if strings.TrimSpace(output) == "" {
			return GoEnvironment{}, fmt.Errorf("install %s with Go %s: %w", tool, install.Version, runErr)
		}
		return GoEnvironment{}, fmt.Errorf("install %s with Go %s: %w\n%s", tool, install.Version, runErr, strings.TrimSpace(output))
	}

	// Post-install verification: the expected binary must exist and run.
	binary := filepath.Join(binDir, goToolExecutableName(tool))
	if !fileExists(binary) {
		// `go install` may honour a GOFLAGS/GOPATH override. Fall back to the
		// tool dirs Go itself reports before declaring failure.
		binary = resolveGoToolPath(cfg, *install, tool)
	}
	if binary == "" || !fileExists(binary) {
		return GoEnvironment{}, fmt.Errorf("%s was reported installed but no %s binary was found", tool, tool)
	}
	emitGoInstallLog(a, "$ verify "+binary)
	version, err := goToolVersion(*install, tool, binary)
	if err != nil {
		return GoEnvironment{}, fmt.Errorf("%s installed but failed verification: %w", tool, err)
	}
	if strings.TrimSpace(version) != "" {
		emitGoInstallLog(a, "version: "+version)
	}
	emitGoInstallLog(a, "done: "+tool+" installed and verified")
	emitGoInstallProgress(a, "done", 100, tool+" installed and verified")
	invalidateGoCache()
	return a.GoEnvironment(""), nil
}

// untarGz extracts a .tar.gz archive, refusing entries that escape dest and
// preserving executable bits. Symlinks are rejected: the official Go archive
// does not need them, and accepting them would create a traversal surface.
func untarGz(archive, dest string) error {
	f, err := os.Open(archive)
	if err != nil {
		return err
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return err
	}
	defer gz.Close()
	tr := tar.NewReader(gz)
	cleanDest := filepath.Clean(dest)
	entries := 0
	var total int64
	for {
		header, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
		if header.Typeflag == tar.TypeXGlobalHeader {
			continue
		}
		entries++
		if entries > maxArchiveEntries {
			return fmt.Errorf("archive has too many entries")
		}
		if header.Size < 0 || header.Size > maxArchiveExtractedBytes || total+header.Size > maxArchiveExtractedBytes {
			return fmt.Errorf("archive exceeds maximum extracted size")
		}
		target := filepath.Join(cleanDest, filepath.FromSlash(header.Name))
		if target != cleanDest && !strings.HasPrefix(target, cleanDest+string(os.PathSeparator)) {
			return fmt.Errorf("archive entry escapes destination: %s", header.Name)
		}
		switch header.Typeflag {
		case tar.TypeDir:
			if err := os.MkdirAll(target, 0o755); err != nil {
				return err
			}
		case tar.TypeReg, tar.TypeRegA:
			total += header.Size
			if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
				return err
			}
			mode := os.FileMode(0o644)
			if header.Mode&0o111 != 0 {
				mode = 0o755
			}
			out, err := os.OpenFile(target, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, mode)
			if err != nil {
				return err
			}
			n, copyErr := io.Copy(out, io.LimitReader(tr, header.Size))
			closeErr := out.Close()
			if copyErr != nil {
				return copyErr
			}
			if closeErr != nil {
				return closeErr
			}
			if n != header.Size {
				return fmt.Errorf("short read extracting %s", header.Name)
			}
		case tar.TypeSymlink, tar.TypeLink:
			return fmt.Errorf("refusing link entry in Go archive: %s", header.Name)
		default:
			// Skip device nodes, FIFOs, etc.
		}
	}
	return nil
}

// sha256Hex is kept as a tiny helper for tests and callers that already have
// bytes (the managed installer hashes the downloaded file instead).
func sha256Hex(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}
