//go:build !windows

package main

import (
	"errors"
	"os/exec"
	"syscall"
)

// configureProcessTree puts a long-running subprocess in its own process group
// so cancellation kills the whole tree (gradle -> daemon JVM, go install ->
// compile, cargo -> rustc), not just the direct child that exec.Cmd knows
// about. `exec.CommandContext` alone leaves grandchildren running and holding
// the output pipes open, which is exactly the "app closed but the build is
// still going" bug (docs/AUDIT_SUGGESTIONS.md B7).
func configureProcessTree(cmd *exec.Cmd) {
	if cmd.SysProcAttr == nil {
		cmd.SysProcAttr = &syscall.SysProcAttr{}
	}
	cmd.SysProcAttr.Setpgid = true
	cmd.Cancel = func() error {
		if cmd.Process == nil {
			return nil
		}
		err := syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
		if errors.Is(err, syscall.ESRCH) {
			return nil
		}
		return err
	}
}
