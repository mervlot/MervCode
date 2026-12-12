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
	"sort"
	"strconv"
	"strings"
	"time"

	"merv-code/internal/logging"
)

// Centralized ADB service.
//
// Every command is executed with structured arguments (never a shell string),
// targets an explicit serial when one is required, and runs against the single
// host-side adb server already managed by the Android SDK. MervCode does not
// start a second server.

var adbLog = logging.For("adb")

const (
	adbQuickTimeout    = 15 * time.Second
	adbInstallTimeout  = 20 * time.Minute
	adbTransferTimeout = 20 * time.Minute
	adbBuildTimeout    = 30 * time.Minute
	adbLogcatMaxBytes  = 2 << 20
)

var (
	serialPattern   = regexp.MustCompile(`^[A-Za-z0-9_\[\]][A-Za-z0-9._:\[\]%-]{0,127}$`)
	packagePattern  = regexp.MustCompile(`^[A-Za-z0-9_][A-Za-z0-9_.]*$`)
	servicePattern  = regexp.MustCompile(`^[A-Za-z0-9_.:-]+$`)
	hostPortPattern = regexp.MustCompile(`^[A-Za-z0-9._\[\]:-]+$`)
)

// AdbDevice is a connected or visible ADB transport.
type AdbDevice struct {
	Serial       string `json:"serial"`
	State        string `json:"state"`
	Model        string `json:"model"`
	Manufacturer string `json:"manufacturer"`
	Brand        string `json:"brand"`
	Product      string `json:"product"`
	Device       string `json:"device"`
	Android      string `json:"android"`
	SDK          string `json:"sdk"`
	TransportID  string `json:"transportId"`
	Connection   string `json:"connection"` // usb | tcpip | emulator | unknown
	DisplayName  string `json:"displayName"`
	IsEmulator   bool   `json:"isEmulator"`
	Authorized   bool   `json:"authorized"`
}

type AdbResult struct {
	Output   string `json:"output"`
	ExitCode int    `json:"exitCode"`
	OK       bool   `json:"ok"`
}

type AdbBattery struct {
	Level       int     `json:"level"`
	Status      string  `json:"status"`
	Health      string  `json:"health"`
	Temperature float64 `json:"temperature"`
	Voltage     int     `json:"voltage"`
}

type AdbStorage struct {
	Mount       string `json:"mount"`
	TotalKB     int64  `json:"totalKb"`
	UsedKB      int64  `json:"usedKb"`
	AvailableKB int64  `json:"availableKb"`
	UsePercent  int    `json:"usePercent"`
}

type AdbDeviceDetails struct {
	Serial            string            `json:"serial"`
	Model             string            `json:"model"`
	Manufacturer      string            `json:"manufacturer"`
	Brand             string            `json:"brand"`
	Android           string            `json:"android"`
	SDK               string            `json:"sdk"`
	CPU               string            `json:"cpu"`
	ABI               string            `json:"abi"`
	CPUCores          int               `json:"cpuCores"`
	Resolution        string            `json:"resolution"`
	Density           string            `json:"density"`
	Battery           AdbBattery        `json:"battery"`
	Storage           []AdbStorage      `json:"storage"`
	MemoryTotalKB     int64             `json:"memoryTotalKb"`
	MemoryAvailableKB int64             `json:"memoryAvailableKb"`
	Properties        map[string]string `json:"properties"`
}

// adbExecutable resolves the adb binary without running version probes.
func adbExecutable() string {
	cfg := loadAndroidConfig()
	sdk := resolveAndroidSDK(cfg)
	if sdk.Path != "" {
		candidate := filepath.Join(sdk.Path, "platform-tools", exeName("adb"))
		if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
			return candidate
		}
	}
	return lookPath("adb")
}

func validateSerial(serial string) error {
	serial = strings.TrimSpace(serial)
	if serial == "" {
		return errors.New("no device selected")
	}
	if !serialPattern.MatchString(serial) {
		return fmt.Errorf("invalid device serial %q", serial)
	}
	return nil
}

func validatePackage(pkg string) error {
	if !packagePattern.MatchString(strings.TrimSpace(pkg)) {
		return fmt.Errorf("invalid package name %q", pkg)
	}
	return nil
}

func validateHostPort(address string) error {
	address = strings.TrimSpace(address)
	if address == "" || len(address) > 255 || !hostPortPattern.MatchString(address) {
		return fmt.Errorf("invalid host:port address %q", address)
	}
	idx := strings.LastIndex(address, ":")
	if idx < 0 {
		// mDNS service names are valid for `adb connect` and carry their own port.
		if strings.Contains(address, "._tcp") || strings.Contains(address, "._udp") {
			return nil
		}
		return fmt.Errorf("invalid host:port address %q", address)
	}
	if idx == 0 || idx == len(address)-1 {
		return fmt.Errorf("invalid host:port address %q", address)
	}
	port, err := strconv.Atoi(address[idx+1:])
	if err != nil || port < 1 || port > 65535 {
		return fmt.Errorf("invalid port in %q", address)
	}
	if strings.Trim(address[:idx], "[]") == "" {
		return fmt.Errorf("invalid host in %q", address)
	}
	return nil
}

func (a *App) adbContext(timeout time.Duration) (context.Context, context.CancelFunc) {
	base := a.ctx
	if base == nil {
		base = context.Background()
	}
	return context.WithTimeout(base, timeout)
}

// runAdbResult executes adb with structured args and captures combined output.
func (a *App) runAdbResult(timeout time.Duration, serial string, args ...string) (AdbResult, error) {
	name := adbExecutable()
	if name == "" {
		return AdbResult{}, errors.New("ADB not found; install Android SDK Platform Tools or configure the SDK path")
	}
	if serial != "" {
		if err := validateSerial(serial); err != nil {
			return AdbResult{}, err
		}
	}
	full := make([]string, 0, len(args)+2)
	if serial != "" {
		full = append(full, "-s", serial)
	}
	full = append(full, args...)

	ctx, cancel := a.adbContext(timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, name, full...)
	var out bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &out
	err := cmd.Run()

	res := AdbResult{Output: strings.TrimRight(out.String(), "\r\n"), OK: err == nil}
	if err != nil {
		var exitErr *exec.ExitError
		if errors.As(err, &exitErr) {
			res.ExitCode = exitErr.ExitCode()
		} else if ctx.Err() == context.DeadlineExceeded {
			res.ExitCode = -1
			res.Output = strings.TrimSpace(res.Output + "\ncommand timed out")
		} else {
			res.ExitCode = 1
			res.Output = strings.TrimSpace(res.Output + "\n" + err.Error())
		}
	}
	if ctx.Err() == context.DeadlineExceeded {
		res.OK = false
		if res.ExitCode == 0 {
			res.ExitCode = -1
		}
		adbLog.Warnf("command timed out: adb %s", summarizeAdbArgs(full))
	} else if !res.OK {
		adbLog.Warnf("command failed (exit %d): adb %s", res.ExitCode, summarizeAdbArgs(full))
	}
	return res, nil
}

func summarizeAdbArgs(args []string) string {
	// Never echo pairing codes or authorization material.
	clean := make([]string, 0, len(args))
	skipNext := false
	for _, arg := range args {
		if skipNext {
			clean = append(clean, "[redacted]")
			skipNext = false
			continue
		}
		if arg == "pair" {
			clean = append(clean, arg)
			// adb pair <host:port> <code>: hide the code.
			skipNext = false
			continue
		}
		clean = append(clean, arg)
	}
	// Pairing codes are the only numeric 6-digit argument in our command set.
	for i, arg := range clean {
		if regexp.MustCompile(`^\d{6}$`).MatchString(arg) {
			clean[i] = "[redacted]"
		}
	}
	return strings.Join(clean, " ")
}

func parseAdbDevices(output string) []AdbDevice {
	devices := []AdbDevice{}
	lines := strings.Split(output, "\n")
	for _, line := range lines {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "List of devices") || strings.HasPrefix(line, "*") {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		d := AdbDevice{Serial: fields[0], State: fields[1]}
		for _, f := range fields[2:] {
			if i := strings.IndexByte(f, ':'); i > 0 {
				key, value := f[:i], f[i+1:]
				switch key {
				case "model":
					d.Model = strings.ReplaceAll(value, "_", " ")
				case "device":
					d.Device = value
				case "product":
					d.Product = value
				case "transport_id":
					d.TransportID = value
				}
			}
		}
		d.IsEmulator = strings.HasPrefix(d.Serial, "emulator-")
		switch {
		case d.IsEmulator:
			d.Connection = "emulator"
		case strings.Contains(d.Serial, ":"):
			d.Connection = "tcpip"
		default:
			d.Connection = "usb"
		}
		d.Authorized = d.State == "device"
		devices = append(devices, d)
	}
	return devices
}

// AdbDevices enumerates transports and enriches authorized devices with a
// single batched getprop call each.
func (a *App) AdbDevices() ([]AdbDevice, error) {
	res, err := a.runAdbResult(adbQuickTimeout, "", "devices", "-l")
	if err != nil {
		return nil, err
	}
	if !res.OK && res.Output == "" {
		return nil, fmt.Errorf("adb devices failed with exit code %d", res.ExitCode)
	}
	devices := parseAdbDevices(res.Output)
	for i := range devices {
		if devices[i].State != "device" {
			devices[i].DisplayName = devices[i].Serial
			continue
		}
		props := a.adbProperties(devices[i].Serial)
		if v := props["ro.product.model"]; v != "" {
			devices[i].Model = v
		}
		devices[i].Manufacturer = props["ro.product.manufacturer"]
		devices[i].Brand = props["ro.product.brand"]
		if v := props["ro.product.name"]; v != "" {
			devices[i].Product = v
		}
		if v := props["ro.product.device"]; v != "" {
			devices[i].Device = v
		}
		devices[i].Android = props["ro.build.version.release"]
		devices[i].SDK = props["ro.build.version.sdk"]
		devices[i].DisplayName = devices[i].Model
		if devices[i].DisplayName == "" {
			devices[i].DisplayName = devices[i].Serial
		}
	}
	return devices, nil
}

func (a *App) adbProperties(serial string) map[string]string {
	res, err := a.runAdbResult(adbQuickTimeout, serial, "shell", "getprop")
	if err != nil || !res.OK {
		return map[string]string{}
	}
	return parseGetprop(res.Output)
}

func parseGetprop(output string) map[string]string {
	props := map[string]string{}
	for _, line := range strings.Split(output, "\n") {
		line = strings.TrimSpace(line)
		if !strings.HasPrefix(line, "[") {
			continue
		}
		end := strings.Index(line, "]: [")
		if end < 0 {
			continue
		}
		key := line[1:end]
		value := strings.TrimSuffix(line[end+4:], "]")
		props[key] = value
	}
	return props
}

// AdbDeviceDetails collects battery, storage, CPU, memory and display data.
func (a *App) AdbDeviceDetails(serial string) (AdbDeviceDetails, error) {
	if err := validateSerial(serial); err != nil {
		return AdbDeviceDetails{}, err
	}
	props := a.adbProperties(serial)
	if len(props) == 0 {
		return AdbDeviceDetails{}, errors.New("device is not authorized or did not respond")
	}
	d := AdbDeviceDetails{
		Serial:       serial,
		Model:        props["ro.product.model"],
		Manufacturer: props["ro.product.manufacturer"],
		Brand:        props["ro.product.brand"],
		Android:      props["ro.build.version.release"],
		SDK:          props["ro.build.version.sdk"],
		ABI:          props["ro.product.cpu.abi"],
		Properties:   props,
	}
	if d.Model == "" {
		d.Model = props["ro.product.name"]
	}

	run := func(args ...string) string {
		res, err := a.runAdbResult(androidProbeTimeout, serial, args...)
		if err != nil || !res.OK {
			return ""
		}
		return res.Output
	}

	if cpu := run("shell", "cat", "/proc/cpuinfo"); cpu != "" {
		d.CPU, d.CPUCores = parseCPUInfo(cpu)
	}
	if mem := run("shell", "cat", "/proc/meminfo"); mem != "" {
		d.MemoryTotalKB, d.MemoryAvailableKB = parseMemInfo(mem)
	}
	if size := run("shell", "wm", "size"); size != "" {
		d.Resolution = parseWMSize(size)
	}
	if density := run("shell", "wm", "density"); density != "" {
		d.Density = parseWMDensity(density)
	}
	if battery := run("shell", "dumpsys", "battery"); battery != "" {
		d.Battery = parseBattery(battery)
	}
	if df := run("shell", "df", "-k", "/data"); df != "" {
		d.Storage = parseDf(df)
	}
	return d, nil
}

func parseCPUInfo(text string) (string, int) {
	cpu := ""
	cores := 0
	for _, line := range strings.Split(text, "\n") {
		if strings.HasPrefix(line, "processor") {
			cores++
		}
		if cpu == "" {
			lower := strings.ToLower(line)
			if strings.HasPrefix(lower, "model name") || strings.HasPrefix(lower, "hardware") || strings.HasPrefix(lower, "processor\t:") {
				if i := strings.IndexByte(line, ':'); i >= 0 {
					value := strings.TrimSpace(line[i+1:])
					if value != "" && !strings.HasPrefix(value, "0") {
						cpu = value
					}
				}
			}
		}
	}
	return cpu, cores
}

func parseMemInfo(text string) (total, available int64) {
	for _, line := range strings.Split(text, "\n") {
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		switch strings.TrimSuffix(fields[0], ":") {
		case "MemTotal":
			total, _ = strconv.ParseInt(fields[1], 10, 64)
		case "MemAvailable":
			available, _ = strconv.ParseInt(fields[1], 10, 64)
		}
	}
	return total, available
}

func parseWMSize(text string) string {
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "Override size:") {
			return strings.TrimSpace(strings.TrimPrefix(line, "Override size:"))
		}
	}
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "Physical size:") {
			return strings.TrimSpace(strings.TrimPrefix(line, "Physical size:"))
		}
	}
	return ""
}

func parseWMDensity(text string) string {
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "Override density:") {
			return strings.TrimSpace(strings.TrimPrefix(line, "Override density:"))
		}
	}
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "Physical density:") {
			return strings.TrimSpace(strings.TrimPrefix(line, "Physical density:"))
		}
	}
	return ""
}

func parseBattery(text string) AdbBattery {
	b := AdbBattery{}
	statusNames := map[int]string{1: "unknown", 2: "charging", 3: "discharging", 4: "not charging", 5: "full"}
	healthNames := map[int]string{1: "unknown", 2: "good", 3: "overheat", 4: "dead", 5: "over voltage", 6: "failure", 7: "cold"}
	for _, line := range strings.Split(text, "\n") {
		parts := strings.SplitN(strings.TrimSpace(line), ":", 2)
		if len(parts) != 2 {
			continue
		}
		key := strings.TrimSpace(parts[0])
		value := strings.TrimSpace(parts[1])
		switch key {
		case "level":
			b.Level, _ = strconv.Atoi(value)
		case "status":
			if n, err := strconv.Atoi(value); err == nil {
				b.Status = statusNames[n]
			}
		case "health":
			if n, err := strconv.Atoi(value); err == nil {
				b.Health = healthNames[n]
			}
		case "temperature":
			if n, err := strconv.Atoi(value); err == nil {
				b.Temperature = float64(n) / 10
			}
		case "voltage":
			b.Voltage, _ = strconv.Atoi(value)
		}
	}
	return b
}

func parseDf(text string) []AdbStorage {
	out := []AdbStorage{}
	for _, line := range strings.Split(text, "\n") {
		fields := strings.Fields(line)
		if len(fields) < 6 {
			continue
		}
		if fields[0] == "Filesystem" {
			continue
		}
		total, err1 := strconv.ParseInt(fields[len(fields)-5], 10, 64)
		used, err2 := strconv.ParseInt(fields[len(fields)-4], 10, 64)
		avail, err3 := strconv.ParseInt(fields[len(fields)-3], 10, 64)
		percent := strings.TrimSuffix(fields[len(fields)-2], "%")
		if err1 != nil || err2 != nil || err3 != nil {
			continue
		}
		pct, _ := strconv.Atoi(percent)
		out = append(out, AdbStorage{
			Mount:       fields[len(fields)-1],
			TotalKB:     total,
			UsedKB:      used,
			AvailableKB: avail,
			UsePercent:  pct,
		})
	}
	return out
}

// ---- Server / connection management ----

func (a *App) AdbStartServer() (AdbResult, error) {
	adbLog.Infof("start-server")
	return a.runAdbResult(adbQuickTimeout, "", "start-server")
}

func (a *App) AdbKillServer() (AdbResult, error) {
	adbLog.Infof("kill-server")
	return a.runAdbResult(adbQuickTimeout, "", "kill-server")
}

func (a *App) AdbReconnect(serial string) (AdbResult, error) {
	if strings.TrimSpace(serial) == "" {
		adbLog.Infof("reconnect all")
		return a.runAdbResult(adbQuickTimeout, "", "reconnect")
	}
	adbLog.Infof("reconnect %s", serial)
	return a.runAdbResult(adbQuickTimeout, serial, "reconnect")
}

func (a *App) AdbConnect(address string) (AdbResult, error) {
	if err := validateHostPort(address); err != nil {
		return AdbResult{}, err
	}
	adbLog.Infof("connect %s", address)
	return a.runAdbResult(adbQuickTimeout, "", "connect", strings.TrimSpace(address))
}

// AdbPair pairs a wireless-debugging device. The pairing code is never logged
// and is not persisted anywhere.
func (a *App) AdbPair(address, code string) (AdbResult, error) {
	if err := validateHostPort(address); err != nil {
		return AdbResult{}, err
	}
	code = strings.TrimSpace(code)
	if !regexp.MustCompile(`^\d{6}$`).MatchString(code) {
		return AdbResult{}, errors.New("pairing code must be 6 digits")
	}
	adbLog.Infof("pair %s (code redacted)", address)
	return a.runAdbResult(adbQuickTimeout, "", "pair", strings.TrimSpace(address), code)
}

func (a *App) AdbDisconnect(address string) (AdbResult, error) {
	if err := validateHostPort(address); err != nil {
		return AdbResult{}, err
	}
	adbLog.Infof("disconnect %s", address)
	return a.runAdbResult(adbQuickTimeout, "", "disconnect", strings.TrimSpace(address))
}

func (a *App) AdbTcpip(serial string, port int) (AdbResult, error) {
	if port == 0 {
		port = 5555
	}
	if port < 1 || port > 65535 {
		return AdbResult{}, fmt.Errorf("invalid TCP port %d", port)
	}
	adbLog.Infof("tcpip %s port=%d", serial, port)
	return a.runAdbResult(adbQuickTimeout, serial, "tcpip", strconv.Itoa(port))
}

// ---- Shell ----

// AdbShellCommand runs a non-interactive command on the device. Arguments are
// passed structurally; no host shell interprets them.
func (a *App) AdbShellCommand(serial string, command []string) (AdbResult, error) {
	if err := validateSerial(serial); err != nil {
		return AdbResult{}, err
	}
	if len(command) == 0 {
		return AdbResult{}, errors.New("empty shell command")
	}
	for _, arg := range command {
		if strings.ContainsRune(arg, 0) {
			return AdbResult{}, errors.New("invalid shell argument")
		}
	}
	full := append([]string{"shell"}, command...)
	return a.runAdbResult(adbQuickTimeout, serial, full...)
}

// ---- Applications ----

func (a *App) AdbListPackages(serial string, includeSystem bool, filter string) ([]string, error) {
	args := []string{"shell", "pm", "list", "packages"}
	if !includeSystem {
		args = append(args, "-3")
	}
	res, err := a.runAdbResult(adbQuickTimeout, serial, args...)
	if err != nil {
		return nil, err
	}
	if !res.OK {
		return nil, fmt.Errorf("pm list packages failed: %s", res.Output)
	}
	filter = strings.ToLower(strings.TrimSpace(filter))
	packages := []string{}
	for _, line := range strings.Split(res.Output, "\n") {
		line = strings.TrimSpace(line)
		if !strings.HasPrefix(line, "package:") {
			continue
		}
		pkg := strings.TrimPrefix(line, "package:")
		if filter == "" || strings.Contains(strings.ToLower(pkg), filter) {
			packages = append(packages, pkg)
		}
	}
	sort.Strings(packages)
	return packages, nil
}

func (a *App) AdbPackagePath(serial, pkg string) ([]string, error) {
	if err := validatePackage(pkg); err != nil {
		return nil, err
	}
	res, err := a.runAdbResult(adbQuickTimeout, serial, "shell", "pm", "path", pkg)
	if err != nil {
		return nil, err
	}
	if !res.OK {
		return nil, fmt.Errorf("pm path failed: %s", res.Output)
	}
	paths := []string{}
	for _, line := range strings.Split(res.Output, "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "package:") {
			paths = append(paths, strings.TrimPrefix(line, "package:"))
		}
	}
	return paths, nil
}

func (a *App) AdbStartApp(serial, pkg string) (AdbResult, error) {
	if err := validatePackage(pkg); err != nil {
		return AdbResult{}, err
	}
	adbLog.Infof("start app %s on %s", pkg, serial)
	return a.runAdbResult(adbQuickTimeout, serial,
		"shell", "monkey", "-p", pkg, "-c", "android.intent.category.LAUNCHER", "1")
}

func (a *App) AdbForceStop(serial, pkg string) (AdbResult, error) {
	if err := validatePackage(pkg); err != nil {
		return AdbResult{}, err
	}
	return a.runAdbResult(adbQuickTimeout, serial, "shell", "am", "force-stop", pkg)
}

func (a *App) AdbUninstall(serial, pkg string) (AdbResult, error) {
	if err := validatePackage(pkg); err != nil {
		return AdbResult{}, err
	}
	adbLog.Infof("uninstall %s from %s", pkg, serial)
	return a.runAdbResult(adbInstallTimeout, serial, "uninstall", pkg)
}

func (a *App) AdbInstall(serial, apk string, reinstall, grantPermissions bool) (AdbResult, error) {
	apk = strings.TrimSpace(apk)
	if apk == "" {
		return AdbResult{}, errors.New("no APK selected")
	}
	info, err := os.Stat(apk)
	if err != nil || info.IsDir() {
		return AdbResult{}, fmt.Errorf("APK not found: %s", apk)
	}
	args := []string{"install"}
	if reinstall {
		args = append(args, "-r")
	}
	if grantPermissions {
		args = append(args, "-g")
	}
	args = append(args, apk)
	adbLog.Infof("install %s on %s (reinstall=%t grant=%t)", apk, serial, reinstall, grantPermissions)
	return a.runAdbResult(adbInstallTimeout, serial, args...)
}

func (a *App) AdbInstallMultiple(serial string, apks []string, reinstall bool) (AdbResult, error) {
	if len(apks) == 0 {
		return AdbResult{}, errors.New("no APKs selected")
	}
	args := []string{"install-multiple"}
	if reinstall {
		args = append(args, "-r")
	}
	for _, apk := range apks {
		info, err := os.Stat(apk)
		if err != nil || info.IsDir() {
			return AdbResult{}, fmt.Errorf("APK not found: %s", apk)
		}
		args = append(args, apk)
	}
	adbLog.Infof("install-multiple (%d APKs) on %s", len(apks), serial)
	return a.runAdbResult(adbInstallTimeout, serial, args...)
}

func (a *App) AdbDumpsysPackage(serial, pkg string) (string, error) {
	if err := validatePackage(pkg); err != nil {
		return "", err
	}
	res, err := a.runAdbResult(adbTimeoutForDumpsys(), serial, "shell", "dumpsys", "package", pkg)
	if err != nil {
		return "", err
	}
	return res.Output, nil
}

func adbTimeoutForDumpsys() time.Duration { return 30 * time.Second }

// ---- Files ----

func (a *App) AdbPush(serial, local, remote string) (AdbResult, error) {
	local = strings.TrimSpace(local)
	if local == "" {
		return AdbResult{}, errors.New("no local path selected")
	}
	if _, err := os.Stat(local); err != nil {
		return AdbResult{}, fmt.Errorf("local path not found: %s", local)
	}
	remote = strings.TrimSpace(remote)
	if remote == "" {
		return AdbResult{}, errors.New("no remote path provided")
	}
	adbLog.Infof("push %s -> %s on %s", local, remote, serial)
	return a.runAdbResult(adbTransferTimeout, serial, "push", local, remote)
}

func (a *App) AdbPull(serial, remote, local string) (AdbResult, error) {
	remote = strings.TrimSpace(remote)
	if remote == "" {
		return AdbResult{}, errors.New("no remote path provided")
	}
	local = strings.TrimSpace(local)
	if local == "" {
		return AdbResult{}, errors.New("no local destination provided")
	}
	adbLog.Infof("pull %s -> %s from %s", remote, local, serial)
	return a.runAdbResult(adbTransferTimeout, serial, "pull", remote, local)
}

// AdbSync implements the official `adb sync [directory]` semantics: it copies
// host build output into supported device partitions (system/vendor/product/…)
// and requires a debuggable device with appropriate privileges. It is NOT a
// generic two-way project sync and it is not `adb push`.
func (a *App) AdbSync(serial, hostDirectory string) (AdbResult, error) {
	hostDirectory = strings.TrimSpace(hostDirectory)
	if hostDirectory == "" {
		return AdbResult{}, errors.New("adb sync requires a host directory (usually $ANDROID_PRODUCT_OUT)")
	}
	info, err := os.Stat(hostDirectory)
	if err != nil || !info.IsDir() {
		return AdbResult{}, fmt.Errorf("host directory not found: %s", hostDirectory)
	}
	adbLog.Warnf("adb sync %s on %s (partition sync, requires privileged/debuggable device)", hostDirectory, serial)
	return a.runAdbResult(adbTransferTimeout, serial, "sync", hostDirectory)
}

// ---- Debugging / inspection ----

func (a *App) AdbLogcat(serial string, lines int, filter string) (string, error) {
	if lines <= 0 || lines > 5000 {
		lines = 500
	}
	args := []string{"shell", "logcat", "-d", "-t", strconv.Itoa(lines)}
	filter = strings.TrimSpace(filter)
	if filter != "" {
		if !regexp.MustCompile(`^[A-Za-z0-9_.:*-]+$`).MatchString(filter) {
			return "", fmt.Errorf("invalid logcat filter %q", filter)
		}
		args = append(args, "-s", filter)
	}
	res, err := a.runAdbResult(30*time.Second, serial, args...)
	if err != nil {
		return "", err
	}
	out := res.Output
	if len(out) > adbLogcatMaxBytes {
		out = out[len(out)-adbLogcatMaxBytes:]
	}
	return out, nil
}

func (a *App) AdbLogcatClear(serial string) (AdbResult, error) {
	return a.runAdbResult(adbQuickTimeout, serial, "shell", "logcat", "-c")
}

func (a *App) AdbDumpsys(serial, service string) (string, error) {
	service = strings.TrimSpace(service)
	if !servicePattern.MatchString(service) {
		return "", fmt.Errorf("invalid dumpsys service %q", service)
	}
	res, err := a.runAdbResult(30*time.Second, serial, "shell", "dumpsys", service)
	if err != nil {
		return "", err
	}
	return res.Output, nil
}

func (a *App) AdbGetProp(serial string) (map[string]string, error) {
	if err := validateSerial(serial); err != nil {
		return nil, err
	}
	return a.adbProperties(serial), nil
}

// AdbBugreport writes a bugreport zip into the (git-ignored) logs directory.
func (a *App) AdbBugreport(serial string) (string, error) {
	dir := logging.Dir()
	if dir == "" {
		dir = os.TempDir()
	} else {
		dir = filepath.Join(dir, "bugreports")
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	name := fmt.Sprintf("bugreport-%s-%s.zip", sanitizeFileToken(serial), time.Now().Format("20060102-150405"))
	dest := filepath.Join(dir, name)
	adbLog.Infof("bugreport for %s -> %s", serial, dest)
	res, err := a.runAdbResult(5*time.Minute, serial, "bugreport", dest)
	if err != nil {
		return "", err
	}
	if !res.OK {
		return "", fmt.Errorf("bugreport failed: %s", res.Output)
	}
	return dest, nil
}

func sanitizeFileToken(value string) string {
	var b strings.Builder
	for _, r := range value {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			b.WriteRune(r)
		}
	}
	if b.Len() == 0 {
		return "device"
	}
	return b.String()
}

// AdbScreencap captures a PNG straight to a host path via exec-out.
func (a *App) AdbScreencap(serial, dest string) (string, error) {
	if err := validateSerial(serial); err != nil {
		return "", err
	}
	dest = strings.TrimSpace(dest)
	if dest == "" {
		return "", errors.New("no destination path provided")
	}
	name := adbExecutable()
	if name == "" {
		return "", errors.New("ADB not found")
	}
	ctx, cancel := a.adbContext(adbTransferTimeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, name, "-s", serial, "exec-out", "screencap", "-p")
	data, err := cmd.Output()
	if err != nil {
		return "", fmt.Errorf("screencap failed: %w", err)
	}
	if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
		return "", err
	}
	if err := os.WriteFile(dest, data, 0o600); err != nil {
		return "", err
	}
	adbLog.Infof("screencap %s -> %s (%d bytes)", serial, dest, len(data))
	return dest, nil
}

// AdbScreenRecord records on-device for a bounded duration, then pulls the file.
func (a *App) AdbScreenRecord(serial string, seconds int, dest string) (AdbResult, error) {
	if err := validateSerial(serial); err != nil {
		return AdbResult{}, err
	}
	if seconds <= 0 || seconds > 180 {
		return AdbResult{}, errors.New("screen recording duration must be between 1 and 180 seconds")
	}
	dest = strings.TrimSpace(dest)
	if dest == "" {
		return AdbResult{}, errors.New("no destination path provided")
	}
	remote := fmt.Sprintf("/sdcard/mervcode-recording-%d.mp4", time.Now().UnixNano())
	rec, err := a.runAdbResult(time.Duration(seconds+30)*time.Second, serial,
		"shell", "screenrecord", "--time-limit", strconv.Itoa(seconds), remote)
	if err != nil {
		return rec, err
	}
	if !rec.OK {
		return rec, nil
	}
	pull, err := a.runAdbResult(adbTransferTimeout, serial, "pull", remote, dest)
	if err != nil {
		return pull, err
	}
	_, _ = a.runAdbResult(adbQuickTimeout, serial, "shell", "rm", "-f", remote)
	adbLog.Infof("screenrecord %s -> %s (%ds)", serial, dest, seconds)
	return pull, nil
}

// ---- Networking / forwarding ----

func (a *App) AdbForward(serial, local, remote string) (AdbResult, error) {
	local, remote = strings.TrimSpace(local), strings.TrimSpace(remote)
	if local == "" || remote == "" {
		return AdbResult{}, errors.New("forward requires both local and remote specifications")
	}
	return a.runAdbResult(adbQuickTimeout, serial, "forward", local, remote)
}

func (a *App) AdbForwardRemove(serial, local string) (AdbResult, error) {
	local = strings.TrimSpace(local)
	if local == "" {
		return AdbResult{}, errors.New("forward --remove requires a local specification")
	}
	return a.runAdbResult(adbQuickTimeout, serial, "forward", "--remove", local)
}

func (a *App) AdbReverse(serial, remote, local string) (AdbResult, error) {
	remote, local = strings.TrimSpace(remote), strings.TrimSpace(local)
	if remote == "" || local == "" {
		return AdbResult{}, errors.New("reverse requires both remote and local specifications")
	}
	return a.runAdbResult(adbQuickTimeout, serial, "reverse", remote, local)
}

func (a *App) AdbReverseRemove(serial, remote string) (AdbResult, error) {
	remote = strings.TrimSpace(remote)
	if remote == "" {
		return AdbResult{}, errors.New("reverse --remove requires a remote specification")
	}
	return a.runAdbResult(adbQuickTimeout, serial, "reverse", "--remove", remote)
}

// ---- Terminal profile support ----

// AdbShellCommandArgs returns the exact argv used for an interactive ADB shell
// so the terminal layer can start it through a real PTY.
func adbShellCommandArgs(serial string) (string, []string, error) {
	if err := validateSerial(serial); err != nil {
		return "", nil, err
	}
	name := adbExecutable()
	if name == "" {
		return "", nil, errors.New("ADB not found; install Android SDK Platform Tools")
	}
	return name, []string{"-s", serial, "shell"}, nil
}

// resolveAdbSerial ensures the requested serial exists and is authorized.
func (a *App) resolveAdbSerial(serial string) error {
	if err := validateSerial(serial); err != nil {
		return err
	}
	devices, err := a.AdbDevices()
	if err != nil {
		return err
	}
	for _, d := range devices {
		if d.Serial == serial {
			if d.State != "device" {
				return fmt.Errorf("device %s is %s", serial, d.State)
			}
			return nil
		}
	}
	return fmt.Errorf("device %s is not connected", serial)
}

// ---- Toolkit for launch/build (shared validation) ----

func androidSDKEnv() (sdk string, javaHome string) {
	cfg := loadAndroidConfig()
	resolved := resolveAndroidSDK(cfg)
	if resolved.Path != "" && validSDKPath(resolved.Path) {
		sdk = resolved.Path
	}
	if cfg.JavaHome != "" {
		javaHome = cfg.JavaHome
	}
	return sdk, javaHome
}

// adbServerVersion is used by diagnostics/tests.
func adbServerVersion() (string, error) {
	name := adbExecutable()
	if name == "" {
		return "", errors.New("ADB not found")
	}
	ctx, cancel := context.WithTimeout(context.Background(), androidVersionTimeout)
	defer cancel()
	out, err := exec.CommandContext(ctx, name, "version").CombinedOutput()
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(string(out)), nil
}
