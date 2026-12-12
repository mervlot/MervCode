package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestParseAdbDevices(t *testing.T) {
	output := `List of devices attached
R58M1234567          device product:beyond1lte model:SM_G973F device:beyond1 transport_id:1
192.168.1.20:5555    unauthorized transport_id:2
emulator-5554        device product:sdk_gphone64_x86_64 model:sdk_gphone64_x86_64 device:emu64xa transport_id:3
`
	devices := parseAdbDevices(output)
	if len(devices) != 3 {
		t.Fatalf("expected 3 devices, got %d", len(devices))
	}

	usb := devices[0]
	if usb.Serial != "R58M1234567" || usb.State != "device" {
		t.Fatalf("unexpected usb device: %+v", usb)
	}
	if usb.Model != "SM G973F" || usb.Device != "beyond1" {
		t.Fatalf("model parsing failed: %+v", usb)
	}
	if usb.Connection != "usb" || !usb.Authorized {
		t.Fatalf("usb classification failed: %+v", usb)
	}

	wifi := devices[1]
	if wifi.Connection != "tcpip" || wifi.Authorized {
		t.Fatalf("wireless classification failed: %+v", wifi)
	}

	emulator := devices[2]
	if !emulator.IsEmulator || emulator.Connection != "emulator" {
		t.Fatalf("emulator classification failed: %+v", emulator)
	}
}

func TestParseGetprop(t *testing.T) {
	props := parseGetprop(`[ro.product.model]: [Pixel 8]
[ro.build.version.sdk]: [35]
[empty]: []
`)
	if props["ro.product.model"] != "Pixel 8" {
		t.Fatalf("model = %q", props["ro.product.model"])
	}
	if props["ro.build.version.sdk"] != "35" {
		t.Fatalf("sdk = %q", props["ro.build.version.sdk"])
	}
	if v, ok := props["empty"]; !ok || v != "" {
		t.Fatalf("empty property = %q, present=%t", v, ok)
	}
}

func TestParseCPUInfo(t *testing.T) {
	cpu, cores := parseCPUInfo(`processor	: 0
model name	: ARMv8 Processor rev 1
processor	: 1
model name	: ARMv8 Processor rev 1
processor	: 2
processor	: 3
`)
	if cores != 4 {
		t.Fatalf("cores = %d", cores)
	}
	if !strings.Contains(cpu, "ARMv8") {
		t.Fatalf("cpu = %q", cpu)
	}
}

func TestParseMemInfo(t *testing.T) {
	total, available := parseMemInfo(`MemTotal:        8000000 kB
MemFree:          500000 kB
MemAvailable:    3000000 kB
`)
	if total != 8000000 || available != 3000000 {
		t.Fatalf("total=%d available=%d", total, available)
	}
}

func TestParseDisplay(t *testing.T) {
	size := parseWMSize("Physical size: 1080x2400\nOverride size: 720x1600\n")
	if size != "720x1600" {
		t.Fatalf("size = %q", size)
	}
	density := parseWMDensity("Physical density: 420\nOverride density: 320\n")
	if density != "320" {
		t.Fatalf("density = %q", density)
	}
}

func TestParseBattery(t *testing.T) {
	battery := parseBattery(`level: 87
status: 2
health: 2
temperature: 305
voltage: 4301
`)
	if battery.Level != 87 || battery.Status != "charging" || battery.Health != "good" {
		t.Fatalf("battery = %+v", battery)
	}
	if battery.Temperature != 30.5 {
		t.Fatalf("temperature = %v", battery.Temperature)
	}
	if battery.Voltage != 4301 {
		t.Fatalf("voltage = %d", battery.Voltage)
	}
}

func TestParseDf(t *testing.T) {
	storage := parseDf(`Filesystem      1K-blocks      Used Available Use% Mounted on
/dev/block/dm-5 115343360  12345678 100000000  11% /data
`)
	if len(storage) != 1 {
		t.Fatalf("expected 1 mount, got %d", len(storage))
	}
	entry := storage[0]
	if entry.Mount != "/data" || entry.TotalKB != 115343360 || entry.UsedKB != 12345678 || entry.UsePercent != 11 {
		t.Fatalf("storage = %+v", entry)
	}
}

func TestValidation(t *testing.T) {
	validSerials := []string{"R58M1234567", "192.168.1.20:5555", "emulator-5554", "adb-ABC123._adb-tls-connect._tcp"}
	for _, serial := range validSerials {
		if err := validateSerial(serial); err != nil {
			t.Errorf("serial %q rejected: %v", serial, err)
		}
	}
	invalidSerials := []string{"", "bad serial", "-s", "abc;rm", "a b"}
	for _, serial := range invalidSerials {
		if err := validateSerial(serial); err == nil {
			t.Errorf("serial %q accepted", serial)
		}
	}

	if err := validatePackage("com.example.app"); err != nil {
		t.Errorf("package rejected: %v", err)
	}
	for _, pkg := range []string{"", "com example", "../app", "com/example"} {
		if err := validatePackage(pkg); err == nil {
			t.Errorf("package %q accepted", pkg)
		}
	}

	if err := validateHostPort("192.168.1.20:5555"); err != nil {
		t.Errorf("address rejected: %v", err)
	}
	for _, address := range []string{"", "192.168.1.20", "host:port", "a b:1234"} {
		if err := validateHostPort(address); err == nil {
			t.Errorf("address %q accepted", address)
		}
	}
}

func TestSummarizeAdbArgsRedactsPairingCode(t *testing.T) {
	got := summarizeAdbArgs([]string{"-s", "R58M9876543", "pair", "192.168.1.20:37000", "654321"})
	for _, field := range strings.Fields(got) {
		if field == "654321" {
			t.Fatalf("pairing code leaked: %s", got)
		}
	}
	if !strings.Contains(got, "192.168.1.20:37000") {
		t.Fatalf("address missing: %s", got)
	}
}

func TestScrcpyArgs(t *testing.T) {
	args, _, err := scrcpyArgs("R58M1234567", ScrcpyOptions{})
	if err != nil {
		t.Fatalf("default args: %v", err)
	}
	if strings.Join(args, " ") != "-s R58M1234567" {
		t.Fatalf("default args = %v", args)
	}

	args, _, err = scrcpyArgs("R58M1234567", ScrcpyOptions{
		MaxSize:       1280,
		MaxFPS:        60,
		BitRateMbps:   8,
		NoAudio:       true,
		Fullscreen:    true,
		TurnScreenOff: true,
	})
	if err != nil {
		t.Fatalf("options: %v", err)
	}
	joined := strings.Join(args, " ")
	for _, want := range []string{"--max-size=1280", "--max-fps=60", "--video-bit-rate=8M", "--no-audio", "--fullscreen", "--turn-screen-off"} {
		if !strings.Contains(joined, want) {
			t.Errorf("missing %q in %s", want, joined)
		}
	}

	args, _, err = scrcpyArgs("192.168.1.20:5555", ScrcpyOptions{Wireless: true})
	if err != nil {
		t.Fatalf("wireless: %v", err)
	}
	joined = strings.Join(args, " ")
	if strings.Contains(joined, " -s ") || !strings.Contains(joined, "--tcpip=192.168.1.20:5555") {
		t.Fatalf("wireless args = %s", joined)
	}

	args, _, err = scrcpyArgs("R58M1234567", ScrcpyOptions{Wireless: true})
	if err != nil {
		t.Fatalf("usb wireless: %v", err)
	}
	joined = strings.Join(args, " ")
	if !strings.Contains(joined, "-s R58M1234567") || !strings.Contains(joined, "--tcpip") {
		t.Fatalf("usb wireless args = %s", joined)
	}

	for _, bad := range []ScrcpyOptions{
		{MaxSize: 10},
		{MaxFPS: 500},
		{BitRateMbps: 200},
	} {
		if _, _, err := scrcpyArgs("R58M1234567", bad); err == nil {
			t.Errorf("expected validation error for %+v", bad)
		}
	}

	recordDir := t.TempDir()
	args, recording, err := scrcpyArgs("R58M1234567", ScrcpyOptions{Record: filepath.Join(recordDir, "clip.mkv")})
	if err != nil {
		t.Fatalf("record: %v", err)
	}
	if recording == "" || !strings.Contains(strings.Join(args, " "), "--record=") {
		t.Fatalf("record args = %v (recording=%q)", args, recording)
	}
}

func TestResolveAndroidSDKPrecedence(t *testing.T) {
	configHome := t.TempDir()
	t.Setenv("XDG_CONFIG_HOME", configHome)
	t.Setenv("ANDROID_SDK_ROOT", "")
	t.Setenv("ANDROID_HOME", "")

	sdk := t.TempDir()
	if err := os.MkdirAll(filepath.Join(sdk, "platform-tools"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("ANDROID_HOME", sdk)
	resolved := resolveAndroidSDK(AndroidConfig{})
	if resolved.Path != sdk || resolved.Source != "ANDROID_HOME" {
		t.Fatalf("resolved = %+v", resolved)
	}

	override := t.TempDir()
	resolved = resolveAndroidSDK(AndroidConfig{SDKPath: override})
	if resolved.Path != override || resolved.Source != "config" {
		t.Fatalf("config override not preferred: %+v", resolved)
	}
}

func TestScanAndroidPlatforms(t *testing.T) {
	sdk := t.TempDir()
	for _, platform := range []struct {
		dir string
		api string
	}{
		{"android-35", "35"},
		{"android-36", "36"},
	} {
		props := filepath.Join(sdk, "platforms", platform.dir, "source.properties")
		if err := os.MkdirAll(filepath.Dir(props), 0o755); err != nil {
			t.Fatal(err)
		}
		content := "AndroidVersion.ApiLevel=" + platform.api + "\nPlatform.Version=" + platform.api + "\n"
		if err := os.WriteFile(props, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	platforms := scanAndroidPlatforms(sdk)
	if len(platforms) != 2 || platforms[0].API != 36 || platforms[1].API != 35 {
		t.Fatalf("platforms = %+v", platforms)
	}
}

func TestScanVersionDirsSortsDescending(t *testing.T) {
	root := t.TempDir()
	for _, dir := range []string{"34.0.0", "36.0.0", "35.0.0"} {
		if err := os.MkdirAll(filepath.Join(root, dir), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	versions := scanVersionDirs(root)
	if strings.Join(versions, ",") != "36.0.0,35.0.0,34.0.0" {
		t.Fatalf("versions = %v", versions)
	}
}

func TestAndroidProjectDetection(t *testing.T) {
	root := t.TempDir()
	appDir := filepath.Join(root, "app")
	if err := os.MkdirAll(filepath.Join(appDir, "src", "main"), 0o755); err != nil {
		t.Fatal(err)
	}
	buildFile := `plugins {
    id("com.android.application")
}

android {
    namespace = "com.example.demo"
    defaultConfig {
        applicationId = "com.example.demo"
    }
}
`
	if err := os.WriteFile(filepath.Join(appDir, "build.gradle.kts"), []byte(buildFile), 0o644); err != nil {
		t.Fatal(err)
	}
	manifest := `<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.example.demo"></manifest>`
	if err := os.WriteFile(filepath.Join(appDir, "src", "main", "AndroidManifest.xml"), []byte(manifest), 0o644); err != nil {
		t.Fatal(err)
	}
	wrapper := filepath.Join(root, "gradlew")
	if err := os.WriteFile(wrapper, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}

	info, err := NewApp().AndroidProject(root)
	if err != nil {
		t.Fatalf("AndroidProject: %v", err)
	}
	if !info.IsAndroidProject {
		t.Fatal("project not detected")
	}
	if info.GradleWrapper != wrapper {
		t.Fatalf("wrapper = %q", info.GradleWrapper)
	}
	if info.ApplicationID != "com.example.demo" {
		t.Fatalf("applicationId = %q", info.ApplicationID)
	}
	if len(info.Modules) != 1 || info.Modules[0].Name != "app" {
		t.Fatalf("modules = %+v", info.Modules)
	}
}

func TestFindAPKsOnlyBuildOutputs(t *testing.T) {
	root := t.TempDir()
	good := filepath.Join(root, "app", "build", "outputs", "apk", "debug", "app-debug.apk")
	bad := filepath.Join(root, "app", "src", "main", "assets", "payload.apk")
	if err := os.MkdirAll(filepath.Dir(good), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Dir(bad), 0o755); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{good, bad} {
		if err := os.WriteFile(path, []byte("apk"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	apks := findAPKs(root)
	if len(apks) != 1 || apks[0] != good {
		t.Fatalf("apks = %v", apks)
	}
}

func TestManifestPackage(t *testing.T) {
	path := filepath.Join(t.TempDir(), "AndroidManifest.xml")
	if err := os.WriteFile(path, []byte(`<manifest package="com.example.legacy"></manifest>`), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := manifestPackage(path); got != "com.example.legacy" {
		t.Fatalf("package = %q", got)
	}
}

func TestCancelAndroidBuildWithoutBuild(t *testing.T) {
	androidBuildMu.Lock()
	androidBuildCancel = nil
	androidBuildMu.Unlock()
	if err := NewApp().CancelAndroidBuild(); err == nil {
		t.Fatal("expected error when no build is running")
	}
}
