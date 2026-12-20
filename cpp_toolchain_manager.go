package main

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	wailsRuntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

// Pinned checksums for the managed compiler/tool archives.
const (
	// Official sha256 file published alongside the WinLibs release asset:
	// winlibs-x86_64-posix-seh-gcc-14.2.0-mingw-w64ucrt-12.0.0-r2.zip.sha256
	winLibsGCC1420UCRTSHA256 = "d41933cef13113018418d7b596319c2ed59a567395bbb87afe27a171e111d553"
	// llvm-mingw-20241015-ucrt-x86_64.zip; verified from the release archive.
	llvmMingw20241015UCRTSHA256 = "261608a483d74809848de10b08b4c13e43a7d2a8fa25c0aead39717aba6ac812"

	// PyPI wheels (official LLVM/Kitware binaries):
	clangdLinuxWheelSHA256      = "861ccf58c143bcfcb3afd23c1e6c5d09144d3d634152221065d84102dfc35d4a"
	clangdWindowsWheelSHA256    = "88f3a1b28cba6a714e97cf74ae749eb2f965bfd24e69fa17e8f0b6dba67cfee6"
	clangFormatLinuxWheelSHA256 = "c19d177badee30701cdfc7d943102a806bf8455bd5061efda2082f68752ef843"
	clangFormatWinWheelSHA256   = "3d78c191de383c77c5e43d7405e15a2851220a1e2b99fb8626033612556d35f7"
	clangTidyLinuxWheelSHA256   = "214aa1dc4a7ddb08b526b12019dea94735b1ed965663b05919f2ad73da1a67ed"
	clangTidyWinWheelSHA256     = "c74bcd3cc490c777dce5ea3176907f19a5ff7b0fb106c5bdfbb45a2d2bb7fbe1"
	cmakeLinuxWheelSHA256       = "05f9049726eea26e73392069898c454035e0e27b81a0b17bbaab92250e38fe08"
	cmakeWindowsWheelSHA256     = "0ed06e4d5cee956328663a33ad6b76f0ec36a8df611dba8b212c282776263fdb"

	// Ninja official release assets.
	ninjaLinuxZipSHA256   = "5749cbc4e668273514150a80e387a957f933c6ed3f5f11e03fb30955e2bbead6"
	ninjaWindowsZipSHA256 = "07fc8261b42b20e71d1720b39068c2e14ffcee6396b76fb7a795fb460b78dc65"

	// NASM 2.16.03 official release assets.
	nasmWindowsZipSHA256 = "3ee4782247bcb874378d02f7eab4e294a84d3d15f3f6ee2de2f47a46aa7226e6"
	nasmLinuxSrcSHA256   = "5bc940dd8a4245686976a8f7e96ba9340a0915f2d5b88356874890e207bdb581"
)

const (
	maxZipEntries        = 200000
	maxZipExtractedBytes = int64(8) << 30 // 8 GiB
)

type CppToolchainPackage struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	Kind        string   `json:"kind"`                // gcc | clang | tool
	Category    string   `json:"category,omitempty"`  // toolchain | tool
	Tool        string   `json:"tool,omitempty"`      // binary name for tool packages (clangd, cmake, ...)
	BuildKind   string   `json:"buildKind,omitempty"` // autotools (source build fallback)
	Platform    string   `json:"platform"`
	Arch        string   `json:"arch"`
	Version     string   `json:"version"`
	Source      string   `json:"source"`
	URL         string   `json:"url"`
	ArchiveType string   `json:"archiveType"` // zip | tar.gz
	SHA256      string   `json:"sha256,omitempty"`
	License     string   `json:"license"`
	Components  []string `json:"components"`
	Notes       string   `json:"notes,omitempty"`
}

type CppToolchainManifest struct {
	Package      CppToolchainPackage `json:"package"`
	InstalledAt  string              `json:"installedAt"`
	InstallPath  string              `json:"installPath"`
	BinDir       string              `json:"binDir"`
	ActualSHA256 string              `json:"actualSha256,omitempty"`
	Health       string              `json:"health"`
	HealthError  string              `json:"healthError,omitempty"`
}

type CppToolchainRegistry struct {
	Toolchains []CppToolchainManifest `json:"toolchains"`
}

func cppRegistryPath() (string, error) {
	root, err := cppToolchainsRoot()
	if err != nil {
		return "", err
	}
	return filepath.Join(root, "toolchain-registry.json"), nil
}

func loadCppRegistry() CppToolchainRegistry {
	p, err := cppRegistryPath()
	if err != nil {
		return CppToolchainRegistry{}
	}
	b, err := os.ReadFile(p)
	if err != nil {
		return CppToolchainRegistry{}
	}
	var r CppToolchainRegistry
	_ = json.Unmarshal(b, &r)
	return r
}

func saveCppRegistry(r CppToolchainRegistry) error {
	p, err := cppRegistryPath()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		return err
	}
	b, err := json.MarshalIndent(r, "", "  ")
	if err != nil {
		return err
	}
	tmp := p + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	if err := os.Rename(tmp, p); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

func cppManagedCatalog() []CppToolchainPackage {
	return []CppToolchainPackage{
		{
			ID: "winlibs-gcc", Name: "WinLibs GCC + MinGW-w64 (UCRT)", Kind: "gcc", Category: "toolchain", Platform: "windows", Arch: "amd64",
			Version:     "14.2.0posix-19.1.1-12.0.0-ucrt-r2",
			Source:      "https://winlibs.com/",
			URL:         "https://github.com/brechtsanders/winlibs_mingw/releases/download/14.2.0posix-19.1.1-12.0.0-ucrt-r2/winlibs-x86_64-posix-seh-gcc-14.2.0-mingw-w64ucrt-12.0.0-r2.zip",
			ArchiveType: "zip",
			SHA256:      winLibsGCC1420UCRTSHA256,
			License:     "MinGW-w64/GCC/Binutils licenses (see distribution)",
			Components:  []string{"gcc", "g++", "mingw-w64 headers/libs", "libstdc++", "libgcc", "binutils", "gdb", "make"},
			Notes:       "Standalone WinLibs UCRT x86_64 distribution. Includes MinGW-w64 runtime/headers/libs; no Visual Studio required.",
		},
		{
			ID: "llvm-mingw-clang", Name: "LLVM-MinGW Clang/LLVM (UCRT)", Kind: "clang", Category: "toolchain", Platform: "windows", Arch: "amd64",
			Version:     "20241015",
			Source:      "https://github.com/mstorsjo/llvm-mingw",
			URL:         "https://github.com/mstorsjo/llvm-mingw/releases/download/20241015/llvm-mingw-20241015-ucrt-x86_64.zip",
			ArchiveType: "zip",
			SHA256:      llvmMingw20241015UCRTSHA256,
			License:     "LLVM/MinGW-w64 licenses (see distribution)",
			Components:  []string{"clang", "clang++", "clangd", "clang-format", "clang-tidy", "lld", "lldb", "llvm tools", "compiler-rt", "mingw-w64 headers/libs", "libc++/libunwind (per distro)"},
			Notes:       "Standalone LLVM-MinGW distribution for Windows. Provides Clang with MinGW-w64 target libraries, clangd, clang-format, and clang-tidy; no Visual Studio required.",
		},
		{
			ID: "clangd-windows-amd64", Name: "clangd 22.1.1", Kind: "tool", Category: "tool", Tool: "clangd", Platform: "windows", Arch: "amd64",
			Version: "22.1.1", Source: "https://pypi.org/project/clangd/",
			URL:         "https://files.pythonhosted.org/packages/6e/1a/2a3ad71897b255238022305168e472c2187850dd61163efc1620cbd936e4/clangd-22.1.1-py2.py3-none-win_amd64.whl",
			ArchiveType: "zip", SHA256: clangdWindowsWheelSHA256,
			License: "Apache-2.0 with LLVM Exceptions", Components: []string{"clangd"},
			Notes: "Official clangd Windows binary packaged as a wheel. Provides C/C++ LSP completion, diagnostics, hover, and indexing.",
		},
		{
			ID: "clang-format-windows-amd64", Name: "clang-format 23.1.8", Kind: "tool", Category: "tool", Tool: "clang-format", Platform: "windows", Arch: "amd64",
			Version: "23.1.8", Source: "https://pypi.org/project/clang-format/",
			URL:         "https://files.pythonhosted.org/packages/8a/e1/810fcf95de967f8c47a9bdbc0f40193da8f18682d330a4f808f9e6d7c177/clang_format-23.1.8-py2.py3-none-win_amd64.whl",
			ArchiveType: "zip", SHA256: clangFormatWinWheelSHA256,
			License: "Apache-2.0 with LLVM Exceptions", Components: []string{"clang-format"},
			Notes: "Official clang-format Windows binary packaged as a wheel. Formats C/C++/headers using .clang-format or LLVM fallback.",
		},
		{
			ID: "clang-tidy-windows-amd64", Name: "clang-tidy 23.1.7", Kind: "tool", Category: "tool", Tool: "clang-tidy", Platform: "windows", Arch: "amd64",
			Version: "23.1.7", Source: "https://pypi.org/project/clang-tidy/",
			URL:         "https://files.pythonhosted.org/packages/8d/3f/b137a40cfd586f3565fdd3ef9bef8276596b98306bf7f1c4fec3ccea85b1/clang_tidy-23.1.7-py2.py3-none-win_amd64.whl",
			ArchiveType: "zip", SHA256: clangTidyWinWheelSHA256,
			License: "Apache-2.0 with LLVM Exceptions", Components: []string{"clang-tidy", "clang-apply-replacements"},
			Notes: "Official clang-tidy Windows binary packaged as a wheel. Runs static analysis on save using the compilation database when available.",
		},
		{
			ID: "cmake-windows-amd64", Name: "CMake 4.5.1", Kind: "tool", Category: "tool", Tool: "cmake", Platform: "windows", Arch: "amd64",
			Version: "4.5.1", Source: "https://cmake.org/",
			URL:         "https://files.pythonhosted.org/packages/fc/a1/d8c4cfbf1a484915cdc4019597754e69d2a7a7d0d2397a9f1543f279decc/cmake-4.5.1-py3-none-win_amd64.whl",
			ArchiveType: "zip", SHA256: cmakeWindowsWheelSHA256,
			License: "BSD-3-Clause", Components: []string{"cmake", "cpack", "ctest", "cmake-gui"},
			Notes: "Official Kitware CMake Windows binaries packaged as a wheel.",
		},
		{
			ID: "ninja-windows-amd64", Name: "Ninja 1.13.2", Kind: "tool", Category: "tool", Tool: "ninja", Platform: "windows", Arch: "amd64",
			Version: "1.13.2", Source: "https://ninja-build.org/",
			URL:         "https://github.com/ninja-build/ninja/releases/download/v1.13.2/ninja-win.zip",
			ArchiveType: "zip", SHA256: ninjaWindowsZipSHA256,
			License: "Apache-2.0", Components: []string{"ninja"},
			Notes: "Official Ninja Windows release binary.",
		},
		{
			ID: "nasm-windows-amd64", Name: "NASM 2.16.03", Kind: "tool", Category: "tool", Tool: "nasm", Platform: "windows", Arch: "amd64",
			Version: "2.16.03", Source: "https://www.nasm.us/",
			URL:         "https://www.nasm.us/pub/nasm/releasebuilds/2.16.03/win64/nasm-2.16.03-win64.zip",
			ArchiveType: "zip", SHA256: nasmWindowsZipSHA256,
			License: "BSD-2-Clause", Components: []string{"nasm", "ndisasm"},
			Notes: "Official NASM Win64 release binaries.",
		},
		{
			ID: "clangd-linux-amd64", Name: "clangd 22.1.1", Kind: "tool", Category: "tool", Tool: "clangd", Platform: "linux", Arch: "amd64",
			Version: "22.1.1", Source: "https://pypi.org/project/clangd/",
			URL:         "https://files.pythonhosted.org/packages/9d/90/7febb5da8fe7130772f2d881aa69b806fabb4655da384b9aff9735b20fd2/clangd-22.1.1-py2.py3-none-manylinux_2_27_x86_64.manylinux_2_28_x86_64.whl",
			ArchiveType: "zip", SHA256: clangdLinuxWheelSHA256,
			License: "Apache-2.0 with LLVM Exceptions", Components: []string{"clangd"},
			Notes: "Official clangd Linux x86_64 binary packaged as a wheel (glibc 2.28+). Provides C/C++ LSP completion, diagnostics, hover, and indexing.",
		},
		{
			ID: "clang-format-linux-amd64", Name: "clang-format 23.1.8", Kind: "tool", Category: "tool", Tool: "clang-format", Platform: "linux", Arch: "amd64",
			Version: "23.1.8", Source: "https://pypi.org/project/clang-format/",
			URL:         "https://files.pythonhosted.org/packages/1f/59/7b2f54f5ea4a46f6b89d9d514070202b5b75a7f7ca4c3da29376c1545bc3/clang_format-23.1.8-py2.py3-none-manylinux_2_27_x86_64.manylinux_2_28_x86_64.whl",
			ArchiveType: "zip", SHA256: clangFormatLinuxWheelSHA256,
			License: "Apache-2.0 with LLVM Exceptions", Components: []string{"clang-format"},
			Notes: "Official clang-format Linux x86_64 binary packaged as a wheel (glibc 2.28+). Formats C/C++/headers using .clang-format or LLVM fallback.",
		},
		{
			ID: "clang-tidy-linux-amd64", Name: "clang-tidy 23.1.7", Kind: "tool", Category: "tool", Tool: "clang-tidy", Platform: "linux", Arch: "amd64",
			Version: "23.1.7", Source: "https://pypi.org/project/clang-tidy/",
			URL:         "https://files.pythonhosted.org/packages/9e/16/8a93d3254168e76815c67fa55a8ac5d6273ed679a47a2d9405d915bb06af/clang_tidy-23.1.7-py2.py3-none-manylinux_2_27_x86_64.manylinux_2_28_x86_64.whl",
			ArchiveType: "zip", SHA256: clangTidyLinuxWheelSHA256,
			License: "Apache-2.0 with LLVM Exceptions", Components: []string{"clang-tidy", "clang-apply-replacements"},
			Notes: "Official clang-tidy Linux x86_64 binary packaged as a wheel (glibc 2.28+). Runs static analysis on save using the compilation database when available.",
		},
		{
			ID: "cmake-linux-amd64", Name: "CMake 4.5.1", Kind: "tool", Category: "tool", Tool: "cmake", Platform: "linux", Arch: "amd64",
			Version: "4.5.1", Source: "https://cmake.org/",
			URL:         "https://files.pythonhosted.org/packages/5c/ca/22ec0453672516eea31f2fc245505b7aef435e5b4b9d76a08b846fafc0c9/cmake-4.5.1-py3-none-manylinux2014_x86_64.manylinux_2_17_x86_64.whl",
			ArchiveType: "zip", SHA256: cmakeLinuxWheelSHA256,
			License: "BSD-3-Clause", Components: []string{"cmake", "cpack", "ctest"},
			Notes: "Official Kitware CMake Linux x86_64 binaries packaged as a wheel.",
		},
		{
			ID: "ninja-linux-amd64", Name: "Ninja 1.13.2", Kind: "tool", Category: "tool", Tool: "ninja", Platform: "linux", Arch: "amd64",
			Version: "1.13.2", Source: "https://ninja-build.org/",
			URL:         "https://github.com/ninja-build/ninja/releases/download/v1.13.2/ninja-linux.zip",
			ArchiveType: "zip", SHA256: ninjaLinuxZipSHA256,
			License: "Apache-2.0", Components: []string{"ninja"},
			Notes: "Official Ninja Linux release binary.",
		},
		{
			ID: "nasm-linux-amd64", Name: "NASM 2.16.03", Kind: "tool", Category: "tool", Tool: "nasm", Platform: "linux", Arch: "amd64",
			Version: "2.16.03", Source: "https://www.nasm.us/",
			URL:         "https://www.nasm.us/pub/nasm/releasebuilds/2.16.03/nasm-2.16.03.tar.gz",
			ArchiveType: "tar.gz", SHA256: nasmLinuxSrcSHA256, BuildKind: "autotools",
			License: "BSD-2-Clause", Components: []string{"nasm"},
			Notes: "Official NASM source archive built locally with ./configure && make (requires sh, make, and a C compiler).",
		},
	}
}

// cppManagedCatalogForHost returns only the packages that match the running
// OS/architecture, so the sidebar and modal present an OS-tailored install list.
func cppManagedCatalogForHost() []CppToolchainPackage {
	var out []CppToolchainPackage
	for _, p := range cppManagedCatalog() {
		if p.Platform == runtime.GOOS && p.Arch == runtime.GOARCH {
			out = append(out, p)
		}
	}
	return out
}

func cppManagedPackageForTool(tool string) *CppToolchainPackage {
	tool = strings.TrimSpace(tool)
	if tool == "" {
		return nil
	}
	for _, p := range cppManagedCatalogForHost() {
		if p.Tool == tool && validSHA256Hex(p.SHA256) &&
			strings.HasPrefix(strings.ToLower(strings.TrimSpace(p.URL)), "https://") {
			pp := p
			return &pp
		}
	}
	return nil
}

func (a *App) CppToolchainCatalog() []CppToolchainPackage {
	return cppManagedCatalogForHost()
}

// cppManagedInstallSupported reports whether this build/OS/arch has at least
// one catalog package with a pinned checksum that the manager can install.
func cppManagedInstallSupported() bool {
	for _, p := range cppManagedCatalog() {
		if p.Platform == runtime.GOOS && p.Arch == runtime.GOARCH &&
			validSHA256Hex(p.SHA256) &&
			strings.HasPrefix(strings.ToLower(strings.TrimSpace(p.URL)), "https://") {
			return true
		}
	}
	return false
}

func (a *App) ListManagedCppToolchains() []CppToolchainManifest {
	return loadCppRegistry().Toolchains
}

func validSHA256Hex(s string) bool {
	if len(s) != 64 {
		return false
	}
	_, err := hex.DecodeString(s)
	return err == nil
}

func (a *App) emitCppInstallProgress(id, status, message string) {
	if a == nil || a.ctx == nil {
		return
	}
	wailsRuntime.EventsEmit(a.ctx, "cpp:installProgress", map[string]any{
		"id": id, "status": status, "message": message,
	})
}

func (a *App) InstallManagedCppToolchain(id string) error {
	var pkg *CppToolchainPackage
	for _, p := range cppManagedCatalog() {
		if p.ID == id {
			pp := p
			pkg = &pp
			break
		}
	}
	if pkg == nil {
		return fmt.Errorf("unknown C/C++ toolchain package: %s", id)
	}
	if pkg.Platform != runtime.GOOS {
		return fmt.Errorf("package %s is for %s, current platform is %s", pkg.Name, pkg.Platform, runtime.GOOS)
	}
	if pkg.Arch != runtime.GOARCH {
		return fmt.Errorf("package %s is for %s, current architecture is %s", pkg.Name, pkg.Arch, runtime.GOARCH)
	}
	if !validSHA256Hex(pkg.SHA256) {
		return fmt.Errorf("package %s has no valid pinned SHA-256 checksum; refusing unverified download", pkg.Name)
	}
	root, err := cppToolchainsRoot()
	if err != nil {
		return err
	}
	root, err = filepath.Abs(root)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(root, 0o755); err != nil {
		return err
	}

	emit := func(status, message string) {
		a.emitCppInstallProgress(pkg.ID, status, message)
	}
	fail := func(err error) error {
		emit("error", err.Error())
		return err
	}

	emit("installing", "Downloading "+pkg.Name+"...")
	tmpDir, err := os.MkdirTemp(root, ".download-"+pkg.ID+"-")
	if err != nil {
		return fail(err)
	}
	defer os.RemoveAll(tmpDir)

	archivePath := filepath.Join(tmpDir, "archive."+pkg.ArchiveType)
	lastPct := -1
	actualSHA, err := downloadFileWithProgress(pkg.URL, archivePath, func(downloaded, total int64) {
		if total <= 0 {
			return
		}
		pct := int(downloaded * 100 / total)
		if pct != lastPct {
			lastPct = pct
			emit("installing", fmt.Sprintf("Downloading %s... %d%%", pkg.Name, pct))
		}
	})
	if err != nil {
		return fail(fmt.Errorf("download failed: %w", err))
	}
	if !strings.EqualFold(pkg.SHA256, actualSHA) {
		return fail(fmt.Errorf("checksum mismatch for %s: expected %s got %s", pkg.Name, pkg.SHA256, actualSHA))
	}
	emit("installing", "Extracting "+pkg.Name+"...")
	dest := cppPackageDestination(root, pkg)
	if _, ok := pathInsideRoot(root, dest); !ok {
		return fail(fmt.Errorf("refusing unsafe toolchain destination: %s", dest))
	}
	staging := dest + ".staging"
	_ = os.RemoveAll(staging)
	if err := os.MkdirAll(staging, 0o755); err != nil {
		return fail(err)
	}
	cleanupStaging := true
	defer func() {
		if cleanupStaging {
			_ = os.RemoveAll(staging)
		}
	}()
	extractDest := staging
	if pkg.BuildKind != "" {
		extractDest = filepath.Join(staging, "source")
		if err := os.MkdirAll(extractDest, 0o755); err != nil {
			return fail(err)
		}
	}
	if err := extractArchiveSafe(archivePath, extractDest, pkg.ArchiveType); err != nil {
		return fail(fmt.Errorf("extract failed: %w", err))
	}
	if pkg.BuildKind == "autotools" {
		emit("installing", "Building "+pkg.Name+"...")
		if err := buildAutotoolsPackage(extractDest, staging); err != nil {
			return fail(fmt.Errorf("build failed: %w", err))
		}
		// Keep only the installed prefix, not the full source tree.
		_ = os.RemoveAll(extractDest)
	}
	var stagingBin string
	if cppPackageIsTool(pkg) {
		stagingBin, err = prepareToolPackageBinDir(staging, pkg.Tool)
		if err != nil {
			return fail(err)
		}
		if err := validateCppToolLayout(pkg.Tool, stagingBin); err != nil {
			return fail(fmt.Errorf("downloaded tool failed validation: %w", err))
		}
	} else {
		stagingBin, err = findBinDir(staging)
		if err != nil {
			return fail(err)
		}
		if err := validateCppToolchainLayout(pkg.Kind, stagingBin); err != nil {
			return fail(fmt.Errorf("downloaded toolchain failed validation: %w", err))
		}
	}
	relBin, err := filepath.Rel(staging, stagingBin)
	if err != nil {
		return fail(fmt.Errorf("resolve toolchain bin directory: %w", err))
	}
	// Finalize. dest is inside MervCode's toolchain root. Move an existing
	// install aside first so a failed rename/validation/registry save can
	// restore it instead of leaving the toolchain pointing at nothing.
	backup := dest + ".backup"
	_ = os.RemoveAll(backup)
	hadDest := false
	if _, statErr := os.Stat(dest); statErr == nil {
		if err := os.Rename(dest, backup); err != nil {
			return fail(fmt.Errorf("backup previous install: %w", err))
		}
		hadDest = true
	}
	restore := func() {
		_ = os.RemoveAll(dest)
		if hadDest {
			_ = os.Rename(backup, dest)
		}
	}
	if err := os.Rename(staging, dest); err != nil {
		restore()
		return fail(fmt.Errorf("finalize install: %w", err))
	}
	cleanupStaging = false
	finalBin := filepath.Join(dest, relBin)
	manifest := CppToolchainManifest{
		Package: *pkg, InstalledAt: time.Now().Format(time.RFC3339),
		InstallPath: dest, BinDir: finalBin, ActualSHA256: actualSHA, Health: "ok",
	}
	if err := validateManagedCppManifest(&manifest); err != nil {
		restore()
		return fail(fmt.Errorf("installed toolchain failed health check: %w", err))
	}
	reg := loadCppRegistry()
	replaced := false
	for i := range reg.Toolchains {
		if reg.Toolchains[i].Package.ID == pkg.ID {
			reg.Toolchains[i] = manifest
			replaced = true
			break
		}
	}
	if !replaced {
		reg.Toolchains = append(reg.Toolchains, manifest)
	}
	if err := saveCppRegistry(reg); err != nil {
		restore()
		return fail(fmt.Errorf("save toolchain registry: %w", err))
	}
	_ = os.RemoveAll(backup)
	emit("success", "Installed "+pkg.Name)
	return nil
}

func downloadFileWithProgress(url, dest string, progress func(downloaded, total int64)) (string, error) {
	if !strings.HasPrefix(strings.ToLower(strings.TrimSpace(url)), "https://") {
		return "", fmt.Errorf("refusing non-HTTPS download URL: %s", url)
	}
	req, err := http.NewRequestWithContext(context.Background(), http.MethodGet, url, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", "MervCode-ToolchainManager/1.0")
	client := &http.Client{
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if !strings.HasPrefix(strings.ToLower(req.URL.Scheme), "https") {
				return fmt.Errorf("refusing redirect to non-HTTPS URL: %s", req.URL)
			}
			if len(via) >= 10 {
				return fmt.Errorf("too many redirects downloading %s", url)
			}
			return nil
		},
	}
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("HTTP %d from %s", resp.StatusCode, url)
	}
	f, err := os.Create(dest)
	if err != nil {
		return "", err
	}
	ok := false
	defer func() {
		if !ok {
			_ = f.Close()
			_ = os.Remove(dest)
		}
	}()
	h := sha256.New()
	var downloaded int64
	buf := make([]byte, 1024*256)
	for {
		n, rerr := resp.Body.Read(buf)
		if n > 0 {
			chunk := buf[:n]
			if _, err := f.Write(chunk); err != nil {
				return "", err
			}
			_, _ = h.Write(chunk)
			downloaded += int64(n)
			if progress != nil {
				progress(downloaded, resp.ContentLength)
			}
		}
		if rerr == io.EOF {
			break
		}
		if rerr != nil {
			return "", rerr
		}
	}
	if resp.ContentLength >= 0 && downloaded != resp.ContentLength {
		return "", fmt.Errorf("incomplete download: got %d of %d bytes", downloaded, resp.ContentLength)
	}
	if err := f.Close(); err != nil {
		return "", err
	}
	ok = true
	return hex.EncodeToString(h.Sum(nil)), nil
}

func cppPackageIsTool(pkg *CppToolchainPackage) bool {
	return pkg != nil && (pkg.Category == "tool" || pkg.Tool != "")
}

func cppPackageDestination(root string, pkg *CppToolchainPackage) string {
	if cppPackageIsTool(pkg) {
		return filepath.Join(root, "tools", pkg.ID+"-"+pkg.Version)
	}
	return filepath.Join(root, pkg.Kind, pkg.ID+"-"+pkg.Version)
}

func extractArchiveSafe(archivePath, dest, archiveType string) error {
	switch archiveType {
	case "zip":
		return extractZipSafe(archivePath, dest)
	case "tar.gz", "tgz":
		return extractTarGzSafe(archivePath, dest)
	default:
		return fmt.Errorf("unsupported archive type: %s", archiveType)
	}
}

func validateArchiveEntryPath(rootAbs, raw string) (string, error) {
	slash := strings.ReplaceAll(raw, "\\", "/")
	if slash == "" {
		return "", nil
	}
	if strings.HasPrefix(slash, "/") {
		return "", fmt.Errorf("unsafe absolute archive path: %s", raw)
	}
	if len(slash) >= 2 && slash[1] == ':' {
		return "", fmt.Errorf("unsafe drive-qualified archive path: %s", raw)
	}
	for _, seg := range strings.Split(slash, "/") {
		if seg == ".." {
			return "", fmt.Errorf("unsafe parent traversal in archive path: %s", raw)
		}
		if strings.Contains(seg, ":") {
			return "", fmt.Errorf("unsafe archive path segment: %s", raw)
		}
	}
	clean := filepath.Clean(filepath.Join(rootAbs, filepath.FromSlash(slash)))
	rel, err := filepath.Rel(rootAbs, clean)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(os.PathSeparator)) || filepath.IsAbs(rel) {
		return "", fmt.Errorf("unsafe archive path: %s", raw)
	}
	return clean, nil
}

func extractTarGzSafe(archivePath, dest string) error {
	f, err := os.Open(archivePath)
	if err != nil {
		return err
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return err
	}
	defer gz.Close()
	destAbs, err := filepath.Abs(dest)
	if err != nil {
		return err
	}
	tr := tar.NewReader(gz)
	var total int64
	entries := 0
	for {
		hdr, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
		entries++
		if entries > maxZipEntries {
			return fmt.Errorf("archive has too many entries")
		}
		if hdr.Typeflag == tar.TypeXHeader || hdr.Typeflag == tar.TypeXGlobalHeader {
			continue
		}
		if strings.TrimSpace(hdr.Name) == "" {
			continue
		}
		clean, err := validateArchiveEntryPath(destAbs, hdr.Name)
		if err != nil {
			return err
		}
		switch hdr.Typeflag {
		case tar.TypeDir:
			if err := os.MkdirAll(clean, 0o755); err != nil {
				return err
			}
		case tar.TypeReg, tar.TypeRegA:
			if hdr.Size < 0 || hdr.Size > maxZipExtractedBytes || total+hdr.Size > maxZipExtractedBytes {
				return fmt.Errorf("archive exceeds maximum extracted size")
			}
			total += hdr.Size
			if err := os.MkdirAll(filepath.Dir(clean), 0o755); err != nil {
				return err
			}
			perm := os.FileMode(0o644)
			if hdr.FileInfo().Mode().Perm()&0o111 != 0 {
				perm = 0o755
			}
			out, err := os.OpenFile(clean, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, perm)
			if err != nil {
				return err
			}
			n, copyErr := io.Copy(out, io.LimitReader(tr, hdr.Size))
			closeErr := out.Close()
			if copyErr != nil {
				return copyErr
			}
			if closeErr != nil {
				return closeErr
			}
			if n != hdr.Size {
				return fmt.Errorf("short read extracting %s: got %d of %d bytes", hdr.Name, n, hdr.Size)
			}
		case tar.TypeSymlink, tar.TypeLink:
			return fmt.Errorf("archive contains link entry: %s", hdr.Name)
		default:
			return fmt.Errorf("archive contains unsupported entry type %d: %s", hdr.Typeflag, hdr.Name)
		}
	}
	return nil
}

func extractZipSafe(archivePath, dest string) error {
	zr, err := zip.OpenReader(archivePath)
	if err != nil {
		return err
	}
	defer zr.Close()
	if len(zr.File) > maxZipEntries {
		return fmt.Errorf("archive has too many entries (%d)", len(zr.File))
	}
	destAbs, err := filepath.Abs(dest)
	if err != nil {
		return err
	}
	destAbs = filepath.Clean(destAbs)
	var total int64
	for _, f := range zr.File {
		name := f.Name
		// Normalize both separators before validating; Windows archives can
		// contain backslashes and drive-prefixed paths.
		slash := strings.ReplaceAll(name, "\\", "/")
		if slash == "" {
			continue
		}
		if strings.HasPrefix(slash, "/") {
			return fmt.Errorf("unsafe absolute archive path: %s", f.Name)
		}
		if len(slash) >= 2 && slash[1] == ':' {
			return fmt.Errorf("unsafe drive-qualified archive path: %s", f.Name)
		}
		for _, seg := range strings.Split(slash, "/") {
			if seg == ".." {
				return fmt.Errorf("unsafe parent traversal in archive path: %s", f.Name)
			}
			if strings.Contains(seg, ":") {
				return fmt.Errorf("unsafe archive path segment: %s", f.Name)
			}
		}
		clean := filepath.Clean(filepath.Join(destAbs, filepath.FromSlash(slash)))
		rel, err := filepath.Rel(destAbs, clean)
		if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(os.PathSeparator)) || filepath.IsAbs(rel) {
			return fmt.Errorf("unsafe archive path: %s", f.Name)
		}
		mode := f.Mode()
		if mode&os.ModeSymlink != 0 {
			return fmt.Errorf("archive contains symlink entry: %s", f.Name)
		}
		if mode.IsDir() {
			if err := os.MkdirAll(clean, 0o755); err != nil {
				return err
			}
			continue
		}
		if mode&os.ModeType != 0 {
			return fmt.Errorf("archive contains non-regular entry: %s", f.Name)
		}
		if f.UncompressedSize64 > uint64(maxZipExtractedBytes) || total+int64(f.UncompressedSize64) > maxZipExtractedBytes {
			return fmt.Errorf("archive exceeds maximum extracted size")
		}
		total += int64(f.UncompressedSize64)
		if err := os.MkdirAll(filepath.Dir(clean), 0o755); err != nil {
			return err
		}
		rc, err := f.Open()
		if err != nil {
			return err
		}
		perm := os.FileMode(0o644)
		if mode.Perm()&0o111 != 0 {
			perm = 0o755
		}
		out, err := os.OpenFile(clean, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, perm)
		if err != nil {
			rc.Close()
			return err
		}
		remaining := maxZipExtractedBytes - (total - int64(f.UncompressedSize64))
		n, copyErr := io.Copy(out, io.LimitReader(rc, remaining+1))
		closeErr := out.Close()
		rcErr := rc.Close()
		if copyErr != nil {
			return copyErr
		}
		if closeErr != nil {
			return closeErr
		}
		if rcErr != nil {
			return rcErr
		}
		if n > remaining {
			_ = os.Remove(clean)
			return fmt.Errorf("archive exceeds maximum extracted size")
		}
	}
	return nil
}

func findBinDir(root string) (string, error) {
	var found string
	_ = filepath.WalkDir(root, func(path string, d os.DirEntry, err error) error {
		if err != nil || d == nil {
			return nil
		}
		if d.IsDir() && d.Name() == "bin" {
			// prefer one containing gcc/clang
			if isExecutableFile(filepath.Join(path, exeName("g++"))) ||
				isExecutableFile(filepath.Join(path, exeName("clang++"))) ||
				isExecutableFile(filepath.Join(path, exeName("gcc"))) ||
				isExecutableFile(filepath.Join(path, exeName("clang"))) {
				found = path
				return io.EOF
			}
			if found == "" {
				found = path
			}
		}
		if d.IsDir() && strings.Count(strings.TrimPrefix(path, root), string(os.PathSeparator)) > 5 {
			return filepath.SkipDir
		}
		return nil
	})
	if found == "" {
		return "", fmt.Errorf("no bin directory found in extracted toolchain")
	}
	return found, nil
}

func validateCppToolchainLayout(kind, binDir string) error {
	if strings.TrimSpace(binDir) == "" {
		return fmt.Errorf("missing bin directory")
	}
	info, err := os.Stat(binDir)
	if err != nil || !info.IsDir() {
		return fmt.Errorf("toolchain bin directory not found: %s", binDir)
	}
	switch kind {
	case "gcc":
		missing := []string{}
		if !isExecutableFile(filepath.Join(binDir, exeName("gcc"))) {
			missing = append(missing, exeName("gcc"))
		}
		if !isExecutableFile(filepath.Join(binDir, exeName("g++"))) {
			missing = append(missing, exeName("g++"))
		}
		if len(missing) > 0 {
			return fmt.Errorf("expected GCC compiler binaries missing from %s: %s", binDir, strings.Join(missing, ", "))
		}
	case "clang":
		missing := []string{}
		for _, name := range []string{"clang", "clang++", "clangd"} {
			if !isExecutableFile(filepath.Join(binDir, exeName(name))) {
				missing = append(missing, exeName(name))
			}
		}
		if len(missing) > 0 {
			return fmt.Errorf("expected Clang toolchain binaries missing from %s: %s", binDir, strings.Join(missing, ", "))
		}
	default:
		return fmt.Errorf("unknown toolchain kind: %s", kind)
	}
	installDir := filepath.Dir(binDir)
	for _, dirName := range []string{"include", "lib"} {
		if info, err := os.Stat(filepath.Join(installDir, dirName)); err != nil || !info.IsDir() {
			return fmt.Errorf("toolchain layout missing %s directory beside %s", dirName, binDir)
		}
	}
	return nil
}

func makeExecutable(path string) error {
	if runtime.GOOS == "windows" {
		return nil
	}
	return os.Chmod(path, 0o755)
}

func validateCppToolLayout(tool, binDir string) error {
	tool = strings.TrimSpace(tool)
	if tool == "" {
		return fmt.Errorf("missing tool name for managed tool package")
	}
	if strings.TrimSpace(binDir) == "" {
		return fmt.Errorf("missing bin directory for %s", tool)
	}
	info, err := os.Stat(binDir)
	if err != nil || !info.IsDir() {
		return fmt.Errorf("%s bin directory not found: %s", tool, binDir)
	}
	expected := filepath.Join(binDir, exeName(tool))
	if !isExecutableFile(expected) {
		return fmt.Errorf("expected %s binary missing from %s", exeName(tool), binDir)
	}
	return nil
}

func findDirsContainingFile(root, name string) []string {
	var dirs []string
	rootClean := filepath.Clean(root)
	_ = filepath.WalkDir(rootClean, func(path string, d os.DirEntry, err error) error {
		if err != nil || d == nil {
			return nil
		}
		rel, relErr := filepath.Rel(rootClean, path)
		if relErr == nil && rel != "." && strings.Count(rel, string(os.PathSeparator)) > 8 {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if d.IsDir() {
			return nil
		}
		if d.Name() != name {
			return nil
		}
		if info, statErr := d.Info(); statErr == nil && info.Mode().IsRegular() {
			dirs = append(dirs, filepath.Dir(path))
		}
		return nil
	})
	return dirs
}

// prepareToolPackageBinDir locates the requested executable inside an
// extracted tool package and normalizes its location to a directory named
// "bin", which managed toolchain discovery scans. Some archives (ninja, NASM)
// store binaries at the root or under a versioned directory instead of bin/.
func prepareToolPackageBinDir(staging, tool string) (string, error) {
	tool = strings.TrimSpace(tool)
	if tool == "" {
		return "", fmt.Errorf("missing tool name for managed package")
	}
	name := exeName(tool)
	dirs := findDirsContainingFile(staging, name)
	if len(dirs) == 0 {
		return "", fmt.Errorf("extracted package does not contain %s", name)
	}
	// Prefer an actual bin directory, otherwise use the first deterministic hit.
	chosen := dirs[0]
	for _, dir := range dirs {
		if filepath.Base(dir) == "bin" {
			chosen = dir
			break
		}
	}
	if filepath.Base(chosen) == "bin" {
		if err := makeExecutable(filepath.Join(chosen, name)); err != nil {
			return "", err
		}
		return chosen, nil
	}
	stagingAbs, err := filepath.Abs(staging)
	if err != nil {
		return "", err
	}
	chosenAbs, err := filepath.Abs(chosen)
	if err != nil {
		return "", err
	}
	if chosenAbs == stagingAbs {
		binDir := filepath.Join(stagingAbs, "bin")
		if err := os.MkdirAll(binDir, 0o755); err != nil {
			return "", err
		}
		target := filepath.Join(binDir, name)
		if err := os.Rename(filepath.Join(chosenAbs, name), target); err != nil {
			return "", err
		}
		if err := makeExecutable(target); err != nil {
			return "", err
		}
		return binDir, nil
	}
	targetDir := filepath.Join(filepath.Dir(chosenAbs), "bin")
	if _, statErr := os.Stat(targetDir); os.IsNotExist(statErr) {
		if err := os.Rename(chosenAbs, targetDir); err != nil {
			return "", err
		}
		if err := makeExecutable(filepath.Join(targetDir, name)); err != nil {
			return "", err
		}
		return targetDir, nil
	}
	if err := os.MkdirAll(targetDir, 0o755); err != nil {
		return "", err
	}
	target := filepath.Join(targetDir, name)
	if err := os.Rename(filepath.Join(chosenAbs, name), target); err != nil {
		return "", err
	}
	if err := makeExecutable(target); err != nil {
		return "", err
	}
	return targetDir, nil
}

func findAutotoolsConfigure(root string) string {
	var found string
	rootClean := filepath.Clean(root)
	_ = filepath.WalkDir(rootClean, func(path string, d os.DirEntry, err error) error {
		if err != nil || d == nil {
			return nil
		}
		rel, relErr := filepath.Rel(rootClean, path)
		if relErr == nil && rel != "." && strings.Count(rel, string(os.PathSeparator)) > 4 {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if !d.IsDir() && d.Name() == "configure" {
			if info, statErr := d.Info(); statErr == nil && info.Mode().IsRegular() {
				found = filepath.Dir(path)
				return io.EOF
			}
		}
		return nil
	})
	return found
}

func runBuildCommand(ctx context.Context, name, dir string, args ...string) error {
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.Dir = dir
	var out bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &out
	if err := cmd.Run(); err != nil {
		text := strings.TrimSpace(out.String())
		if len(text) > 4000 {
			text = text[len(text)-4000:]
		}
		return fmt.Errorf("%s %s: %w\n%s", name, strings.Join(args, " "), err, text)
	}
	return nil
}

// buildAutotoolsPackage configures, builds, and installs a pinned source
// package into prefix. Used for NASM on Linux, where the official project
// publishes source archives rather than distro-neutral binaries.
func buildAutotoolsPackage(sourceRoot, prefix string) error {
	configureDir := findAutotoolsConfigure(sourceRoot)
	if configureDir == "" {
		return fmt.Errorf("configure script not found in extracted source")
	}
	shPath, err := findToolBinary("sh")
	if err != nil {
		return fmt.Errorf("sh is required to build this package: %w", err)
	}
	makePath, err := findToolBinary("make")
	if err != nil {
		return fmt.Errorf("make is required to build this package: %w", err)
	}
	prefixAbs, err := filepath.Abs(prefix)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Minute)
	defer cancel()
	if err := runBuildCommand(ctx, shPath, configureDir, "./configure", "--prefix="+prefixAbs); err != nil {
		return err
	}
	if err := runBuildCommand(ctx, makePath, configureDir, fmt.Sprintf("-j%d", runtime.NumCPU())); err != nil {
		return err
	}
	if err := runBuildCommand(ctx, makePath, configureDir, "install"); err != nil {
		return err
	}
	return nil
}

// pathInsideRoot resolves path relative to root and rejects paths that escape
// it or equal root itself. Existing paths are symlink-resolved so a linked
// directory cannot be used to trick uninstall into deleting outside the root.
func pathInsideRoot(root, target string) (string, bool) {
	rootAbs, err := filepath.Abs(root)
	if err != nil {
		return "", false
	}
	targetAbs, err := filepath.Abs(target)
	if err != nil {
		return "", false
	}
	if resolved, err := filepath.EvalSymlinks(rootAbs); err == nil {
		rootAbs = resolved
	}
	if resolved, err := filepath.EvalSymlinks(targetAbs); err == nil {
		targetAbs = resolved
	}
	rel, err := filepath.Rel(rootAbs, targetAbs)
	if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(os.PathSeparator)) || filepath.IsAbs(rel) {
		return "", false
	}
	return targetAbs, true
}

func validateManagedCppManifest(m *CppToolchainManifest) error {
	if m == nil {
		return fmt.Errorf("missing manifest")
	}
	if strings.TrimSpace(m.InstallPath) == "" {
		return fmt.Errorf("missing install path")
	}
	root, err := cppToolchainsRoot()
	if err != nil {
		return err
	}
	if _, ok := pathInsideRoot(root, m.InstallPath); !ok {
		return fmt.Errorf("install path is outside MervCode toolchain root: %s", m.InstallPath)
	}
	if info, err := os.Stat(m.InstallPath); err != nil || !info.IsDir() {
		return fmt.Errorf("install path not found: %s", m.InstallPath)
	}
	if _, ok := pathInsideRoot(m.InstallPath, m.BinDir); !ok {
		return fmt.Errorf("bin directory is outside install path: %s", m.BinDir)
	}
	if cppPackageIsTool(&m.Package) || m.Package.Kind == "tool" {
		return validateCppToolLayout(m.Package.Tool, m.BinDir)
	}
	return validateCppToolchainLayout(m.Package.Kind, m.BinDir)
}

func (a *App) UninstallManagedCppToolchain(id string) error {
	reg := loadCppRegistry()
	var remaining []CppToolchainManifest
	var removed *CppToolchainManifest
	for _, t := range reg.Toolchains {
		if t.Package.ID == id {
			tt := t
			removed = &tt
			continue
		}
		remaining = append(remaining, t)
	}
	if removed == nil {
		return fmt.Errorf("managed C/C++ toolchain not found: %s", id)
	}
	root, err := cppToolchainsRoot()
	if err != nil {
		return err
	}
	if _, ok := pathInsideRoot(root, removed.InstallPath); !ok {
		return fmt.Errorf("refusing to remove unsafe install path: %s", removed.InstallPath)
	}
	if err := os.RemoveAll(removed.InstallPath); err != nil {
		return err
	}
	reg.Toolchains = remaining
	return saveCppRegistry(reg)
}
