# File System, Search, and Git

All code in this document lives in `func.go` unless noted.

## Directory listing — `ReadDir`

- Returns immediate children as `types.FileItem` (name, absolute path, `isDir`).
- Does **not** recurse; the frontend lazily expands directories.
- Errors from `os.ReadDir` are returned to the caller.

## File read/write

| Function | Behavior |
| --- | --- |
| `ReadFile` | Reads a text file as a UTF-8 string. |
| `WriteFile` | Writes a string to disk (truncating). |
| `ReadFileBytes` | Returns raw bytes for binary consumers. |
| `ReadImageFile` | Returns a base64 data URI for image previews. |
| `InspectAndReadFile` | MIME/extension classification then returns `{category, content}`. |

### `InspectAndReadFile` classification

1. Opens the file and reads up to 512 bytes.
2. Empty file → `category: "editor"`, empty content.
3. Detects MIME with `http.DetectContentType`.
4. Classifies using MIME **and** extension:

| Condition | `category` | `content` |
| --- | --- | --- |
| `image/*` MIME, or `.svg`, `.ico`, `.webp` | `image` | base64 data URI |
| `video/*` | `video` | base64 data URI |
| `audio/*` | `audio` | base64 data URI |
| `application/pdf` or `.pdf` | `pdf` | base64 data URI |
| `.csv`, `.tsv`, `.xlsx`, `.xls` | `spreadsheet` | full text |
| No NUL byte in the first 512 bytes and valid UTF-8 | `editor` | full text |
| Otherwise | `binary` | empty (content deliberately not read) |

5. Text categories (`editor`, `spreadsheet`) are read in full with `os.ReadFile`.
   There is **no size cap**; a very large text file is loaded completely.
6. Media categories are read in full and base64-encoded into a `data:` URL.
7. Binary files are never read past the sniff buffer.

This lets the frontend route tabs to `Editor`, `ImageViewer`,
`SpreadSheetViewer`, the audio/video/PDF viewers, or a "binary can't be displayed"
placeholder without a second read (see `frontend/src/components/editor/FileViewer.tsx`).

## Mutations

| Function | Behavior |
| --- | --- |
| `CreateFile` | Creates an empty file; fails if parent missing. |
| `CreateFolder` | Creates a directory. |
| `DeletePath` / `Delete` | Removes a file or directory tree. |
| `RenamePath` / `Rename` | Moves/renames files or directories. |
| `moveFile`, `moveDir` | Internal helpers with cross-volume fallback. |

`Delete`/`Rename` are legacy aliases retained for compatibility. New UI code should
prefer the `*Path` variants.

## Recursive watcher

`StartWatcher(rootPath)`:

1. Stops any existing watcher.
2. Creates an `fsnotify.Watcher`.
3. Walks the tree, adding every directory except a skip list.
4. Starts a goroutine that:
   - Ignores `Chmod` events and `~` backup files.
   - Adds newly created directories recursively.
   - Debounces bursts with a 200 ms timer.
   - Emits `workspace-changed` with `{type, path}`.

Skip list (`shouldWatchWorkspaceDir`): `.git`, `node_modules`, `dist`, `build`,
`target`, `.gradle`, `.idea`, `.kotlin`, `wailsjs`.

Limitations:

- Only directories present at watch start (plus newly created ones) are watched.
- Files created inside an ignored directory are not observed.
- No debounce coalescing by path; the last event in a burst wins the timer.
- `StopWatcher`/`stopWatcherInternal` cancel the context and close the watcher.

## Workspace search — `SearchInWorkspace`

- Case-insensitive substring search.
- Iterative `filepath.Walk` with limits:
  - `maxSearchResults = 300`
  - `maxSearchFileMB = 4`
  - Skips a fixed directory set (`skippedSearchDirs`).
- Binary sniff: skips files whose first 512 bytes contain a NUL.
- Line scanner buffer: 64 KiB initial, 1 MiB max.
- Preview capped at 200 characters.
- Returns `types.SearchMatch{Path, Line, Column, Preview}`.

This is a literal text search, not regex and not a project-aware index. There is no
ripgrep dependency and no search cancellation token; a large tree can still consume
time until limits are reached.

## Git status — `GitStatus`

- Uses the system `git` binary via `exec.Command`.
- If git is absent → returns `{isRepo:false, files:[]}` with no error.
- `git rev-parse --is-inside-work-tree` decides `isRepo`.
- `git branch --show-current` supplies the branch (may be empty in detached HEAD).
- `git status --porcelain` is parsed into `{path, rel, status}`.
- Never returns an error for "not a repo"; the UI renders a clean state.

No staging, commit, diff, branch switching, or conflict handling is implemented.

## Image, media, PDF, and spreadsheet viewers

`InspectAndReadFile` feeds the viewers selected in
`frontend/src/components/editor/FileViewer.tsx`:

| Category | Viewer |
| --- | --- |
| `image` | `pages/ImageViewer.tsx` (zoom) |
| `video` | inline `<video controls>` |
| `audio` | inline `<audio controls>` |
| `pdf` | `<iframe>` |
| `spreadsheet` (CSV/TSV only) | `pages/SpreadSheetViewer.tsx` (read-only table + search) |
| `binary` | "Binary file can't be displayed" placeholder |
| `editor` | `pages/Editor.tsx` |

**Discrepancy:** `.xlsx` and `.xls` are classified as `spreadsheet` by the backend,
but `FileViewer` only mounts `SpreadSheetViewer` when the name ends in `.csv` or
`.tsv`. Spreadsheet files fall through to the Monaco `Editor`, which will render
binary garbage-looking text. Either classify them as `binary` or add a spreadsheet
parser.

These viewers are display-only; editing spreadsheets or PDFs is not supported.

## File links

`fileLinks.go` exposes existence/directory checks used by the Monaco link provider
(`frontend/src/editor/monaco/linkProvider.ts`). Links are resolved relative to the
current model and workspace root.

## Limits and edge cases

- File writes are not atomic (no temp-file + rename).
- No encoding detection beyond MIME sniffing; non-UTF-8 text may render incorrectly.
- Large text files are still fully loaded into memory and Monaco.
- `Delete` has no trash/recycle-bin integration; it is permanent.
