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

		// Native window backing colour; the frontend updates this on theme
		// changes, but black avoids a white webview flash on startup.
		BackgroundColour: options.NewRGB(0, 0, 0),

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

		// Safely tears down file system watchers and terminal sessions on exit
		OnShutdown: func(ctx context.Context) {
			app.StopWatcher()
			app.StopAllTerminals()
			app.StopAndroidMonitor()
			app.StopAllScrcpy()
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
