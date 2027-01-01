package main

import (
	"testing"
	"time"
)

func TestCloseGuardHoldsOnlyWhenFilesAreUnsaved(t *testing.T) {
	app := &App{}
	if app.OnBeforeClose(nil) {
		t.Fatal("close was held with nothing unsaved")
	}

	app.SetUnsavedCount(2)
	if !app.OnBeforeClose(nil) {
		t.Fatal("close was not held with unsaved files")
	}
	if got := app.close.unsavedCount(); got != 2 {
		t.Fatalf("unsaved count = %d, want 2", got)
	}
}

func TestCloseGuardAllowLetsTheCloseThrough(t *testing.T) {
	app := &App{}
	app.SetUnsavedCount(1)
	if !app.close.shouldHold() {
		t.Fatal("expected the close to be held")
	}
	app.close.allow()
	if app.close.shouldHold() {
		t.Fatal("close was still held after the user chose to discard")
	}
	// A second close request must not re-arm the hold.
	if app.OnBeforeClose(nil) {
		t.Fatal("close was held again after the user confirmed")
	}
}

func TestCloseGuardSavingEverythingClearsTheAllowFlag(t *testing.T) {
	app := &App{}
	app.SetUnsavedCount(1)
	app.close.allow()
	if app.close.shouldHold() {
		t.Fatal("a confirmed discard must not hold the close")
	}

	// The user kept the window open and saved everything, then edited again:
	// the next close must be guarded like any other.
	app.SetUnsavedCount(0)
	app.SetUnsavedCount(2)
	if !app.close.shouldHold() {
		t.Fatal("new unsaved edits after a save must be guarded again")
	}
}

func TestCloseGuardAcknowledgeOnlyAcceptsTheCurrentRequest(t *testing.T) {
	app := &App{}
	app.SetUnsavedCount(1)

	first := app.close.beginRequest()
	second := app.close.beginRequest()
	if first == second {
		t.Fatal("request ids must differ per close attempt")
	}
	if app.close.acknowledge(first) {
		t.Fatal("a stale request id was acknowledged")
	}
	if !app.close.acknowledge(second) {
		t.Fatal("the current request id was not acknowledged")
	}
}

func TestCloseGuardFallbackIsBounded(t *testing.T) {
	// The fallback exists so a frozen webview cannot trap the user: if nobody
	// acknowledges, the app quits after closeGuardGrace.
	if closeGuardGrace <= 0 || closeGuardGrace > 30*time.Second {
		t.Fatalf("closeGuardGrace = %s, want a short bounded fallback", closeGuardGrace)
	}

	app := &App{}
	app.SetUnsavedCount(1)
	quit := make(chan struct{}, 1)
	id := app.close.beginRequest()
	app.close.mu.Lock()
	app.close.startFallback(id, func() { quit <- struct{}{} })
	app.close.mu.Unlock()

	// Acknowledging must cancel the timer.
	if !app.close.acknowledge(id) {
		t.Fatal("acknowledge failed for the current request")
	}
	select {
	case <-quit:
		t.Fatal("fallback fired after the frontend acknowledged")
	case <-time.After(50 * time.Millisecond):
	}
}
