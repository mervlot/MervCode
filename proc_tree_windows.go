//go:build windows

package main

import (
	"os/exec"
	"strconv"
)

// configureProcessTree is the Windows half of the process-tree kill:
// `taskkill /T /F /PID <pid>` takes the direct child and every descendant with
// it, falling back to terminating just the child when taskkill is unavailable.
// See proc_tree_unix.go for why this exists at all.
func configureProcessTree(cmd *exec.Cmd) {
	cmd.Cancel = func() error {
		if cmd.Process == nil {
			return nil
		}
		if err := exec.Command("taskkill", "/T", "/F", "/PID", strconv.Itoa(cmd.Process.Pid)).Run(); err == nil {
			return nil
		}
		return cmd.Process.Kill()
	}
}
