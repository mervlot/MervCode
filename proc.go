package main

import (
	"context"
	"os/exec"
	"time"
)

// Every short-lived "probe" subprocess in this codebase goes through
// runWithTimeout. A probe that never returns - a corrupt install that pops a
// dialog, a network filesystem that stalls, a credential helper waiting on a
// terminal - used to hang the goroutine and the frontend promise that was
// awaiting it forever (docs/AUDIT_SUGGESTIONS.md B6).
//
// Timeouts are deliberately generous: these tools run on cold developer
// machines and a JVM or npm can legitimately take several seconds to start.

const (
	probeTimeout       = 10 * time.Second
	slowProbeTimeout   = 20 * time.Second
	formatTimeout      = 30 * time.Second
	cppBuildTimeout    = 10 * time.Minute
	lintTimeout        = 120 * time.Second
	gitProbeTimeout    = 15 * time.Second
	waitDelayOnTimeout = 2 * time.Second
)

// runWithTimeout runs `name args...` and returns its combined stdout/stderr.
// A nil ctx is treated as context.Background().
func runWithTimeout(ctx context.Context, timeout time.Duration, name string, args ...string) ([]byte, error) {
	return runWithTimeoutIn(ctx, timeout, "", nil, name, args...)
}

// runWithTimeoutIn is runWithTimeout with a working directory and an explicit
// environment, for the probes that need to run inside the project (formatters,
// linters) or with a toolchain-specific PATH.
func runWithTimeoutIn(
	ctx context.Context,
	timeout time.Duration,
	dir string,
	env []string,
	name string,
	args ...string,
) ([]byte, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	runCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	cmd := exec.CommandContext(runCtx, name, args...)
	if dir != "" {
		cmd.Dir = dir
	}
	if len(env) > 0 {
		cmd.Env = env
	}
	// WaitDelay bounds how long Wait blocks on the output pipes after the
	// context is cancelled, so a grandchild that inherited stdout cannot keep
	// the call hanging after the process itself is dead.
	cmd.WaitDelay = waitDelayOnTimeout
	return cmd.CombinedOutput()
}
