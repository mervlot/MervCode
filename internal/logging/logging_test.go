package logging

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestScrubRedactsSecrets(t *testing.T) {
	cases := []struct {
		in     string
		secret string
		keep   string
	}{
		{"ws://127.0.0.1:1/lsp?token=deadbeef", "deadbeef", "token=[redacted]"},
		{"Authorization: Bearer abc.def-123", "abc.def-123", "[redacted]"},
		{`{"password":"hunter2"}`, "hunter2", `"password"`},
		{"api_key=AKIA12345", "AKIA12345", "api_key=[redacted]"},
	}
	for _, c := range cases {
		got := scrub(c.in)
		if strings.Contains(got, c.secret) {
			t.Errorf("scrub(%q) = %q, secret leaked", c.in, got)
		}
		if !strings.Contains(got, "[redacted]") || !strings.Contains(got, c.keep) {
			t.Errorf("scrub(%q) = %q, want redaction keeping %q", c.in, got, c.keep)
		}
	}
}

func TestRotatingWriterRotatesAndKeepsBackups(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "test.log")

	w, err := newRotatingWriter(path, 100, 2)
	if err != nil {
		t.Fatalf("newRotatingWriter: %v", err)
	}
	defer w.Close()

	chunk := []byte(strings.Repeat("x", 60) + "\n")
	for i := 0; i < 10; i++ {
		if _, err := w.Write(chunk); err != nil {
			t.Fatalf("write %d: %v", i, err)
		}
	}

	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("read dir: %v", err)
	}
	names := map[string]bool{}
	for _, e := range entries {
		names[e.Name()] = true
	}
	if !names["test.log"] || !names["test.log.1"] || !names["test.log.2"] {
		t.Fatalf("expected test.log with .1/.2 backups, got %v", names)
	}
	for _, name := range []string{"test.log", "test.log.1", "test.log.2"} {
		info, err := os.Stat(filepath.Join(dir, name))
		if err != nil {
			t.Fatalf("stat %s: %v", name, err)
		}
		if info.Size() > 100 {
			t.Errorf("%s is %d bytes, exceeds rotation size", name, info.Size())
		}
	}
}

func TestInitCreatesDirectoryAndFiltersLevels(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "nested", "logs")
	t.Setenv("MERVCODE_LOG_DIR", dir)
	t.Setenv("MERVCODE_LOG_LEVEL", "warn")
	t.Setenv("MERVCODE_LOG_CONSOLE", "0")

	cfg, err := Init()
	if err != nil {
		t.Fatalf("Init: %v", err)
	}
	if cfg.Dir != dir {
		t.Fatalf("cfg.Dir = %q, want %q", cfg.Dir, dir)
	}

	For("unittest").Infof("this info line must be filtered")
	For("unittest").Warnf("this warn line must persist")
	Close()

	data, err := os.ReadFile(filepath.Join(dir, "unittest.log"))
	if err != nil {
		t.Fatalf("read log: %v", err)
	}
	text := string(data)
	if strings.Contains(text, "must be filtered") {
		t.Errorf("info line written despite warn level: %q", text)
	}
	if !strings.Contains(text, "this warn line must persist") {
		t.Errorf("warn line missing: %q", text)
	}
	if !strings.Contains(text, "WARN") || !strings.Contains(text, "[unittest]") {
		t.Errorf("log line lacks level/component: %q", text)
	}

	if runtime.GOOS != "windows" {
		info, err := os.Stat(filepath.Join(dir, "unittest.log"))
		if err != nil {
			t.Fatalf("stat log: %v", err)
		}
		if perm := info.Mode().Perm(); perm != 0o600 {
			t.Errorf("log file mode = %04o, want 0600", perm)
		}
	}
}

func TestProtocolDisabledByDefault(t *testing.T) {
	t.Setenv("MERVCODE_LOG_PROTOCOL", "")
	cfg := configFromEnv()
	if cfg.Protocol {
		t.Fatal("protocol tracing must be opt-in")
	}
	t.Setenv("MERVCODE_LOG_PROTOCOL", "1")
	if cfg := configFromEnv(); !cfg.Protocol {
		t.Fatal("protocol tracing should enable with MERVCODE_LOG_PROTOCOL=1")
	}
}

func TestInitHandlesUnwritableDirectory(t *testing.T) {
	dir := t.TempDir()
	notDir := filepath.Join(dir, "not-a-dir")
	if err := os.WriteFile(notDir, []byte("x"), 0o644); err != nil {
		t.Fatalf("write sentinel: %v", err)
	}
	t.Setenv("MERVCODE_LOG_DIR", notDir)
	t.Setenv("MERVCODE_LOG_CONSOLE", "0")

	if _, err := Init(); err == nil {
		t.Fatal("expected Init to report an error for an unwritable directory")
	}

	// Logging must remain safe: no panic, messages are simply dropped.
	For("safety").Errorf("this must not panic token=secret")
	Close()
}
