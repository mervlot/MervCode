package main

import (
	"context"
	"sync"
	"time"

	wailsRuntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

// The unsaved-changes close guard.
//
// Closing a Wails window does not reliably fire `beforeunload` in the webview
// (WebKitGTK largely ignores it), so the frontend's guard alone loses edits on
// Linux and macOS. The shape below is the one three other Wails apps converged
// on independently: the frontend reports its dirty count to Go, the first
// close request is held while the frontend shows its own dialog, and a
// fallback quits anyway if the webview never answers - a frozen frontend must
// not be able to trap the user in an app that refuses to close.
// See docs/AUDIT_SUGGESTIONS.md B9.
//
//	vervet#359 · plainshelf#1099 · luz-writer#115
const closeGuardGrace = 5 * time.Second

// CloseRequestedEvent is emitted (with the request id) when the window close is
// held for the frontend to confirm.
const CloseRequestedEvent = "mervcode:close-requested"

type closeGuard struct {
	mu        sync.Mutex
	unsaved   int
	requestID int
	pending   bool
	allowed   bool
	timer     *time.Timer
}

func (g *closeGuard) setUnsaved(n int) {
	g.mu.Lock()
	if n < 0 {
		n = 0
	}
	g.unsaved = n
	// Once the user has nothing unsaved there is nothing to hold; a later
	// close must go straight through.
	if n == 0 {
		g.allowed = false
	}
	g.mu.Unlock()
}

func (g *closeGuard) unsavedCount() int {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.unsaved
}

// shouldHold reports whether the next close attempt must be held for a
// confirmation. Returning false lets Wails close the window immediately.
func (g *closeGuard) shouldHold() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return !g.allowed && g.unsaved > 0
}

// beginRequest starts a new confirmation round and returns its id. Every close
// attempt gets a fresh id so a stale acknowledgement from an earlier dialog
// cannot cancel the current fallback timer.
func (g *closeGuard) beginRequest() int {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.requestID++
	g.pending = true
	return g.requestID
}

// stopTimerLocked cancels the fallback timer. Caller holds g.mu.
func (g *closeGuard) stopTimerLocked() {
	if g.timer != nil {
		g.timer.Stop()
		g.timer = nil
	}
}

// acknowledge is called by the frontend as soon as it has the dialog on
// screen: the user is looking at it, so the "webview is frozen" fallback no
// longer applies and the app must wait for their answer.
func (g *closeGuard) acknowledge(id int) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	if !g.pending || id != g.requestID {
		return false
	}
	g.stopTimerLocked()
	return true
}

// allow records the user's decision to discard and quit.
func (g *closeGuard) allow() {
	g.mu.Lock()
	g.allowed = true
	g.pending = false
	g.stopTimerLocked()
	g.mu.Unlock()
}

// startFallback arms the quit-if-silent timer. Caller holds g.mu.
func (g *closeGuard) startFallback(id int, quit func()) {
	g.stopTimerLocked()
	g.timer = time.AfterFunc(closeGuardGrace, func() {
		g.mu.Lock()
		stillPending := g.pending && g.requestID == id
		g.mu.Unlock()
		if stillPending {
			quit()
		}
	})
}

// SetUnsavedCount is the frontend's report of how many tabs are dirty. Cheap
// enough to call on every change; the close path reads it under the lock.
func (a *App) SetUnsavedCount(n int) {
	a.close.setUnsaved(n)
}

// AcknowledgeCloseRequest tells the backend the dialog is on screen, which
// cancels the quit-if-silent fallback.
func (a *App) AcknowledgeCloseRequest(id int) {
	a.close.acknowledge(id)
}

// DiscardAndClose is called after the user confirms they want to lose the
// changes: allow the close and quit.
func (a *App) DiscardAndClose() {
	a.close.allow()
	a.quit()
}

func (a *App) quit() {
	if a.ctx == nil {
		return
	}
	wailsRuntime.Quit(a.ctx)
}

// OnBeforeClose is wired into wails.Run's OnBeforeClose. Returning true keeps
// the window open; the frontend answers through DiscardAndClose, or the
// fallback timer quits after closeGuardGrace.
func (a *App) OnBeforeClose(ctx context.Context) bool {
	if !a.close.shouldHold() {
		return false
	}

	id := a.close.beginRequest()
	if a.ctx != nil {
		wailsRuntime.EventsEmit(a.ctx, CloseRequestedEvent, id)
	}

	a.close.mu.Lock()
	a.close.startFallback(id, func() {
		if a.ctx != nil {
			wailsRuntime.Quit(a.ctx)
		}
	})
	a.close.mu.Unlock()

	return true
}
