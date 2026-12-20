package main

import (
	"fmt"
	"os"

	"merv-code/internal/logging"
	"os/exec"
	"runtime"
	"strings"
	"sync"

	"github.com/aymanbagabas/go-pty"
	wailsRuntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

type termSession struct {
	pty     pty.Pty
	cmd     *pty.Cmd
	shell   string
	profile string
	serial  string
}

var termLog = logging.For("terminal")

var (
	terminalMu sync.Mutex
	terminals  = map[string]*termSession{}
)

type TerminalShell struct {
	Value     string `json:"value"`
	Label     string `json:"label"`
	Command   string `json:"command"`
	Available bool   `json:"available"`
	IsDefault bool   `json:"isDefault"`
}

func defaultShellCommand() string {
	if runtime.GOOS == "windows" {
		// Prefer PowerShell 7 (pwsh) when available, then Windows PowerShell.
		for _, candidate := range []string{"pwsh.exe", "powershell.exe"} {
			if _, err := exec.LookPath(candidate); err == nil {
				if strings.EqualFold(candidate, "pwsh.exe") {
					return "pwsh.exe"
				}
				return "powershell.exe -NoLogo"
			}
		}
		return "powershell.exe -NoLogo"
	}
	if shell := os.Getenv("SHELL"); shell != "" {
		return shell
	}
	for _, candidate := range []string{"/bin/bash", "/bin/sh"} {
		if _, err := exec.LookPath(candidate); err == nil {
			return candidate
		}
	}
	return "/bin/sh"
}

func commandAvailable(name string) bool {
	name = strings.TrimSpace(name)
	if name == "" {
		return false
	}
	_, err := exec.LookPath(name)
	return err == nil
}

func shellLabel(command string) string {
	base := strings.ToLower(filepathBase(command))
	switch base {
	case "bash":
		return "Bash"
	case "zsh":
		return "Zsh"
	case "fish":
		return "Fish"
	case "sh":
		return "sh"
	case "pwsh", "pwsh.exe":
		return "PowerShell 7"
	case "powershell", "powershell.exe":
		return "Windows PowerShell"
	case "cmd", "cmd.exe":
		return "Command Prompt"
	default:
		if base == "" {
			return command
		}
		return base
	}
}

func filepathBase(command string) string {
	command = strings.TrimSpace(command)
	command = strings.Trim(command, "\"")
	if command == "" {
		return ""
	}
	// handle both slash styles
	command = strings.ReplaceAll(command, "\\", "/")
	if i := strings.LastIndex(command, "/"); i >= 0 {
		command = command[i+1:]
	}
	return command
}

// ListTerminalShells returns the terminal shells available on this system.
// Only available shells are included. The system default shell is exposed
// as the entry with value "" (IsDefault true) when it is available.
func (a *App) ListTerminalShells() []TerminalShell {
	defCmd := defaultShellCommand()
	defName, _ := splitCommand(defCmd)
	defBase := strings.ToLower(filepathBase(defName))

	type cand struct {
		value   string
		label   string
		command string
	}

	var candidates []cand
	if runtime.GOOS == "windows" {
		candidates = []cand{
			{value: "pwsh", label: "PowerShell 7", command: "pwsh.exe"},
			{value: "powershell", label: "Windows PowerShell", command: "powershell.exe"},
			{value: "cmd", label: "Command Prompt", command: "cmd.exe"},
		}
	} else {
		seen := map[string]bool{}
		add := func(value, label, command string) {
			key := strings.ToLower(command)
			if seen[key] {
				return
			}
			seen[key] = true
			candidates = append(candidates, cand{value: value, label: label, command: command})
		}
		add("bash", "Bash", "bash")
		add("zsh", "Zsh", "zsh")
		add("fish", "Fish", "fish")
		add("sh", "sh", "sh")
		// If $SHELL is something else (e.g. nushell), include it.
		if defBase != "" && !seen[defBase] {
			add(defBase, shellLabel(defCmd), defCmd)
		}
	}

	out := make([]TerminalShell, 0, len(candidates)+1)

	// System default: only include when the default shell is actually available.
	if commandAvailable(defName) {
		out = append(out, TerminalShell{
			Value:     "",
			Label:     "System Default",
			Command:   defCmd,
			Available: true,
			IsDefault: true,
		})
	}

	for _, c := range candidates {
		if !commandAvailable(c.command) {
			continue // only available shells
		}
		out = append(out, TerminalShell{
			Value:     c.value,
			Label:     c.label,
			Command:   c.command,
			Available: true,
			IsDefault: false,
		})
	}
	return out
}

// resolveShellCommand maps a frontend "default shell" value to an actual command.
// Windows keeps the existing cmd/powershell choices. On Linux/macOS unknown or
// Windows-only values fall back to the user's $SHELL.
func resolveShellCommand(setting string) (string, []string) {
	setting = strings.TrimSpace(setting)
	if runtime.GOOS == "windows" {
		switch setting {
		case "cmd":
			return "cmd.exe", nil
		case "powershell", "":
			return "powershell.exe", []string{"-NoLogo"}
		default:
			return splitCommand(setting)
		}
	}

	switch setting {
	case "", "default":
		return splitCommand(defaultShellCommand())
	case "cmd", "powershell":
		// Windows-only selections are not meaningful on Unix; use the real shell.
		return splitCommand(defaultShellCommand())
	default:
		return splitCommand(setting)
	}
}

func splitCommand(command string) (string, []string) {
	parts := strings.Fields(command)
	if len(parts) == 0 {
		parts = strings.Fields(defaultShellCommand())
	}
	if len(parts) == 0 {
		return "/bin/sh", nil
	}
	return parts[0], parts[1:]
}

// StartTerminal starts a new PTY session identified by id. The shell is fixed
// for the lifetime of this session (the frontend resolves it once at creation).
func (a *App) StartTerminal(id string, shell string) error {
	name, args := resolveShellCommand(shell)
	return a.startTerminalSession(id, name, args, shell, "")
}

// TerminalProfile is a selectable entry in the terminal "+" dropdown.
//
// Shell profiles map to a host shell the same way the settings value does.
// ADB profiles are only produced for authorized devices and start a real
// `adb -s <serial> shell` PTY, not a simulated host shell.
type TerminalProfile struct {
	ID         string `json:"id"`
	Kind       string `json:"kind"` // shell | adb
	Label      string `json:"label"`
	Detail     string `json:"detail"`
	Command    string `json:"command"`
	Serial     string `json:"serial"`
	DeviceName string `json:"deviceName"`
	Available  bool   `json:"available"`
	IsDefault  bool   `json:"isDefault"`
}

// ListTerminalProfiles returns the shell profiles plus one ADB profile per
// authorized device. Unavailable profiles are omitted entirely.
func (a *App) ListTerminalProfiles() []TerminalProfile {
	profiles := []TerminalProfile{}
	for _, shell := range a.ListTerminalShells() {
		profiles = append(profiles, TerminalProfile{
			ID:        "shell:" + shell.Value,
			Kind:      "shell",
			Label:     shell.Label,
			Detail:    "Local shell",
			Command:   shell.Command,
			Available: shell.Available,
			IsDefault: shell.IsDefault,
		})
	}

	// C/C++ toolchain profiles (inject selected toolchain env into a normal shell).
	for _, tc := range detectCppToolchains() {
		label := "C/C++ — " + tc.Name
		detail := tc.Target
		if detail == "" {
			detail = tc.Version
		}
		profiles = append(profiles, TerminalProfile{
			ID:        "cpp:" + tc.ID,
			Kind:      "shell",
			Label:     label,
			Detail:    detail,
			Command:   "shell+cpp-env",
			Available: tc.Available,
			IsDefault: false,
		})
	}

	// Rust toolchain profile (inject selected Rust/Cargo env into a normal shell).
	rustCfg := loadRustConfig()
	rustEnv := cachedRustEnvironment(rustCfg, "")
	if rustEnv.Selected != nil {
		detail := "rustc " + rustEnv.Selected.Version
		if rustCfg.Toolchain != "" {
			detail += " · " + rustCfg.Toolchain
		}
		if rustCfg.Offline {
			detail += " · offline"
		}
		profiles = append(profiles, TerminalProfile{
			ID:        "rust:selected",
			Kind:      "shell",
			Label:     "Rust — " + rustEnv.Selected.Version,
			Detail:    detail,
			Command:   "shell+rust-env",
			Available: rustEnv.Selected.Functional,
			IsDefault: false,
		})
	}

	if adbExecutable() == "" {
		return profiles
	}
	devices, err := a.AdbDevices()
	if err != nil {
		termLog.Warnf("terminal profiles: adb devices failed: %v", err)
		return profiles
	}
	for _, device := range devices {
		if device.State != "device" {
			continue
		}
		name := device.DisplayName
		if name == "" {
			name = device.Model
		}
		if name == "" {
			name = device.Serial
		}
		label := "ADB Shell — " + name
		detail := device.Serial
		if device.Android != "" {
			detail = fmt.Sprintf("%s · Android %s", device.Serial, device.Android)
		}
		profiles = append(profiles, TerminalProfile{
			ID:         "adb:" + device.Serial,
			Kind:       "adb",
			Label:      label,
			Detail:     detail,
			Command:    "adb shell",
			Serial:     device.Serial,
			DeviceName: name,
			Available:  true,
		})
	}
	return profiles
}

// StartTerminalProfile starts a profile returned by ListTerminalProfiles.
// For ADB profiles the serial is validated and the device must still be
// authorized; the PTY runs the real adb client so Ctrl+C/D, resize and ANSI
// handling behave like a normal device shell.
func (a *App) StartTerminalProfile(id, profileID, serial string) error {
	profileID = strings.TrimSpace(profileID)
	if profileID == "" {
		return a.StartTerminal(id, "")
	}
	if profileID == "adb" || strings.HasPrefix(profileID, "adb:") {
		if serial == "" {
			serial = strings.TrimPrefix(profileID, "adb:")
		}
		if err := a.resolveAdbSerial(serial); err != nil {
			return err
		}
		name, args, err := adbShellCommandArgs(serial)
		if err != nil {
			return err
		}
		return a.startTerminalSession(id, name, args, profileID, serial)
	}
	if strings.HasPrefix(profileID, "cpp:") {
		tcID := strings.TrimPrefix(profileID, "cpp:")
		var env []string
		for _, tc := range detectCppToolchains() {
			if tc.ID != tcID {
				continue
			}
			env = cppToolchainEnv(&tc)
			break
		}
		name, args := resolveShellCommand("")
		return a.startTerminalSessionWithEnv(id, name, args, profileID, "", env, "")
	}
	if strings.HasPrefix(profileID, "rust:") {
		cfg := loadRustConfig()
		env := cachedRustEnvironment(cfg, "")
		if env.Selected == nil || !env.Selected.Functional {
			return fmt.Errorf("selected Rust toolchain is not available: %s", env.Error)
		}
		name, args := resolveShellCommand("")
		return a.startTerminalSessionWithEnv(id, name, args, profileID, "", rustToolEnv(cfg, *env.Selected), "")
	}
	setting := strings.TrimPrefix(profileID, "shell:")
	return a.StartTerminal(id, setting)
}

func (a *App) startTerminalSession(id, name string, args []string, profile, serial string) error {
	return a.startTerminalSessionWithEnv(id, name, args, profile, serial, nil, "")
}

func (a *App) startTerminalSessionWithEnv(id, name string, args []string, profile, serial string, extraEnv []string, dir string) error {
	terminalMu.Lock()
	defer terminalMu.Unlock()

	if _, exists := terminals[id]; exists {
		return nil
	}

	p, err := pty.New()
	if err != nil {
		termLog.Errorf("start PTY: %v", err)
		return fmt.Errorf("start PTY: %w", err)
	}

	// Set a sensible initial size before the frontend's first resize.
	_ = p.Resize(120, 30)

	cmd := p.Command(name, args...)
	// Inherit process env so PATH, HOME, LANG etc. work as expected. Overrides
	// replace matching keys (Windows environment names are case-insensitive)
	// rather than appending duplicate PATH/CC/CXX entries.
	cmd.Env = mergeEnv(os.Environ(), extraEnv)
	if dir != "" {
		cmd.Dir = dir
	} else if home, err := os.UserHomeDir(); err == nil && home != "" {
		cmd.Dir = home
	}

	if err := cmd.Start(); err != nil {
		_ = p.Close()
		termLog.Errorf("start %q: %v", name, err)
		return fmt.Errorf("start %q: %w", name, err)
	}

	sess := &termSession{pty: p, cmd: cmd, shell: name, profile: profile, serial: serial}
	terminals[id] = sess

	if serial != "" {
		termLog.Infof("session %s started (adb serial=%s pid=%d)", id, serial, cmd.Process.Pid)
	} else {
		termLog.Infof("session %s started (shell=%q pid=%d)", id, name, cmd.Process.Pid)
	}

	go a.pipeTerminalOutput(id, p)
	go func() {
		defer logging.Recover("terminal-exit")
		a.waitTerminalExit(id, sess)
	}()

	return nil
}

func (a *App) pipeTerminalOutput(id string, p pty.Pty) {
	buf := make([]byte, 8192)
	for {
		n, err := p.Read(buf)
		if n > 0 {
			wailsRuntime.EventsEmit(a.ctx, "terminal:output:"+id, string(buf[:n]))
		}
		if err != nil {
			// Read fails when the PTY closes; waitTerminalExit owns the exit event.
			return
		}
	}
}

func (a *App) waitTerminalExit(id string, sess *termSession) {
	err := sess.cmd.Wait()

	exitCode := 0
	if err != nil {
		if exitErr, ok := err.(interface{ ExitCode() int }); ok {
			exitCode = exitErr.ExitCode()
		} else if sess.cmd.ProcessState != nil {
			exitCode = sess.cmd.ProcessState.ExitCode()
		} else {
			exitCode = 1
		}
	} else if sess.cmd.ProcessState != nil {
		exitCode = sess.cmd.ProcessState.ExitCode()
	}

	// Close PTY handles so the read goroutine unblocks.
	_ = sess.pty.Close()

	terminalMu.Lock()
	delete(terminals, id)
	terminalMu.Unlock()

	payload := map[string]any{
		"exitCode": exitCode,
		"ok":       err == nil && exitCode == 0,
	}
	if err != nil && exitCode == 0 {
		// Preserve unexpected wait errors (not a normal non-zero exit).
		payload["error"] = err.Error()
		payload["ok"] = false
	}
	if err != nil && exitCode != 0 {
		termLog.Warnf("session %s exited with code %d: %v", id, exitCode, err)
	} else {
		termLog.Infof("session %s exited with code %d", id, exitCode)
	}
	wailsRuntime.EventsEmit(a.ctx, "terminal:exit:"+id, payload)
}

func (a *App) TerminalInput(id string, input string) error {
	terminalMu.Lock()
	sess := terminals[id]
	terminalMu.Unlock()

	if sess == nil {
		return nil
	}

	_, err := sess.pty.Write([]byte(input))
	return err
}

func (a *App) ResizeTerminal(id string, cols, rows int) error {
	terminalMu.Lock()
	sess := terminals[id]
	terminalMu.Unlock()

	if sess == nil {
		return nil
	}

	return sess.pty.Resize(cols, rows)
}

// StopTerminal closes and removes a single terminal session.
func (a *App) StopTerminal(id string) {
	terminalMu.Lock()
	sess, ok := terminals[id]
	if ok {
		delete(terminals, id)
	}
	terminalMu.Unlock()

	if ok {
		termLog.Infof("session %s stopped by request", id)
		_ = sess.pty.Close()
		if sess.cmd.Process != nil {
			_ = sess.cmd.Process.Kill()
		}
	}
}

// StopAllTerminals closes every running terminal session (app shutdown).
func (a *App) StopAllTerminals() {
	terminalMu.Lock()
	sessions := make([]*termSession, 0, len(terminals))
	for id, sess := range terminals {
		sessions = append(sessions, sess)
		delete(terminals, id)
	}
	terminalMu.Unlock()

	termLog.Infof("stopping %d terminal session(s)", len(sessions))
	for _, sess := range sessions {
		_ = sess.pty.Close()
		if sess.cmd.Process != nil {
			_ = sess.cmd.Process.Kill()
		}
	}
}
