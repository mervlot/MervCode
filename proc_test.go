package main

import (
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestRunWithTimeoutCapturesOutput(t *testing.T) {
	out, err := runWithTimeout(nil, 10*time.Second, "echo", "hello")
	if err != nil {
		t.Fatalf("runWithTimeout: %v", err)
	}
	if !strings.Contains(string(out), "hello") {
		t.Fatalf("output = %q, want it to contain hello", out)
	}
}

func TestRunWithTimeoutKillsAHungProcess(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("uses the POSIX sleep binary")
	}
	start := time.Now()
	_, err := runWithTimeout(nil, 200*time.Millisecond, "sleep", "30")
	if err == nil {
		t.Fatal("expected the timeout to fail the call")
	}
	if elapsed := time.Since(start); elapsed > 5*time.Second {
		t.Fatalf("hung for %s, want a bounded timeout", elapsed)
	}
}
