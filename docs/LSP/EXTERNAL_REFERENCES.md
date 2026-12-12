# External References

Official documentation for the external language servers used by MervCode.
Access date: 2026-12-10.

## gopls

- https://pkg.go.dev/golang.org/x/tools/gopls — API documentation.
- https://go.dev/gopls — user documentation.
- https://github.com/golang/tools/blob/master/gopls/README.md — project README.

Usage notes (from the repos): gopls is the official language server for Go.
The stdio mode is selected with the `-mode=stdio` flag; MervCode launches it
as `gopls -mode=stdio`.

## typescript-language-server

- https://github.com/typescript-language-server/typescript-language-server (README)
- https://github.com/typescript-language-server/typescript-language-server/blob/master/docs/configuration.md

Usage notes: run with `--stdio`. Install with
`npm install -g typescript typescript-language-server`. The server
delegates language intelligence to tsserver; the client may supply a
`tsserver.path` initialization option (MervCode does this as a fallback via
`typescript_lsp.go`).

## TypeScript / tsserver

- https://www.typescriptlang.org/docs/
- https://github.com/microsoft/TypeScript

## LSP specification

- https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/

## Planned servers (not yet integrated)

- JDTLS: https://www.eclipse.org/jdtls/
- Kotlin LSP: https://github.com/JetBrains/kotlin-lsp

Access date for all URLs: 2026-12-10.
