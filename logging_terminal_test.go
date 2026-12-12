package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"merv-code/internal/logging"
)

// LOG-05 / LOG-10: a terminal that cannot be spawned is recorded, and the log
// file is flushed by Close() so the record is readable on disk.
func TestTerminalStartFailureIsLogged(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("MERVCODE_LOG_DIR", dir)
	t.Setenv("MERVCODE_LOG_CONSOLE", "0")
	if _, err := logging.Init(); err != nil {
		t.Fatalf("Init: %v", err)
	}

	app := &App{}
	err := app.StartTerminal("log-test-session", "mervcode-no-such-shell-xyz")
	if err == nil {
		app.StopTerminal("log-test-session")
		logging.Close()
		t.Fatal("expected StartTerminal to fail for a missing shell")
	}

	logging.Close() // shutdown must flush and close the file

	data, readErr := os.ReadFile(filepath.Join(dir, "terminal.log"))
	if readErr != nil {
		t.Fatalf("read terminal.log: %v", readErr)
	}
	text := string(data)
	if !strings.Contains(text, "ERROR") || !strings.Contains(text, "mervcode-no-such-shell-xyz") {
		t.Fatalf("terminal.log missing spawn failure: %q", text)
	}
}
