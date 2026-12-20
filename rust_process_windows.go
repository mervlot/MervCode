//go:build windows

package main

import (
	"os/exec"
	"strconv"
)

// configureRustProcess kills Cargo and its child process tree on Windows via
// taskkill when possible, falling back to terminating the direct process.
func configureRustProcess(cmd *exec.Cmd) {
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
