package main

import (
	"bufio"
	"context"
	"encoding/base64"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"merv-code/internal/logging"
	"merv-code/types"

	"github.com/fsnotify/fsnotify"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// maxLogContent caps how much of a document's text is echoed into the
// console log; anything beyond it is summarized as a byte count so huge
// files can't flood the log.
const maxLogContent = 4000

// logContent renders a document (or any text payload) for the console log,
// truncating the middle of very long documents while keeping the head so
// the actual content Monaco sent is visible.
func logContent(label, content string) {
	if len(content) <= maxLogContent {
		log.Printf("%s (%d bytes): %q", label, len(content), content)
		return
	}
	log.Printf("%s (%d bytes, showing first %d): %q...", label, len(content), maxLogContent, content[:maxLogContent])
}

type App struct {
	ctx           context.Context
	close         closeGuard
	watcher       *fsnotify.Watcher
	watcherCtx    context.Context
	watcherCancel context.CancelFunc
	watcherMu     sync.Mutex
	currentRoot   string
}

func NewApp() *App {
	return &App{}
}

func (a *App) Startup(ctx context.Context) {
	a.ctx = ctx
	logging.For("application").Infof("startup: Wails context ready")
	a.StartAndroidMonitor()
}

// StartWatcher sets up a recursive file watcher on the targeted workspace path
func (a *App) StartWatcher(rootPath string) error {
	a.watcherMu.Lock()
	defer a.watcherMu.Unlock()

	// Stop any existing watchers first
	a.stopWatcherInternal()

	watcher, err := fsnotify.NewWatcher()
	if err != nil {
		return err
	}
	a.watcher = watcher
	a.currentRoot = rootPath
	a.watcherCtx, a.watcherCancel = context.WithCancel(a.ctx)

	// Recursively collect directories and register them
	err = filepath.Walk(rootPath, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return nil // Skip items with access noise instead of crashing
		}
		if info.IsDir() && shouldWatchWorkspaceDir(path) {
			_ = watcher.Add(path)
			return nil
		}
		if info.IsDir() {
			return filepath.SkipDir
		}
		return nil
	})
	if err != nil {
		watcher.Close()
		return err
	}

	// Background listener thread loop
	go func() {
		var (
			timerMu sync.Mutex
			timer   *time.Timer
		)

		for {
			select {
			case <-a.watcherCtx.Done():
				watcher.Close()
				return
			case event, ok := <-watcher.Events:
				if !ok {
					return
				}

				// Skip standard noisy permission-only modifications or temp files
				if event.Has(fsnotify.Chmod) || strings.HasSuffix(event.Name, "~") {
					continue
				}

				// If a new directory layout pops up, subscribe recursively automatically
				if event.Has(fsnotify.Create) {
					if info, err := os.Stat(event.Name); err == nil && info.IsDir() {
						_ = addWorkspaceWatchDir(watcher, event.Name)
					}
				}

				// Debounce successive filesystem operations to prevent UI thread flooding
				timerMu.Lock()
				if timer != nil {
					timer.Stop()
				}
				timer = time.AfterFunc(200*time.Millisecond, func() {
					runtime.EventsEmit(a.ctx, "workspace-changed", map[string]string{
						"type": event.Op.String(),
						"path": event.Name,
					})
				})
				timerMu.Unlock()

			case <-watcher.Errors:
				// Recover silently from system signal errors
			}
		}
	}()

	return nil
}

func shouldWatchWorkspaceDir(path string) bool {
	name := strings.ToLower(filepath.Base(path))
	switch name {
	case ".git",
		// MervCode's own per-project state. SaveProjectWorkspaceState writes
		// here on every persistence tick; watching it fed those writes back
		// to ExplorerPanel as workspace-changed events, which triggered a
		// full directory refresh each time.
		".mervcode",
		// Application logs (logs/<component>.log) are appended continuously
		// while MervCode runs. When the repo itself is the open workspace,
		// watching this directory produced a near-constant refresh stream.
		"logs",
		"node_modules",
		"dist",
		"build",
		"target",
		".gradle",
		".idea",
		".kotlin",
		"wailsjs":
		return false
	default:
		return true
	}
}

func addWorkspaceWatchDir(watcher *fsnotify.Watcher, root string) error {
	return filepath.Walk(root, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return nil
		}
		if !info.IsDir() {
			return nil
		}
		if !shouldWatchWorkspaceDir(path) {
			return filepath.SkipDir
		}
		return watcher.Add(path)
	})
}

func (a *App) FolderDialog() (string, error) {
	log.Printf("[backend] FolderDialog() -> open dialog")
	dir, err := runtime.OpenDirectoryDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "Select a folder",
	})
	if err != nil {
		log.Printf("[backend] FolderDialog() failed: %v", err)
	}
	if dir != "" {
		log.Printf("[backend] FolderDialog() -> %q", dir)
	}
	return dir, err
}

// FileDialog opens a file picker filtered by an optional semicolon-separated
// pattern list (e.g. "*.apk;*.aab"). It returns "" when the user cancels.
func (a *App) FileDialog(title, pattern string) (string, error) {
	filters := []runtime.FileFilter{}
	if strings.TrimSpace(pattern) != "" {
		filters = append(filters, runtime.FileFilter{
			DisplayName: title,
			Pattern:     pattern,
		})
	}
	path, err := runtime.OpenFileDialog(a.ctx, runtime.OpenDialogOptions{
		Title:   title,
		Filters: filters,
	})
	if err != nil {
		log.Printf("[backend] FileDialog(%q) failed: %v", title, err)
	}
	return path, err
}

// SaveFileDialog opens a save picker. The returned path may not exist yet.
func (a *App) SaveFileDialog(title, defaultFilename string) (string, error) {
	path, err := runtime.SaveFileDialog(a.ctx, runtime.SaveDialogOptions{
		Title:                title,
		DefaultFilename:      defaultFilename,
		CanCreateDirectories: true,
	})
	if err != nil {
		log.Printf("[backend] SaveFileDialog(%q) failed: %v", title, err)
	}
	return path, err
}

func (a *App) ReadDir(path string) ([]types.FileItem, error) {
	log.Printf("[backend] ReadDir(path=%q)", path)
	entries, err := os.ReadDir(path)
	if err != nil {
		log.Printf("[backend] ReadDir(%q) failed: %v", path, err)
		return nil, err
	}

	var items []types.FileItem
	for _, entry := range entries {
		fullPath := filepath.Join(path, entry.Name())
		items = append(items, types.FileItem{
			Name:  entry.Name(),
			Path:  fullPath,
			IsDir: entry.IsDir(),
		})
	}
	log.Printf("[backend] ReadDir(%q) -> %d entries", path, len(items))
	return items, nil
}

func (a *App) Greet(name string) string {
	return fmt.Sprintf("Hello %s 😎", name)
}

func (a *App) ReadFile(path string) (string, error) {
	log.Printf("[backend] ReadFile(path=%q)", path)
	data, err := os.ReadFile(path)
	if err != nil {
		log.Printf("[backend] ReadFile(%q) failed: %v", path, err)
		return "", err
	}
	logContent(fmt.Sprintf("[backend] ReadFile(%q) -> ok", path), string(data))
	return string(data), nil
}

// LogFrontend records a frontend error/warning through the centralized
// logging system. Values are sanitized and length-bounded by the logger.
func (a *App) LogFrontend(level, component, message, detail string) {
	lvl := logging.ParseLevel(level)
	comp := safeLogComponent(component)
	l := logging.For(comp)
	if detail != "" {
		l.Logf(lvl, "%s\n%s", message, detail)
		return
	}
	l.Logf(lvl, "%s", message)
}

// safeLogComponent keeps component names filesystem-safe (they become
// log file names) and prevents path traversal from frontend input.
func safeLogComponent(v string) string {
	v = strings.ToLower(strings.TrimSpace(v))
	var b strings.Builder
	for _, r := range v {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			b.WriteRune(r)
		}
	}
	out := b.String()
	if out == "" {
		return "frontend"
	}
	if len(out) > 32 {
		out = out[:32]
	}
	return out
}

func (a *App) Quit() {
	log.Printf("[backend] Quit()")
	runtime.Quit(a.ctx)
}

func (a *App) CreateFile(path string) error {
	log.Printf("[backend] CreateFile(path=%q)", path)
	f, err := os.Create(path)
	if err != nil {
		log.Printf("[backend] CreateFile(%q) failed: %v", path, err)
		return err
	}
	log.Printf("[backend] CreateFile(%q) -> ok", path)
	return f.Close()
}

func (a *App) CreateFolder(path string) error {
	log.Printf("[backend] CreateFolder(path=%q)", path)
	err := os.MkdirAll(path, 0o755)
	if err == nil {
		log.Printf("[backend] CreateFolder(%q) -> ok", path)
	} else {
		log.Printf("[backend] CreateFolder(%q) failed: %v", path, err)
	}
	return err
}

func (a *App) DeletePath(path string) error {
	log.Printf("[backend] DeletePath(path=%q)", path)
	err := os.RemoveAll(path)
	if err == nil {
		log.Printf("[backend] DeletePath(%q) -> ok", path)
	} else {
		log.Printf("[backend] DeletePath(%q) failed: %v", path, err)
	}
	return err
}

func (a *App) RenamePath(oldPath, newPath string) error {
	log.Printf("[backend] RenamePath(old=%q new=%q)", oldPath, newPath)
	err := a.Rename(oldPath, newPath)
	if err == nil {
		log.Printf("[backend] RenamePath(%q -> %q) ok", oldPath, newPath)
	} else {
		log.Printf("[backend] RenamePath(%q -> %q) failed: %v", oldPath, newPath, err)
	}
	return err
}

func (a *App) Delete(path string) error {
	log.Printf("[backend] Delete(path=%q)", path)
	err := os.RemoveAll(path)
	if err == nil {
		log.Printf("[backend] Delete(%q) -> ok", path)
	} else {
		log.Printf("[backend] Delete(%q) failed: %v", path, err)
	}
	return err
}

func (a *App) Rename(oldPath, newPath string) error {
	err := os.Rename(oldPath, newPath)
	if err == nil {
		return nil
	}

	info, err := os.Stat(oldPath)
	if err != nil {
		return err
	}

	if info.IsDir() {
		return moveDir(oldPath, newPath)
	}
	return moveFile(oldPath, newPath)
}

func moveFile(source, dest string) error {
	srcFile, err := os.Open(source)
	if err != nil {
		return err
	}
	defer srcFile.Close()

	if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
		return err
	}

	destFile, err := os.Create(dest)
	if err != nil {
		return err
	}
	defer destFile.Close()

	if _, err = io.Copy(destFile, srcFile); err != nil {
		return err
	}

	_ = destFile.Sync()
	srcFile.Close()
	destFile.Close()

	return os.Remove(source)
}

func moveDir(source, dest string) error {
	err := filepath.Walk(source, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}

		rel, err := filepath.Rel(source, path)
		if err != nil {
			return err
		}
		targetPath := filepath.Join(dest, rel)

		if info.IsDir() {
			return os.MkdirAll(targetPath, 0o755)
		}
		return moveFile(path, targetPath)
	})
	if err != nil {
		return err
	}

	return os.RemoveAll(source)
}

func (a *App) StopWatcher() {
	a.watcherMu.Lock()
	defer a.watcherMu.Unlock()
	a.stopWatcherInternal()
}

func (a *App) stopWatcherInternal() {
	if a.watcherCancel != nil {
		a.watcherCancel()
		a.watcherCancel = nil
	}
	if a.watcher != nil {
		_ = a.watcher.Close()
		a.watcher = nil
	}
	a.currentRoot = ""
}

func (a *App) WriteFile(path string, content string) error {
	// 0644 gives read/write permissions to the owner, and read permissions to everyone else
	logContent(fmt.Sprintf("[backend] WriteFile(path=%q)", path), content)
	err := os.WriteFile(path, []byte(content), 0o644)
	if err == nil {
		log.Printf("[backend] WriteFile(%q) -> ok (%d bytes)", path, len(content))
	} else {
		log.Printf("[backend] WriteFile(%q) failed: %v", path, err)
	}
	return err
}

func (a *App) ReadFileBytes(path string) ([]byte, error) {
	log.Printf("[backend] ReadFileBytes(path=%q)", path)
	data, err := os.ReadFile(path)
	if err == nil {
		log.Printf("[backend] ReadFileBytes(%q) -> ok (%d bytes)", path, len(data))
	} else {
		log.Printf("[backend] ReadFileBytes(%q) failed: %v", path, err)
	}
	return data, err
}

func (a *App) ReadImageFile(path string) (string, error) {
	log.Printf("[backend] ReadImageFile(path=%q)", path)
	bytes, err := os.ReadFile(path)
	if err != nil {
		log.Printf("[backend] ReadImageFile(%q) failed: %v", path, err)
		return "", err
	}
	log.Printf("[backend] ReadImageFile(%q) -> ok (%d bytes -> base64)", path, len(bytes))
	// Safely encode direct binary bytes to base64 string
	return base64.StdEncoding.EncodeToString(bytes), nil
}

// InspectAndReadFile analyzes a file and safely prepares it for frontend consumption
func (a *App) InspectAndReadFile(path string) (*types.FileResponse, error) {
	log.Printf("[backend] InspectAndReadFile(path=%q)", path)
	file, err := os.Open(path)
	if err != nil {
		log.Printf("[backend] InspectAndReadFile(%q) failed to open: %v", path, err)
		return nil, err
	}
	defer file.Close()

	// 1. Read first 512 bytes for MIME header sniffing
	buffer := make([]byte, 512)
	n, err := file.Read(buffer)
	if err != nil && n == 0 {
		// Completely empty files default directly to the text editor
		log.Printf("[backend] InspectAndReadFile(%q) -> empty file, category=editor", path)
		return &types.FileResponse{Category: "editor", Content: ""}, nil
	}

	mimeType := http.DetectContentType(buffer[:n])
	ext := strings.ToLower(filepath.Ext(path))

	var category string

	// 2. Classify the file using both headers and standard extensions
	switch {
	case strings.HasPrefix(mimeType, "image/") || ext == ".svg" || ext == ".ico" || ext == ".webp":
		category = "image"
	case strings.HasPrefix(mimeType, "video/"):
		category = "video"
	case strings.HasPrefix(mimeType, "audio/"):
		category = "audio"
	case mimeType == "application/pdf" || ext == ".pdf":
		category = "pdf"
	case ext == ".csv" || ext == ".tsv" || ext == ".xlsx" || ext == ".xls":
		category = "spreadsheet"
	default:
		// Fallback structural check to safeguard text decoding
		isBinary := false
		for i := 0; i < n; i++ {
			if buffer[i] == 0x00 {
				isBinary = true
				break
			}
		}
		if !isBinary && utf8.Valid(buffer[:n]) {
			category = "editor"
		} else {
			category = "binary"
		}
	}
	log.Printf("[backend] InspectAndReadFile(%q) -> mime=%q ext=%q category=%s", path, mimeType, ext, category)

	// 3. Package the payload securely based on the determined viewer category
	if category == "editor" || category == "spreadsheet" {
		// Read the entire file as a normal text layout
		fullBytes, err := os.ReadFile(path)
		if err != nil {
			log.Printf("[backend] InspectAndReadFile(%q) failed reading content: %v", path, err)
			return nil, err
		}
		logContent(fmt.Sprintf("[backend] InspectAndReadFile(%q) -> ok (category=%s)", path, category), string(fullBytes))
		return &types.FileResponse{
			Category: category,
			Content:  string(fullBytes),
		}, nil
	}

	// Binary files are never displayed, so skip reading (let alone
	// base64-encoding) their content entirely — for a large binary (a
	// compiled executable, an archive, etc.) doing that unconditionally
	// was slow and pointless, and looked like the app was "stuck loading"
	// a file it was actually just about to refuse to show.
	if category == "binary" {
		log.Printf("[backend] InspectAndReadFile(%q) -> binary, content omitted", path)
		return &types.FileResponse{Category: category, Content: ""}, nil
	}

	// For media canvases (images, videos, audio, or PDFs), encode the full file to base64
	fullBytes, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}

	// Normalize standard MIME types for file extensions that http.DetectContentType might overlook
	finalMime := mimeType
	switch ext {
	case ".svg":
		finalMime = "image/svg+xml"
	case ".pdf":
		finalMime = "application/pdf"
	}

	base64Str := base64.StdEncoding.EncodeToString(fullBytes)
	dataURL := fmt.Sprintf("data:%s;base64,%s", finalMime, base64Str)

	return &types.FileResponse{
		Category: category,
		Content:  dataURL,
	}, nil
}

// ============================================================
// SEARCH — workspace-wide text search, powers the Search sidebar panel
// ============================================================

const (
	maxSearchResults = 300
	maxSearchFileMB  = 4
)

var skippedSearchDirs = map[string]bool{
	".git":         true,
	"node_modules": true,
	"dist":         true,
	"build":        true,
	".next":        true,
	"vendor":       true,
}

// SearchInWorkspace walks rootPath and returns line-level matches for query.
// It skips common noisy/large directories and binary files, and stops early
// once maxSearchResults is reached so a huge repo can't hang the UI.
func (a *App) SearchInWorkspace(rootPath string, query string) ([]types.SearchMatch, error) {
	if strings.TrimSpace(query) == "" {
		return []types.SearchMatch{}, nil
	}

	lowerQuery := strings.ToLower(query)
	var results []types.SearchMatch

	err := filepath.Walk(rootPath, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return nil // skip unreadable entries instead of aborting the whole search
		}
		if len(results) >= maxSearchResults {
			return filepath.SkipAll
		}
		if info.IsDir() {
			if skippedSearchDirs[info.Name()] {
				return filepath.SkipDir
			}
			return nil
		}
		if info.Size() > maxSearchFileMB*1024*1024 {
			return nil
		}

		f, err := os.Open(path)
		if err != nil {
			return nil
		}
		defer f.Close()

		// Quick binary sniff on the first chunk before scanning the whole file
		head := make([]byte, 512)
		n, _ := f.Read(head)
		for i := 0; i < n; i++ {
			if head[i] == 0x00 {
				return nil
			}
		}
		_, _ = f.Seek(0, io.SeekStart)

		scanner := bufio.NewScanner(f)
		scanner.Buffer(make([]byte, 64*1024), 1024*1024)
		lineNum := 0
		for scanner.Scan() {
			lineNum++
			line := scanner.Text()
			idx := strings.Index(strings.ToLower(line), lowerQuery)
			if idx >= 0 {
				preview := strings.TrimSpace(line)
				if len(preview) > 200 {
					preview = preview[:200] + "…"
				}
				results = append(results, types.SearchMatch{
					Path:    path,
					Line:    lineNum,
					Column:  idx + 1,
					Preview: preview,
				})
				if len(results) >= maxSearchResults {
					return filepath.SkipAll
				}
			}
		}
		_ = scanner.Err()
		return nil
	})
	if err != nil {
		return results, err
	}
	return results, nil
}

// ============================================================
// SOURCE CONTROL — thin wrapper around the system `git` binary
// ============================================================

// GitStatus reports repo status for rootPath using `git status --porcelain`.
// If git isn't installed or rootPath isn't a repo, IsRepo is simply false —
// this never returns an error for that case so the panel can render a clean
// "not a repo" state instead of an error screen.
func (a *App) GitStatus(rootPath string) (*types.GitStatusResult, error) {
	result := &types.GitStatusResult{IsRepo: false, Files: []types.GitFileStatus{}}

	if _, err := exec.LookPath("git"); err != nil {
		return result, nil
	}

	if _, err := runWithTimeout(nil, gitProbeTimeout, "git", "-C", rootPath, "rev-parse", "--is-inside-work-tree"); err != nil {
		return result, nil
	}
	result.IsRepo = true

	branchOut, err := runWithTimeout(nil, gitProbeTimeout, "git", "-C", rootPath, "branch", "--show-current")
	if err == nil {
		result.Branch = strings.TrimSpace(string(branchOut))
	}

	statusOut, err := runWithTimeout(nil, gitProbeTimeout, "git", "-C", rootPath, "status", "--porcelain")
	if err != nil {
		return result, nil
	}

	lines := strings.Split(string(statusOut), "\n")
	for _, line := range lines {
		if strings.TrimSpace(line) == "" || len(line) < 4 {
			continue
		}
		status := strings.TrimSpace(line[:2])
		rel := strings.TrimSpace(line[3:])
		result.Files = append(result.Files, types.GitFileStatus{
			Path:   filepath.Join(rootPath, rel),
			Rel:    rel,
			Status: status,
		})
	}

	return result, nil
}

// ============================================================
// SETTINGS — Toggle full settings mode
// ============================================================

func (a *App) OpenSettingsWindow() error {
	if a.ctx != nil {
		runtime.EventsEmit(a.ctx, "mervcode:toggleSettings", true)
	}
	return nil
}

// ============================================================
// LSP — Language Server Protocol proxy
// ============================================================

// func (a *App) LSPOpenFile(lang, path, content string) error {
// 	return a.lspOpenFile(lang, path, content)
// }

// func (a *App) LSPChangeFile(lang, path, content string, version int) error {
// 	return a.lspChangeFile(lang, path, content, version)
// }

// func (a *App) LSPCloseFile(lang, path string) error {
// 	return a.lspCloseFile(lang, path)
// }

// func (a *App) LSPHover(lang, path string, line, col int) (*types.LSPHoverResult, error) {
// 	return a.lspHover(lang, path, line, col)
// }

// func (a *App) LSPCompletion(lang, path string, line, col int) ([]types.LSPCompletionItem, error) {
// 	return a.lspCompletion(lang, path, line, col)
// }

// func (a *App) LSPDefinition(lang, path string, line, col int) (*types.LSPLocation, error) {
// 	return a.lspDefinition(lang, path, line, col)
// }

// func (a *App) LSPReferences(lang, path string, line, col int) ([]types.LSPLocation, error) {
// 	return a.lspReferences(lang, path, line, col)
// }
