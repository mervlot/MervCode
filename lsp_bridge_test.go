package main

import (
	"bufio"
	"encoding/hex"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func lspFrame(body string) string {
	return fmt.Sprintf("Content-Length: %d\r\n\r\n%s", len(body), body)
}

func TestReadLSPFrameParsesMessage(t *testing.T) {
	in := bufio.NewReader(strings.NewReader(lspFrame(`{"jsonrpc":"2.0","id":1}`)))
	msg, err := readLSPFrame(in)
	if err != nil {
		t.Fatalf("readLSPFrame: %v", err)
	}
	if string(msg) != `{"jsonrpc":"2.0","id":1}` {
		t.Fatalf("got %s", msg)
	}
}

func TestReadLSPFrameMissingContentLength(t *testing.T) {
	in := bufio.NewReader(strings.NewReader("\r\n"))
	if _, err := readLSPFrame(in); err == nil {
		t.Fatal("expected error for missing Content-Length")
	}
}

func TestReadLSPFrameInvalidContentLength(t *testing.T) {
	in := bufio.NewReader(strings.NewReader("Content-Length: abc\r\n\r\n"))
	if _, err := readLSPFrame(in); err == nil {
		t.Fatal("expected error for non-numeric Content-Length")
	}
}

func TestReadLSPFrameTruncatedBody(t *testing.T) {
	in := bufio.NewReader(strings.NewReader("Content-Length: 10\r\n\r\n{}"))
	if _, err := readLSPFrame(in); err == nil {
		t.Fatal("expected error for truncated body")
	}
}

func TestReadLSPFrameRejectsOversizedMessage(t *testing.T) {
	in := bufio.NewReader(strings.NewReader("Content-Length: 33554433\r\n\r\n"))
	if _, err := readLSPFrame(in); err == nil {
		t.Fatal("expected error for oversized message")
	}
}

func TestRandomTokenIsUniqueHex32(t *testing.T) {
	seen := map[string]bool{}
	for i := 0; i < 2; i++ {
		tok, err := randomToken()
		if err != nil {
			t.Fatalf("randomToken: %v", err)
		}
		if len(tok) != 32 {
			t.Fatalf("token length = %d, want 32", len(tok))
		}
		if _, err := hex.DecodeString(tok); err != nil {
			t.Fatalf("token not hex: %v", err)
		}
		if seen[tok] {
			t.Fatalf("duplicate token %s", tok)
		}
		seen[tok] = true
	}
}

func TestSummarizeJSONRPCPayloadTruncatesText(t *testing.T) {
	v := map[string]any{
		"params": map[string]any{"text": strings.Repeat("x", 500)},
	}
	out := summarizeJSONRPCPayload(v)
	if !strings.Contains(out, "...") {
		t.Fatalf("expected truncated output, got %s", out)
	}
	if strings.Contains(out, strings.Repeat("x", 500)) {
		t.Fatal("full 500-char text leaked into log output")
	}
}

func TestCreateLSPSessionRejectsUnknownLanguage(t *testing.T) {
	app := NewApp()
	_, err := app.CreateLSPSession("cobol", t.TempDir())
	if err == nil {
		t.Fatal("expected error for unregistered language")
	}
}

func TestCreateLSPSessionRejectsMissingRoot(t *testing.T) {
	app := NewApp()
	missing := filepath.Join(t.TempDir(), "missing")
	_, err := app.CreateLSPSession("go", missing)
	if err == nil {
		t.Fatal("expected error for missing root")
	}
}

func TestCreateLSPSessionMintsTokenAndURL(t *testing.T) {
	app := NewApp()
	// Do not call Startup here: this test never opens the WebSocket, and a
	// non-Wails context would be stored on the bridge and later passed to
	// EventsEmit by background goroutines, which terminates the test binary.
	root := t.TempDir()

	url, err := app.CreateLSPSession("go", root)
	if err != nil {
		t.Fatalf("CreateLSPSession: %v", err)
	}
	if !strings.HasPrefix(url, "ws://") {
		t.Fatalf("unexpected url %q", url)
	}
	if !strings.Contains(url, "/lsp?token=") {
		t.Fatalf("url missing token query: %q", url)
	}
	token := strings.TrimPrefix(url, "ws://")
	token = strings.Split(token, "/lsp?token=")[1]
	if len(token) != 32 {
		t.Fatalf("token length = %d, want 32", len(token))
	}
}

func TestHandleLSPWebSocketRejectsInvalidToken(t *testing.T) {
	app := NewApp()
	req := httptest.NewRequest("GET", "/lsp?token=bogus", nil)
	rec := httptest.NewRecorder()
	app.handleLSPWebSocket(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d, want 401", rec.Code)
	}
}

func TestStopDuplicateLSPServersLockedCancelsPrevious(t *testing.T) {
	bridge.mu.Lock()
	defer bridge.mu.Unlock()
	bridge.running = map[string]*LSPServerInfo{}
	cancelled := false
	bridge.running["old"] = &LSPServerInfo{
		ID:     "old",
		Lang:   "go",
		Root:   "/tmp/root",
		Status: "running",
		cancel: func() { cancelled = true },
	}
	stopDuplicateLSPServersLocked("new", "go", "/tmp/root")
	if !cancelled {
		t.Fatal("expected previous duplicate for same (lang, root) to be cancelled")
	}
	delete(bridge.running, "old")
}

func TestSweepExpiredSessionsDropsStaleTokens(t *testing.T) {
	bridge.mu.Lock()
	saved := bridge.sessions
	bridge.sessions = map[string]*lspSession{}
	bridge.mu.Unlock()
	t.Cleanup(func() {
		bridge.mu.Lock()
		bridge.sessions = saved
		bridge.mu.Unlock()
	})

	now := time.Now()
	bridge.mu.Lock()
	bridge.sessions["fresh"] = &lspSession{lang: "go", root: "/tmp", createdAt: now}
	bridge.sessions["stale"] = &lspSession{lang: "go", root: "/tmp", createdAt: now.Add(-2 * lspSessionTTL)}
	bridge.sessions["nil"] = nil
	sweepExpiredSessionsLocked(now)
	bridge.mu.Unlock()

	bridge.mu.Lock()
	defer bridge.mu.Unlock()
	if _, ok := bridge.sessions["fresh"]; !ok {
		t.Fatal("a token minted now was swept")
	}
	if _, ok := bridge.sessions["stale"]; ok {
		t.Fatal("an expired token survived the sweep")
	}
	if _, ok := bridge.sessions["nil"]; ok {
		t.Fatal("a nil session survived the sweep")
	}
}
