//go:build !windows

package main

import (
	"errors"
	"os/exec"
	"syscall"
)

// configureRustProcess puts Cargo and its children in their own process
// group so cancellation kills the whole tree (cargo -> rustc/app), not just
// the cargo supervisor while a running binary keeps the pipes open.
func configureRustProcess(cmd *exec.Cmd) {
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
