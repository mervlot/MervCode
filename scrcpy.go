package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	wailsRuntime "github.com/wailsapp/wails/v2/pkg/runtime"
	"merv-code/internal/logging"
)

// scrcpy session manager.
//
// scrcpy stays an external, official tool. MervCode only detects it, launches
// it with structured arguments, tracks the process, prevents duplicate sessions
// per device, and stops it on request or app shutdown. The mirror window is
// owned by scrcpy itself; MervCode does not embed it.
//
// Reference: https://github.com/Genymobile/scrcpy

var scrcpyLog = logging.For("scrcpy")

// ScrcpyOptions mirrors the subset of scrcpy flags exposed by the Android
// panel. Zero values mean "leave scrcpy's default".
type ScrcpyOptions struct {
	MaxSize       int    `json:"maxSize"`       // --max-size (longest edge, px)
	MaxFPS        int    `json:"maxFps"`        // --max-fps
	BitRateMbps   int    `json:"bitRateMbps"`   // --video-bit-rate
	NoAudio       bool   `json:"noAudio"`       // --no-audio
	Record        string `json:"record"`        // --record <file>
	NoClipboard   bool   `json:"noClipboard"`   // --no-clipboard-autosync
	Fullscreen    bool   `json:"fullscreen"`    // --fullscreen
	TurnScreenOff bool   `json:"turnScreenOff"` // --turn-screen-off
	Camera        bool   `json:"camera"`        // --video-source=camera
	Wireless      bool   `json:"wireless"`      // --tcpip[=<addr>]
}

type ScrcpySession struct {
	Serial    string `json:"serial"`
	Device    string `json:"device"`
	PID       int    `json:"pid"`
	Command   string `json:"command"`
	Recording string `json:"recording"`
	StartedAt string `json:"startedAt"`
}

type scrcpySession struct {
	info   ScrcpySession
	cancel context.CancelFunc
	cmd    *exec.Cmd
	output *lockedBuffer
}

// lockedBuffer is an io.Writer safe for concurrent stdout/stderr copies.
type lockedBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *lockedBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *lockedBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

var (
	scrcpyMu       sync.Mutex
	scrcpySessions = map[string]*scrcpySession{}
)

var (
	scrcpyAddrPattern = regexp.MustCompile(`^[A-Za-z0-9._\[\]:-]+$`)
	scrcpyPathPattern = regexp.MustCompile(`^[^\x00]+$`)
)

func scrcpyExecutable() string {
	cfg := loadAndroidConfig()
	if cfg.ScrcpyPath != "" {
		if info, err := os.Stat(cfg.ScrcpyPath); err == nil && !info.IsDir() {
			return cfg.ScrcpyPath
		}
	}
	return lookPath("scrcpy")
}

// ScrcpyAvailable reports detection state without launching anything.
func (a *App) ScrcpyAvailable() bool {
	return scrcpyExecutable() != ""
}

// ListScrcpySessions returns the currently tracked mirror sessions.
func (a *App) ListScrcpySessions() []ScrcpySession {
	scrcpyMu.Lock()
	defer scrcpyMu.Unlock()
	out := make([]ScrcpySession, 0, len(scrcpySessions))
	for _, sess := range scrcpySessions {
		out = append(out, sess.info)
	}
	return out
}

// StartScrcpy launches scrcpy for one device. Only one session per device is
// allowed; the caller must stop the existing one first.
func (a *App) StartScrcpy(serial string, opts ScrcpyOptions) (ScrcpySession, error) {
	if err := a.resolveAdbSerial(serial); err != nil {
		return ScrcpySession{}, err
	}
	name := scrcpyExecutable()
	if name == "" {
		return ScrcpySession{}, errors.New("scrcpy not found; install it from https://github.com/Genymobile/scrcpy or configure its path")
	}

	args, recording, err := scrcpyArgs(serial, opts)
	if err != nil {
		return ScrcpySession{}, err
	}

	scrcpyMu.Lock()
	if existing, ok := scrcpySessions[serial]; ok {
		scrcpyMu.Unlock()
		return ScrcpySession{}, fmt.Errorf("scrcpy is already running for %s (pid %d)", serial, existing.info.PID)
	}
	scrcpyMu.Unlock()

	ctx, cancel := context.WithCancel(a.baseContext())
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.Dir, _ = os.UserHomeDir()
	cmd.Env = scrcpyEnv()

	output := &lockedBuffer{}
	cmd.Stdout = output
	cmd.Stderr = output

	if err := cmd.Start(); err != nil {
		cancel()
		scrcpyLog.Errorf("launch: %v", err)
		return ScrcpySession{}, fmt.Errorf("launch scrcpy: %w", err)
	}

	info := ScrcpySession{
		Serial:    serial,
		Device:    a.deviceLabel(serial),
		PID:       cmd.Process.Pid,
		Command:   strings.Join(append([]string{name}, args...), " "),
		Recording: recording,
		StartedAt: time.Now().Format(time.RFC3339),
	}
	sess := &scrcpySession{info: info, cancel: cancel, cmd: cmd, output: output}

	scrcpyMu.Lock()
	scrcpySessions[serial] = sess
	scrcpyMu.Unlock()

	scrcpyLog.Infof("session started for %s (pid=%d record=%q)", serial, cmd.Process.Pid, recording)
	wailsRuntime.EventsEmit(a.ctx, "android:scrcpyChanged", map[string]any{"sessions": a.ListScrcpySessions()})

	go a.waitScrcpy(serial, sess)
	return info, nil
}

func (a *App) waitScrcpy(serial string, sess *scrcpySession) {
	defer logging.Recover("scrcpy-exit")
	err := sess.cmd.Wait()
	exitCode := 0
	if err != nil {
		if exitErr, ok := err.(*exec.ExitError); ok {
			exitCode = exitErr.ExitCode()
		} else {
			exitCode = 1
		}
	}

	scrcpyMu.Lock()
	delete(scrcpySessions, serial)
	scrcpyMu.Unlock()
	sess.cancel()

	output := strings.TrimSpace(sess.output.String())
	if len(output) > 2000 {
		output = output[len(output)-2000:]
	}
	if err != nil {
		scrcpyLog.Warnf("session for %s exited with code %d: %s", serial, exitCode, output)
	} else {
		scrcpyLog.Infof("session for %s exited", serial)
	}
	wailsRuntime.EventsEmit(a.ctx, "android:scrcpyExit", map[string]any{
		"serial":   serial,
		"exitCode": exitCode,
		"ok":       err == nil,
		"output":   output,
	})
	wailsRuntime.EventsEmit(a.ctx, "android:scrcpyChanged", map[string]any{"sessions": a.ListScrcpySessions()})
}

// StopScrcpy stops a mirror session. scrcpy terminates its device-side server
// when the client exits; a timeout is applied so shutdown cannot hang.
func (a *App) StopScrcpy(serial string) error {
	scrcpyMu.Lock()
	sess, ok := scrcpySessions[serial]
	if ok {
		delete(scrcpySessions, serial)
	}
	scrcpyMu.Unlock()
	if !ok {
		return fmt.Errorf("no scrcpy session for %s", serial)
	}
	scrcpyLog.Infof("stopping session for %s (pid=%d)", serial, sess.info.PID)
	if sess.cmd.Process != nil {
		_ = sess.cmd.Process.Kill()
	}
	sess.cancel()
	wailsRuntime.EventsEmit(a.ctx, "android:scrcpyChanged", map[string]any{"sessions": a.ListScrcpySessions()})
	return nil
}

// StopAllScrcpy terminates every tracked session (app shutdown).
func (a *App) StopAllScrcpy() {
	scrcpyMu.Lock()
	sessions := make([]*scrcpySession, 0, len(scrcpySessions))
	for serial, sess := range scrcpySessions {
		sessions = append(sessions, sess)
		delete(scrcpySessions, serial)
	}
	scrcpyMu.Unlock()
	if len(sessions) == 0 {
		return
	}
	scrcpyLog.Infof("stopping %d scrcpy session(s)", len(sessions))
	for _, sess := range sessions {
		if sess.cmd.Process != nil {
			_ = sess.cmd.Process.Kill()
		}
		sess.cancel()
	}
}

func (a *App) deviceLabel(serial string) string {
	if devices, err := a.AdbDevices(); err == nil {
		for _, d := range devices {
			if d.Serial == serial {
				if d.DisplayName != "" {
					return d.DisplayName
				}
				if d.Model != "" {
					return d.Model
				}
			}
		}
	}
	return serial
}

func scrcpyArgs(serial string, opts ScrcpyOptions) ([]string, string, error) {
	args := []string{}

	if opts.MaxSize != 0 {
		if opts.MaxSize < 64 || opts.MaxSize > 4096 {
			return nil, "", errors.New("scrcpy max size must be between 64 and 4096 pixels")
		}
		args = append(args, "--max-size="+strconv.Itoa(opts.MaxSize))
	}
	if opts.MaxFPS != 0 {
		if opts.MaxFPS < 1 || opts.MaxFPS > 240 {
			return nil, "", errors.New("scrcpy max FPS must be between 1 and 240")
		}
		args = append(args, "--max-fps="+strconv.Itoa(opts.MaxFPS))
	}
	if opts.BitRateMbps != 0 {
		if opts.BitRateMbps < 1 || opts.BitRateMbps > 100 {
			return nil, "", errors.New("scrcpy bit rate must be between 1 and 100 Mbps")
		}
		args = append(args, "--video-bit-rate="+strconv.Itoa(opts.BitRateMbps)+"M")
	}

	wireless := strings.Contains(serial, ":")
	if opts.Wireless {
		if !scrcpyAddrPattern.MatchString(serial) {
			return nil, "", errors.New("invalid wireless device address")
		}
		if wireless {
			args = append(args, "--tcpip="+serial)
		} else {
			// scrcpy switches a USB device to TCP/IP itself.
			args = append(args, "-s", serial, "--tcpip")
		}
	} else {
		args = append(args, "-s", serial)
	}

	if opts.NoAudio {
		args = append(args, "--no-audio")
	}
	if opts.NoClipboard {
		args = append(args, "--no-clipboard-autosync")
	}
	if opts.Fullscreen {
		args = append(args, "--fullscreen")
	}
	if opts.TurnScreenOff {
		args = append(args, "--turn-screen-off")
	}
	if opts.Camera {
		args = append(args, "--video-source=camera")
	}

	recording := ""
	if record := strings.TrimSpace(opts.Record); record != "" {
		if !scrcpyPathPattern.MatchString(record) {
			return nil, "", errors.New("invalid recording path")
		}
		abs, err := filepath.Abs(record)
		if err != nil {
			return nil, "", err
		}
		if err := os.MkdirAll(filepath.Dir(abs), 0o755); err != nil {
			return nil, "", fmt.Errorf("recording directory: %w", err)
		}
		args = append(args, "--record="+abs)
		recording = abs
	}
	return args, recording, nil
}

// scrcpyEnv prepends the SDK platform-tools directory so that scrcpy uses the
// same adb as MervCode when both exist, instead of an older PATH copy.
func scrcpyEnv() []string {
	env := os.Environ()
	cfg := loadAndroidConfig()
	sdk := resolveAndroidSDK(cfg)
	if sdk.Path == "" {
		return env
	}
	platformTools := filepath.Join(sdk.Path, "platform-tools")
	if info, err := os.Stat(platformTools); err != nil || !info.IsDir() {
		return env
	}
	for i, entry := range env {
		if strings.HasPrefix(entry, "PATH=") {
			env[i] = "PATH=" + platformTools + string(os.PathListSeparator) + strings.TrimPrefix(entry, "PATH=")
			return env
		}
	}
	return append(env, "PATH="+platformTools)
}
