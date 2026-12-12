package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"merv-code/internal/logging"
)

func TestLogFrontendWritesSanitizedEntry(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("MERVCODE_LOG_DIR", dir)
	t.Setenv("MERVCODE_LOG_CONSOLE", "0")
	if _, err := logging.Init(); err != nil {
		t.Fatalf("Init: %v", err)
	}

	app := &App{}
	app.LogFrontend("ERROR", "../../Frontend", "boom token=abcdef123", `{"password":"hunter2"}`)
	logging.Close()

	data, err := os.ReadFile(filepath.Join(dir, "frontend.log"))
	if err != nil {
		t.Fatalf("read frontend.log: %v", err)
	}
	text := string(data)
	for _, want := range []string{"ERROR", "[frontend]", "boom"} {
		if !strings.Contains(text, want) {
			t.Errorf("frontend.log missing %q: %q", want, text)
		}
	}
	for _, secret := range []string{"abcdef123", "hunter2"} {
		if strings.Contains(text, secret) {
			t.Errorf("frontend.log leaked %q: %q", secret, text)
		}
	}
}
