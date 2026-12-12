package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"

	wailsRuntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

// Device change monitor.
//
// One long-lived `adb track-devices` process feeds the UI. This reuses the
// existing host adb server (no competing server) and avoids polling: adb emits
// a message only when the transport list changes. On each change we re-read
// `adb devices -l` once to enrich device metadata, then emit a single event.

var androidMonitor struct {
	mu      sync.Mutex
	running bool
	cancel  context.CancelFunc
	last    string
}

// StartAndroidMonitor begins watching device changes. Safe to call repeatedly.
func (a *App) StartAndroidMonitor() {
	if adbExecutable() == "" {
		androidLog.Infof("device monitor not started: adb not found")
		return
	}
	androidMonitor.mu.Lock()
	if androidMonitor.running {
		androidMonitor.mu.Unlock()
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	androidMonitor.running = true
	androidMonitor.cancel = cancel
	androidMonitor.last = ""
	androidMonitor.mu.Unlock()

	go func() {
		defer func() {
			androidMonitor.mu.Lock()
			androidMonitor.running = false
			androidMonitor.cancel = nil
			androidMonitor.mu.Unlock()
			if r := recover(); r != nil {
				androidLog.Errorf("device monitor panic: %v", r)
			}
		}()
		a.monitorAdbLoop(ctx)
	}()
	androidLog.Infof("device monitor started")
}

// StopAndroidMonitor stops the monitor and its adb child.
func (a *App) StopAndroidMonitor() {
	androidMonitor.mu.Lock()
	cancel := androidMonitor.cancel
	androidMonitor.running = false
	androidMonitor.cancel = nil
	androidMonitor.mu.Unlock()
	if cancel != nil {
		cancel()
		androidLog.Infof("device monitor stopped")
	}
}

func (a *App) monitorAdbLoop(ctx context.Context) {
	for {
		if ctx.Err() != nil {
			return
		}
		if err := a.monitorTrackDevices(ctx); err != nil && ctx.Err() == nil {
			adbLog.Warnf("track-devices ended: %v", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(2 * time.Second):
		}
	}
}

func (a *App) monitorTrackDevices(ctx context.Context) error {
	name := adbExecutable()
	if name == "" {
		return fmt.Errorf("adb not found")
	}
	cmd := exec.CommandContext(ctx, name, "track-devices")
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Start(); err != nil {
		return err
	}
	defer func() {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
	}()

	reader := bufio.NewReader(stdout)
	for {
		payload, err := readAdbTrackFrame(reader)
		if err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			if stderr.Len() > 0 {
				return fmt.Errorf("%v: %s", err, strings.TrimSpace(stderr.String()))
			}
			return err
		}
		a.refreshDevicesFromMonitor()
		_ = payload
	}
}

// readAdbTrackFrame reads the 4-hex-digit length prefix used by adb's
// track-devices service, then the payload.
func readAdbTrackFrame(r *bufio.Reader) (string, error) {
	header := make([]byte, 4)
	if _, err := io.ReadFull(r, header); err != nil {
		return "", err
	}
	size, err := strconv.ParseInt(string(header), 16, 32)
	if err != nil || size < 0 || size > 1<<20 {
		return "", fmt.Errorf("invalid track-devices frame length %q", header)
	}
	payload := make([]byte, size)
	if _, err := io.ReadFull(r, payload); err != nil {
		return "", err
	}
	return string(payload), nil
}

func (a *App) refreshDevicesFromMonitor() {
	devices, err := a.AdbDevices()
	if err != nil {
		adbLog.Warnf("device refresh failed: %v", err)
		return
	}
	data, err := json.Marshal(devices)
	if err != nil {
		return
	}
	key := string(data)

	androidMonitor.mu.Lock()
	if key == androidMonitor.last {
		androidMonitor.mu.Unlock()
		return
	}
	androidMonitor.last = key
	androidMonitor.mu.Unlock()

	adbLog.Infof("device list changed (%d device(s))", len(devices))
	wailsRuntime.EventsEmit(a.ctx, "android:devicesChanged", map[string]any{
		"devices": devices,
	})
}
