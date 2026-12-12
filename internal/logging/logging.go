// Package logging provides MervCode's centralized, rotating file logging.
//
// It is dependency-free (standard library only) and has two entry points:
//
//   - Init installs the rotating backend log and redirects the standard
//     library logger to it, so existing log.Printf calls are persisted.
//   - For(component) returns a structured logger that writes to
//     logs/<component>.log with timestamps, levels and the component name.
//
// Logging failures never abort the application: if the log directory can't be
// created or written, Init reports the error and the app keeps running with
// console logging only.
package logging

import (
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"runtime/debug"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Level is a log severity.
type Level int

const (
	Debug Level = iota
	Info
	Warn
	Error
)

func (l Level) String() string {
	switch l {
	case Debug:
		return "DEBUG"
	case Warn:
		return "WARN"
	case Error:
		return "ERROR"
	default:
		return "INFO"
	}
}

// ParseLevel accepts debug/info/warn/error (case-insensitive).
func ParseLevel(s string) Level {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "debug":
		return Debug
	case "warn", "warning":
		return Warn
	case "error":
		return Error
	default:
		return Info
	}
}

// Config controls where and how logs are written.
type Config struct {
	Dir      string
	Level    Level
	MaxBytes int64
	Backups  int
	Console  bool
	Protocol bool
}

const (
	defaultMaxBytes = 5 << 20 // 5 MiB per file
	defaultBackups  = 3
	maxLineBytes    = 8 << 10 // 8 KiB per line
)

var (
	mu  sync.Mutex
	cfg = Config{Level: Info, MaxBytes: defaultMaxBytes, Backups: defaultBackups, Console: true}
	// Logging stays disabled until Init resolves a directory, so package
	// loggers used in tests or early startup never create stray files in the
	// working directory.
	disabled = true
	writers  = map[string]*rotatingWriter{}
	loggers  = map[string]*Logger{}
)

// Init resolves the log directory, opens the backend log and redirects the
// standard library logger to it. It returns the effective config.
func Init() (Config, error) {
	c := configFromEnv()

	dir, err := resolveDir(c.Dir)
	if err != nil {
		disable()
		return c, err
	}
	c.Dir = dir

	if err := os.MkdirAll(dir, 0o700); err != nil {
		disable()
		return c, fmt.Errorf("logging: create %s: %w", dir, err)
	}

	mu.Lock()
	cfg = c
	disabled = false
	mu.Unlock()

	w, err := writerFor("backend")
	if err != nil {
		disable()
		return c, fmt.Errorf("logging: open backend log: %w", err)
	}

	log.SetFlags(log.LstdFlags | log.Lmicroseconds)
	stdWriters := []io.Writer{w}
	if c.Console {
		stdWriters = append(stdWriters, os.Stderr)
	}
	log.SetOutput(io.MultiWriter(stdWriters...))

	return c, nil
}

// Close flushes and closes all open log files. Safe to call multiple times.
func Close() {
	mu.Lock()
	ws := make([]*rotatingWriter, 0, len(writers))
	for name, w := range writers {
		ws = append(ws, w)
		delete(writers, name)
	}
	disabled = true
	mu.Unlock()

	for _, w := range ws {
		_ = w.Close()
	}
	log.SetOutput(os.Stderr)
}

// Dir returns the resolved log directory ("" when logging is disabled).
func Dir() string {
	mu.Lock()
	defer mu.Unlock()
	return cfg.Dir
}

// ProtocolEnabled reports whether verbose LSP protocol tracing is enabled.
func ProtocolEnabled() bool {
	mu.Lock()
	defer mu.Unlock()
	return cfg.Protocol
}

// Logger is a component-scoped structured logger.
type Logger struct {
	component string
}

// For returns a logger that writes to logs/<component>.log.
func For(component string) *Logger {
	mu.Lock()
	defer mu.Unlock()
	if l, ok := loggers[component]; ok {
		return l
	}
	l := &Logger{component: component}
	loggers[component] = l
	return l
}

func (l *Logger) Debugf(format string, args ...any) { l.Logf(Debug, format, args...) }
func (l *Logger) Infof(format string, args ...any)  { l.Logf(Info, format, args...) }
func (l *Logger) Warnf(format string, args ...any)  { l.Logf(Warn, format, args...) }
func (l *Logger) Errorf(format string, args ...any) { l.Logf(Error, format, args...) }

// Logf writes at an explicit severity.
func (l *Logger) Logf(level Level, format string, args ...any) {
	mu.Lock()
	c := cfg
	isDisabled := disabled
	mu.Unlock()

	if level < c.Level {
		return
	}

	line := fmt.Sprintf("%s %-5s [%s] %s\n",
		time.Now().Format("2006-01-02T15:04:05.000Z07:00"),
		level.String(),
		l.component,
		fmt.Sprintf(format, args...),
	)
	line = scrub(line)

	if !isDisabled {
		if w, err := writerFor(l.component); err == nil {
			_, _ = w.Write([]byte(line))
		}
	}
	if c.Console && level >= Warn {
		fmt.Fprint(os.Stderr, line)
	}
}

// Recover logs a panic with its stack to crash.log and the backend log.
// Use with defer in goroutines: defer logging.Recover("lsp-server").
func Recover(component string) {
	r := recover()
	if r == nil {
		return
	}
	msg := fmt.Sprintf("panic in %s: %v\n%s", component, r, debug.Stack())
	For("crash").Errorf("%s", msg)
	log.Printf("[crash] panic in %s: %v", component, r)
}

func writerFor(name string) (*rotatingWriter, error) {
	mu.Lock()
	defer mu.Unlock()

	if disabled {
		return nil, os.ErrClosed
	}
	if w, ok := writers[name]; ok {
		return w, nil
	}
	w, err := newRotatingWriter(filepath.Join(cfg.Dir, name+".log"), cfg.MaxBytes, cfg.Backups)
	if err != nil {
		return nil, err
	}
	writers[name] = w
	return w, nil
}

func disable() {
	mu.Lock()
	disabled = true
	mu.Unlock()
}

func configFromEnv() Config {
	c := Config{
		Level:    Info,
		MaxBytes: defaultMaxBytes,
		Backups:  defaultBackups,
		Console:  true,
	}
	if v := os.Getenv("MERVCODE_LOG_DIR"); v != "" {
		c.Dir = v
	}
	if v := os.Getenv("MERVCODE_LOG_LEVEL"); v != "" {
		c.Level = ParseLevel(v)
	}
	if v := os.Getenv("MERVCODE_LOG_MAX_MB"); v != "" {
		if n, err := strconv.ParseInt(v, 10, 64); err == nil && n > 0 {
			c.MaxBytes = n << 20
		}
	}
	if v := os.Getenv("MERVCODE_LOG_BACKUPS"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n >= 0 {
			c.Backups = n
		}
	}
	if v := os.Getenv("MERVCODE_LOG_CONSOLE"); v != "" {
		c.Console = !(v == "0" || strings.EqualFold(v, "false") || strings.EqualFold(v, "off"))
	}
	if v := os.Getenv("MERVCODE_LOG_PROTOCOL"); v != "" {
		c.Protocol = !(v == "0" || strings.EqualFold(v, "false") || strings.EqualFold(v, "off"))
	}
	return c
}

// resolveDir picks the first writable candidate: explicit override, the
// repository/working-directory logs folder, the user config dir, then temp.
func resolveDir(explicit string) (string, error) {
	if explicit != "" {
		return explicit, nil
	}
	candidates := []string{}
	if wd, err := os.Getwd(); err == nil && wd != "" {
		candidates = append(candidates, filepath.Join(wd, "logs"))
	}
	if cfgDir, err := os.UserConfigDir(); err == nil && cfgDir != "" {
		candidates = append(candidates, filepath.Join(cfgDir, "MervCode", "logs"))
	}
	candidates = append(candidates, filepath.Join(os.TempDir(), "mervcode-logs"))

	for _, dir := range candidates {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			continue
		}
		if writable(dir) {
			return dir, nil
		}
	}
	return "", fmt.Errorf("logging: no writable directory among %v", candidates)
}

func writable(dir string) bool {
	f, err := os.CreateTemp(dir, ".write-test-*")
	if err != nil {
		return false
	}
	name := f.Name()
	_ = f.Close()
	_ = os.Remove(name)
	return true
}

// scrub redacts common secret shapes and bounds line length.
var (
	reToken   = regexp.MustCompile(`(?i)(token=)[A-Za-z0-9._~+/=-]+`)
	reBearer  = regexp.MustCompile(`(?i)(authorization\s*:\s*bearer\s+)[A-Za-z0-9._~+/=-]+`)
	rePair    = regexp.MustCompile(`(?i)("?(?:password|passwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token)"?\s*[:=]\s*)("[^"]*"|[^\s,}]+)`)
	reAnsiLen = regexp.MustCompile(`\x1b\[[0-9;]*m`)
)

func scrub(s string) string {
	s = reBearer.ReplaceAllString(s, "${1}[redacted]")
	s = rePair.ReplaceAllString(s, "${1}[redacted]")
	s = reToken.ReplaceAllString(s, "${1}[redacted]")
	s = reAnsiLen.ReplaceAllString(s, "")
	if len(s) > maxLineBytes {
		s = s[:maxLineBytes] + "...[truncated]\n"
	}
	return s
}

// rotatingWriter is an append-only file writer that rotates by size.
type rotatingWriter struct {
	mu      sync.Mutex
	path    string
	max     int64
	backups int
	file    *os.File
	size    int64
}

func newRotatingWriter(path string, max int64, backups int) (*rotatingWriter, error) {
	if max <= 0 {
		max = defaultMaxBytes
	}
	if backups < 0 {
		backups = 0
	}
	w := &rotatingWriter{path: path, max: max, backups: backups}
	if err := w.open(); err != nil {
		return nil, err
	}
	return w, nil
}

func (w *rotatingWriter) open() error {
	f, err := os.OpenFile(w.path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return err
	}
	info, err := f.Stat()
	if err != nil {
		_ = f.Close()
		return err
	}
	w.file = f
	w.size = info.Size()
	return nil
}

func (w *rotatingWriter) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()

	if w.file == nil {
		return 0, os.ErrClosed
	}
	if w.size > 0 && w.size+int64(len(p)) > w.max {
		w.rotateLocked()
	}
	n, err := w.file.Write(p)
	w.size += int64(n)
	return n, err
}

func (w *rotatingWriter) rotateLocked() {
	_ = w.file.Close()
	w.file = nil
	w.size = 0

	// Shift backups: .1 -> .2, ..., keep at most w.backups files.
	if w.backups > 0 {
		for i := w.backups - 1; i >= 1; i-- {
			_ = os.Rename(fmt.Sprintf("%s.%d", w.path, i), fmt.Sprintf("%s.%d", w.path, i+1))
		}
		_ = os.Rename(w.path, w.path+".1")
	} else {
		_ = os.Remove(w.path)
	}

	// Re-open; if this fails the writer stays closed and writes are dropped.
	if err := w.open(); err == nil {
		_ = os.Chmod(w.path, 0o600)
	}
}

func (w *rotatingWriter) Close() error {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.file == nil {
		return nil
	}
	err := w.file.Close()
	w.file = nil
	return err
}
