# Build and Run

## Desktop build

```sh
wails build
```

`wails.json`:

```json
{
  "name": "merv-code",
  "outputfilename": "merv-code",
  "frontend:install": "pnpm install",
  "frontend:build": "pnpm run build",
  "frontend:dev:watcher": "pnpm run dev --force",
  "frontend:dev:serverUrl": "auto"
}
```

What happens:

1. Wails runs `pnpm install` in `frontend/`.
2. Wails runs `pnpm run build` (Vite → `frontend/dist`).
3. Go compiles the root package, embedding `frontend/dist/*`.
4. Wails links the platform binary (`merv-code.exe` on Windows).

## Development run

```sh
wails dev
```

**Do not run automatically.** It starts a Vite dev server and a Wails dev process and
can disrupt an already-running app.

## Frontend-only workflow

```sh
pnpm --dir frontend install
pnpm --dir frontend run dev
pnpm --dir frontend run typecheck
pnpm --dir frontend run lint
pnpm --dir frontend run build
```

Vite config (`frontend/vite.config.ts`) uses `svgr`, `react`, and `tailwindcss`
plugins. Vite 8 + Tailwind 4 are used.

## Backend-only checks

```sh
go test ./...
go vet ./...
gofmt -l .
```

The root package needs `frontend/dist` to exist because of the embed directive.
On Linux, Wails links WebKitGTK; use the `webkit2_41` tag for WebKitGTK 4.1
(the Wails default is 4.0). `dev.sh` in the repo root wires up the local
pkg-config path used on hosts without system WebKitGTK dev packages.

## Embedding requirement

`main.go`:

```go
//go:embed all:frontend/dist/*
var assets embed.FS
```

This is a hard build dependency. CI or contributors must build the frontend before
compiling Go. A common failure is:

```text
main.go:12:12: pattern all:frontend/dist/*: no matching files found
```

## Production assets

- Frontend assets are embedded in the binary.
- `runtime/` (JDTLS, Kotlin LSP, jars, JBRs) is **not** embedded; it is resolved next
  to the executable, under `resources/runtime`, or from the working directory.
- If distributing, ensure the `runtime/` tree is installed alongside the binary even
  though Java/Kotlin are currently disabled, unless the bundles are removed.

## Packaging gaps

- No installer configuration (MSI/NSIS/pkg/deb).
- No code signing.
- No auto-update.
- No version metadata embedded in the binary.
- No reproducible build configuration documented.
- `.github/` has no workflows, so no automated build.

## Cross-platform status

| Platform | Build | Run | Terminal |
| --- | --- | --- | --- |
| Windows | Expected to work with Wails/WebView2 | Expected | Pseudo-console (via `go-pty`) |
| Linux | Works with WebKitGTK 4.1 + `-tags webkit2_41` | Works (needs a display) | PTY (via `go-pty`) |
| macOS | Works (WKWebView) | Works | PTY (via `go-pty`) |

See [`../PLATFORM/README.md`](../PLATFORM/README.md) and [`../BACKEND/TERMINAL.md`](../BACKEND/TERMINAL.md).

## Troubleshooting a failed build

1. Confirm `frontend/dist/index.html` exists.
2. Confirm `frontend/node_modules` is installed.
3. Confirm Wails CLI and Go versions.
4. Confirm the platform supports the root package (Linux needs the `webkit2_41` tag for WebKitGTK 4.1).
5. Check `wails-err.log`/`wails-out.log` if present.
6. Regenerate bindings if Go signatures changed.
