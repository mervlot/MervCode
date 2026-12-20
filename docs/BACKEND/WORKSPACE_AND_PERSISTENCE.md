# Workspace Resolution and Persistence

## Project-root resolution (`workspace.go`)

Purpose: give each language server a stable project root and working directory.

Algorithm for `ResolveProjectRoot(lang, filePath, fallbackRoot)`:

1. Convert `filePath` to an absolute, cleaned path (file need not exist).
2. Start from the file's parent directory.
3. Resolve `fallbackRoot` to an absolute existing directory; ignore empty or `"."`.
   The document directory is the fallback if no usable workspace root was supplied.
4. Look up the toolchain via `GetToolchain(lang)`.
   - Unknown language → error `no toolchain configured for <lang>`.
   - No markers → return fallback.
5. Walk upward from the file directory to the filesystem root, returning the first
   directory containing any marker file (regular file, not directory).
6. If none found, use the fallback.
7. Cache the result under `"<toolchainLang>::<fileDir>::<fallback>"`.

### Markers by registered toolchain

| Toolchain | Markers |
| --- | --- |
| `go` | `go.mod`, `go.work` |
| `typescript` | `tsconfig.json`, `jsconfig.json`, `package.json` |
| `java` | `pom.xml`, `build.gradle`, `build.gradle.kts`, `settings.gradle`, `settings.gradle.kts`, `kpm.json`, `kpm.lock`, `kpm.run` |
| `kotlin` | `build.gradle.kts`, `build.gradle`, `settings.gradle.kts`, `settings.gradle`, `kpm.json`, `kpm.lock`, `kpm.run` |

### Cache invalidation

`InvalidateWorkspaceCache()` clears the entire map. The frontend can call it after
operations that create/remove marker files (git checkout, `go mod init`, `npm init`,
pulling a branch). It is not called automatically by the watcher today.

### Why this matters

- LSP `rootUri`, working directory, and project configuration all depend on this.
- Because the search climbs to the filesystem root, opening a nested file still finds
  the enclosing project.
- Java/Kotlin LSP sessions resolve their nearest Gradle/Maven/KPM project root the
  same way as Go and TypeScript.

## Workspace state registry (`workspace_state.go`)

### Location

`.mervcode/workspaces.json`, resolved relative to the process working directory via
`workspaceStatePath()`. In a built app launched from a shortcut, this may be the
executable directory or the shortcut's "Start in" directory. The committed example
contains Windows paths.

### Shape

```json
{
  "version": 1,
  "lastOpenedRoot": "C:\\path\\to\\project",
  "projects": {
    "C:\\path\\to\\project": {
      "rootPath": "C:\\path\\to\\project",
      "name": "project",
      "activePath": "C:\\path\\to\\project\\src\\main.ts",
      "tabs": [
        {
          "name": "main.ts",
          "path": "C:\\path\\to\\project\\src\\main.ts",
          "content": "…",
          "category": "editor",
          "isDir": false
        }
      ],
      "openDirs": ["C:\\path\\to\\project\\src"],
      "toolchains": {
        "typescript": {
          "language": "typescript",
          "lsp": "typescript-language-server",
          "formatter": "prettier",
          "linter": "eslint",
          "markers": ["tsconfig.json", "jsconfig.json", "package.json"]
        }
      },
      "updatedAt": "2026-…"
    }
  }
}
```

### Functions

| Function | Behavior |
| --- | --- |
| `LoadWorkspaceRegistry` | Reads and returns the registry. |
| `ListRecentProjects` | Sorts projects by `updatedAt` descending. |
| `LoadProjectWorkspaceState` | Returns one project or a normalized empty state. |
| `SaveProjectWorkspaceState` | Upserts a project, updates `lastOpenedRoot` and `updatedAt` under a process-wide write lock (atomic read-modify-write). |
| `readWorkspaceRegistry` | Decodes the first JSON value, so trailing fragments from old writers are ignored; unreadable files are renamed to `.corrupt-<unix-time>` and replaced with an empty registry. |
| `writeWorkspaceRegistryUnlocked` | Marshal (indented), write to a temp file, `fsync`, then rename over the registry — atomic. |
| `newProjectWorkspaceState` | Creates a state with default toolchains. |
| `normalizeProjectWorkspaceState` | Cleans paths, dedupes tabs/dirs, fills defaults. |
| `normalizePathList` | Dedupes/sorts path lists. |
| `defaultWorkspaceToolchains` | Seeds toolchain metadata from the live registry — only `go` and `typescript` today, since Java/Kotlin are disabled. |

### Persistence split

| Data | Where | Why |
| --- | --- | --- |
| Theme | `localStorage["mervcode:theme"]` | Purely UI. |
| Editor/terminal settings | `localStorage["mervcode:editorSettings"]` | Large schema, UI-owned. |
| Last root | `localStorage["mervcode.last-root-path"]` | Fast startup hint. |
| Project tabs/open dirs/content | `.mervcode/workspaces.json` | Backend survives WebView storage clearing. |
| Legacy workspace blob | `localStorage["mervcode.workspace-state"]` | Read-only fallback for older builds. |

### Caveats

- Tab content is persisted. Very large open files can bloat the registry.
- Absolute paths make the registry non-portable across machines.
- Concurrent writes are not locked across processes; two app instances can clobber
  each other.
- The file lives in the repo when the app is launched with the repo as CWD, which can
  cause it to be committed (as in this repository).
