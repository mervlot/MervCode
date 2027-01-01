package main

import (
	"context"
	"embed"
	"log"

	"merv-code/internal/logging"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
)

//go:embed all:frontend/dist/*
var assets embed.FS

func main() {
	// Centralized file logging: logs/ at the repo root in development, with a
	// per-user fallback when the working directory is not writable.
	if cfg, err := logging.Init(); err != nil {
		log.Printf("[logging] file logging disabled: %v", err)
	} else {
		log.Printf("[logging] writing to %s (level=%s, max=%dMB, backups=%d)",
			cfg.Dir, cfg.Level, cfg.MaxBytes>>20, cfg.Backups)
	}
	defer logging.Close()
	defer logging.Recover("main")

	// Create an instance of the app structure
	app := NewApp()
	// Create application with options
	err := wails.Run(&options.App{
		Title: "merv-code",

		// Native window backing colour. Must equal the dark app background in
		// frontend/src/lib/palette.json (#0a0907 = 10,9,7, "Deep Black" from
		// the Midnight Chocolate palette): the frontend
		// re-applies it on theme changes via WindowSetBackgroundColour, and a
		// pure black start flashed against the real canvas on every resize.
		// Go cannot import the JSON at compile time, so this pair is pinned by
		// this comment and covered by frontend/src/lib/theme.test.ts.
		BackgroundColour: options.NewRGB(10, 9, 7),

		Width:  1100,
		Height: 700,

		MinWidth:  800,
		MinHeight: 500,

		DisableResize: false,
		StartHidden:   false,

		Frameless: false,

		AssetServer: &assetserver.Options{
			Assets: assets,
		},

		// Connects Wails context setup to your App instance
		OnStartup: app.Startup,

		// Closing the window with dirty tabs must not lose the edits: Wails
		// webviews do not reliably fire `beforeunload`, so the guard lives on
		// the Go side (closeguard.go).
		OnBeforeClose: app.OnBeforeClose,

		// Safely tears down file system watchers, terminal sessions, language
		// servers and every long-running build/install task on exit. Gradle,
		// KPM and the Android build are cancelled here explicitly because
		// exec.CommandContext alone only kills the direct child - the daemon JVM
		// and compiler grandchildren used to outlive the app
		// (docs/AUDIT_SUGGESTIONS.md B7).
		OnShutdown: func(ctx context.Context) {
			app.StopWatcher()
			app.StopAllTerminals()
			app.StopAndroidMonitor()
			app.StopAllScrcpy()
			app.StopGradle()
			app.StopKPM()
			app.StopAndroidBuild()
			app.StopAllGoRuns()
			app.StopAllRustRuns()
			app.StopLSPBridge()
		},

		Bind: []interface{}{
			app,
		},
	})
	if err != nil {
		println("Error:", err.Error())
	}
}
