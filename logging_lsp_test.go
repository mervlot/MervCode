package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"merv-code/internal/logging"

	"github.com/gorilla/websocket"
)

// LOG-04: a language server that cannot be started must leave a record in
// logs/lsp.log. Uses a temporary fake toolchain whose binary does not exist,
// so the test does not depend on gopls/typescript-language-server.
func TestLSPStartFailureIsLogged(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("MERVCODE_LOG_DIR", dir)
	t.Setenv("MERVCODE_LOG_CONSOLE", "0")
	if _, err := logging.Init(); err != nil {
		t.Fatalf("Init: %v", err)
	}

	const lang = "logtest"
	missing := "mervcode-no-such-lsp-binary-xyz"
	toolchains[lang] = &LanguageToolchain{
		ID:   lang,
		Name: "Logging test",
		LSP:  &LSPConfig{Command: missing},
	}
	defer delete(toolchains, lang)
	defer logging.Close()
	defer (&App{}).StopLSPBridge()

	app := &App{}
	url, err := app.CreateLSPSession(lang, t.TempDir())
	if err != nil {
		t.Fatalf("CreateLSPSession: %v", err)
	}

	dialer := websocket.Dialer{HandshakeTimeout: 3 * time.Second}
	conn, _, err := dialer.Dial(url, nil)
	if err == nil {
		_ = conn.Close()
		t.Fatal("expected the bridge to reject a missing server binary")
	}

	data, err := os.ReadFile(filepath.Join(dir, "lsp.log"))
	if err != nil {
		t.Fatalf("read lsp.log: %v", err)
	}
	text := string(data)
	if !strings.Contains(text, "lsp") || !strings.Contains(text, missing) {
		t.Fatalf("lsp.log missing failure detail: %q", text)
	}
}
