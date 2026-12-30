# MervCode Workbench Shell + shadcn/ui Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace MervCode's hand-rolled shell and small UI controls with `vscode-workbench` layout primitives plus MervCode-themed shadcn/ui components, fully redesign the terminal panel (including an always-downward profile dropdown), and migrate dirty-tab discard and Reveal-in-Explorer flows, while keeping all IDE functionality on React 19.

**Architecture:** `WorkbenchShell`, `TitleBar`, and `ResizablePane` from `vscode-workbench@0.1.3` own the workbench frame/sash layout; every interactive control is a shadcn/ui (Radix + cmdk) component restyled to MervCode's existing Tailwind tokens, with `lucide-react` icons for new chrome. MervCode's hooks/state (`Home`, `useTabManager`, `useFileOps`, `useEditorSettings`, `persistence.ts`) remain the single source of truth; terminals and Monaco editors stay mounted while panels hide/maximize via CSS. Dirty-tab close uses a deferred `pendingDiscard` state with a shadcn `AlertDialog`; Reveal in Explorer uses a state-driven `{ path, nonce }` request instead of a window event.

**Tech Stack:** React 19, TypeScript 6 (strict, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`), Vite 8, Tailwind CSS 4, shadcn/ui (Radix primitives + `cmdk` + `lucide-react`), `vscode-workbench@0.1.3` (layout primitives + four CSS files only), xterm 6, Monaco 0.52, Wails v2 Go backend (unchanged).

**Spec:** `docs/superpowers/specs/2026-12-29-vscode-workbench-ui-design.md` (read it with this plan; it contains the approved token mapping, layout, and full behavior contracts).

## Global Constraints

- **Do not commit or create branches** (AGENTS.md); leave all edits uncommitted. Do not run `wails dev`, watchers, or long-running servers.
- Use **pnpm** for all frontend commands (`pnpm --dir frontend ...` for scripts; shadcn CLI `pnpm dlx` from `frontend/`). Do not use npm.
- **No frontend test runner exists; do not add one.** Verification is typecheck, build, Biome on touched files, guard commands, and the manual checklist; do not claim runtime verification not performed.
- Preserve pre-existing uncommitted `wails.json` (`--host` edit) and the design/plan docs. The old uncommitted `bottom-0` terminal profile menu edit is intentionally superseded by the shadcn dropdown.
- Keep Go backend, `frontend/wailsjs/` bindings, `main.go` `Frameless: false`, `frontend/pnpm-workspace.yaml`, and `AGENTS.md` untouched. No Go files planned; if any change, run `gofmt` and `go test ./...`.
- React 19 required by `vscode-workbench` (`react >=19`); keep strict TS flags and `import type` usage. Never pass `prop={undefined}` where an optional prop with `exactOptionalPropertyTypes` forbids it; use conditional spread or include `undefined` in the prop type.
- `vscode-workbench@0.1.3` exact pin. Import only `{ WorkbenchShell, TitleBar, ResizablePane }` from `vscode-workbench/react` and only these CSS files: `styles/tokens.css`, `styles/shell.css`, `styles/title-bar.css`, `styles/resizable-pane.css`. Never import the root package/preset, `useWorkbenchStore`, `VSCodeWorkbench`, `elements/all`, `global.css`, or upstream interactive component CSS (`menu-bar`, `activity-bar`, `tab-strip`, `panel`, `status-bar`, `context-menu`, `sidebar`, `icon-button`). Do not add `@vscode-elements/elements` or `@vscode/codicons` to root `package.json` or import them in `src/`; pnpm auto-installing them transitively in `node_modules`/`pnpm-lock.yaml` is accepted (see spec §5.1). Do not add codicon assets/fonts.
- Do not import shadcn's default palette or redefine MervCode's `--color-accent`/`--color-primary`/`--color-secondary` Tailwind mappings. Restyle generated `src/components/ui/*.tsx` classes to MervCode tokens per spec §5.3; never global-replace `bg-accent` in existing app code (it means brand blue there).
- Never unmount `TerminalPanel`/PTYs on hide or unmount Monaco editors on panel maximize. Never pass `panelMaximized={true}` to `WorkbenchShell` (its implementation renders `{null}` for children); use the custom `merv-panel-maximized` class + CSS hide. Always keep the bottom `ResizablePane` mounted (hide with `.merv-panel-hidden`, not `panel={undefined}`).
- Keep MervCode visual identity: pure black dark canvas `#000000`, brand accent `#3b82f6`; light `#ffffff` canvas, `#fafafa` chrome, `#0078d4` accent; flat surfaces, no gradients/glows; Monaspace editor font.
- Preserve all existing keyboard shortcuts, persistence, lifecycle (`pagehide`/`beforeunload`), Wails calls, LSP/PTY behavior, and dirty-tab active fallback/`editorRefs` cleanup. `beforeunload` stays browser-native; all other confirm/prompt/alert dialogs become shadcn `AlertDialog`/`Dialog`.
- Leave dead legacy `Workspace.tsx` / `Footer.tsx` untouched (not imported); do not include them in raw-control migration or destructive cleanup.
- Use **lucide-react** for all new shell/terminal/dialog icons; keep existing `bootstrap-icons` inside migrated panels/controls where present (no repo-wide icon swap).
- Verification commands used throughout:
  - Typecheck: `pnpm --dir frontend run typecheck` — zero errors.
  - Build: `pnpm --dir frontend run build` — exit 0.
  - Touched lint: `pnpm --dir frontend exec biome check <frontend-relative paths>` — clean for touched/new files (full `pnpm --dir frontend run lint` may show pre-existing repo issues; report separately, do not mass-format).
  - Final Go check: `go test ./...` from repo root.

## Review Focus

The spec implies these failure modes that the automated checks cannot fully exercise; each is pinned to the owning task's verification step and the final manual checklist:

1. **Unmounting PTYs/Monaco on panel hide or maximize** — closing the terminal or maximizing the bottom panel must preserve live PTY sessions/scrollback and Monaco tabs/undo state. Pinned in Task 7 (props/behavior) and Task 9 (no `panelMaximized` prop, no conditional panel slot, `TerminalPanel` always rendered in Home); guard + manual check in Task 19.
2. **Terminal profile menu flipping upward or being clipped** — with a short terminal panel or small window, the menu must still render below the trigger, scrolling internally rather than flipping. Pinned in Task 7 (`avoidCollisions={false}`, trigger-rect `maxHeight`, no `absolute bottom-0`); guard + manual check.
3. **Dirty-tab close paths bypassing the AlertDialog or breaking active-tab fallback/editorRefs cleanup** — every close entry point (button, middle-click, `Ctrl+W`, context-menu Close/Others/To Right/All, close-all) must show the dialog for dirty tabs and close immediately for clean tabs while preserving tab selection/cleanup. Pinned in Tasks 5–6; guard (no native `confirm`) + manual check.
4. **Reveal in Explorer lost on collapsed sidebar / non-Explorer tab / cold async root / repeated reveal** — the event-before-mount race must be gone and revealing the same path twice must work. Pinned in Task 10 (`revealRequest` prop/effect with nonce + root readiness); guard (no `reveal-in-explorer`) + manual check.
5. **shadcn token collision or unthemed portals** — generated components must not silently mean different colors (`bg-primary`/`bg-accent`/`bg-secondary`/`bg-muted` etc.), and portaled menus/dialogs/selects must follow dark/light theme tokens. Pinned in Tasks 2–3 (restyle + bridge + guards) and verified in manual theme checks.

---

### Task 1: React 19 upgrade (isolated before UI deps)

**Files:**
- Modify: `frontend/package.json`, `frontend/pnpm-lock.yaml`
- Modify as needed: existing `frontend/src/**/*.ts(x)` with React 19 type errors only

**Interfaces:**
- Consumes: none
- Produces: React 19 runtime/types baseline for all later tasks.

- [ ] **Step 1: Install React 19 and matching types**

Run:
```sh
pnpm --dir frontend add react@^19 react-dom@^19
pnpm --dir frontend add -D @types/react@^19 @types/react-dom@^19
```

- [ ] **Step 2: Run typecheck and fix only React 19 errors**

Run: `pnpm --dir frontend run typecheck`
Expected: initial errors caused by React 19 typings. Fix only:
- Global `JSX` namespace removed -> use `React.JSX.Element` or `import type { JSX } from "react"`.
- `useRef<T>()` with no argument -> pass `null`/`undefined` (find with `rg -n 'useRef<[^>]+>\(\)' frontend/src`).
- Ref callbacks returning a value -> use block bodies `ref={(el) => { ... }}`.
- `ReactDOM.createRoot` is already used in `main.tsx`; do not refactor unrelated code.

- [ ] **Step 3: Verify old UI still typechecks, builds, and touched files pass Biome**

Run:
```sh
pnpm --dir frontend run typecheck
pnpm --dir frontend run build
pnpm --dir frontend exec biome check <touched files>
```
Expected: typecheck zero errors; build succeeds.

---

### Task 2: Install `vscode-workbench` + shadcn/ui bootstrap and MervCode token restyle

**Files:**
- Modify: `frontend/package.json`, `frontend/pnpm-lock.yaml`, `frontend/tsconfig.json`, `frontend/vite.config.ts`, `frontend/src/index.css`
- Create: `frontend/components.json`, `frontend/src/lib/utils.ts`, `frontend/src/components/controls/SelectField.tsx`, generated `frontend/src/components/ui/*.tsx`
- Move (temporary, to avoid Windows case collisions): `frontend/src/components/ui/{Select,Slider,Toggle}.tsx` -> `frontend/src/components/ui-legacy/{Select,Slider,Toggle}.tsx`
- Modify temporary import: `frontend/src/components/editor/SettingsPanel.tsx` (imports from `../ui-legacy/...` until Task 12)

**Interfaces:**
- Produces:
  ```ts
  // src/lib/utils.ts
  export function cn(...inputs: import("clsx").ClassValue[]): string;

  // src/components/controls/SelectField.tsx
  export interface SelectFieldOption { value: string; label: string; }
  export const EMPTY_SELECT_VALUE = "__empty__";
  export interface SelectFieldProps {
    value: string;
    onValueChange: (value: string) => void;
    options: SelectFieldOption[];
    placeholder?: string;
    disabled?: boolean;
    className?: string;
    id?: string;
    "aria-label"?: string;
  }
  export function SelectField(props: SelectFieldProps): JSX.Element;
  // Radix forbids SelectItem value=""; map "" <-> EMPTY_SELECT_VALUE internally.
  ```
- Produces restyled shadcn primitives under `@/components/ui/*` for all later tasks (Button/Menubar/DropdownMenu/ContextMenu/Select/Slider/Switch/Dialog/AlertDialog/Input/Textarea/Tabs/Tooltip/ScrollArea/Separator/Badge/Command).

- [ ] **Step 1: Install dependencies**

Run:
```sh
pnpm --dir frontend add vscode-workbench@0.1.3 class-variance-authority clsx tailwind-merge tw-animate-css
pnpm --dir frontend add -D @types/node
```
Expected: `vscode-workbench` resolves to `0.1.3`. Do **not** add `@vscode-elements/elements`/`@vscode/codicons` to `frontend/package.json`. Confirm any transitive peer resolution via `pnpm --dir frontend why @vscode-elements/elements` and record it as accepted per spec §5.1; do not edit `frontend/pnpm-workspace.yaml`.

- [ ] **Step 2: Add `@/` alias, `components.json`, `cn`, and `SelectField`**

- `frontend/tsconfig.json`: add `"baseUrl": "."`, `"paths": { "@/*": ["./src/*"] }`.
- `frontend/vite.config.ts`: add `resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } }` (import `fileURLToPath` from `node:url`).
- Create `frontend/components.json` with style `new-york`, `rsc: false`, `tsx: true`, tailwind `{ "config": "", "css": "src/index.css", "baseColor": "neutral", "cssVariables": true, "prefix": "" }`, `iconLibrary: "lucide"`, aliases `components: "@/components"`, `utils: "@/lib/utils"`, `ui: "@/components/ui"`, `lib: "@/lib"`, `hooks: "@/hooks"`.
- Create `frontend/src/lib/utils.ts` with `cn` using `clsx` + `twMerge`.
- (`SelectField.tsx` is created in Step 4 after shadcn's `select` component exists.)

- [ ] **Step 3: Move old uppercase controls before shadcn generation**

Move `Select.tsx`, `Slider.tsx`, `Toggle.tsx` to `frontend/src/components/ui-legacy/` and update only `SettingsPanel.tsx` imports to `../ui-legacy/...`. Verify with `rg -n "components/ui/(Select|Slider|Toggle)|/ui/(Select|Slider|Toggle)" frontend/src` that only `ui-legacy` imports remain. These files are deleted in Task 12 after SettingsPanel migration.

- [ ] **Step 4: Generate shadcn components and add animation import**

From `frontend/` run:
```sh
pnpm dlx shadcn@latest add --yes button menubar dropdown-menu context-menu select slider switch dialog alert-dialog input textarea tabs tooltip scroll-area separator badge command
```
- Keep generated files under `frontend/src/components/ui/` (lowercase kebab-case).
- In `frontend/src/index.css`, add `@import "tw-animate-css";` immediately after `@import "tailwindcss";`.
- If the CLI adds shadcn `:root`/`--primary`/`--accent`/`--secondary` palette variables or sidebar/chart blocks, revert those CSS additions; keep only our existing MervCode tokens + `tw-animate-css` import.
- Create `frontend/src/components/controls/SelectField.tsx` implementing the `SelectField` interface with shadcn `Select` (`SelectTrigger`/`SelectValue`/`SelectContent`/`SelectItem`), mapping empty-string options/values through `EMPTY_SELECT_VALUE`; compact trigger `className` merged via `cn`, disabled/placeholder/aria passthrough.

- [ ] **Step 5: Restyle generated shadcn components to MervCode tokens**

Edit only class strings in `frontend/src/components/ui/*.tsx` (never global app files):
- `bg-background`/`text-foreground` -> `bg-canvas`/`text-primary`; `bg-card`/`bg-popover` -> `bg-surface` + `text-primary`.
- Default primary button `bg-primary text-primary-foreground` -> `bg-accent text-white` (hover `hover:bg-accent-strong`).
- `bg-secondary text-secondary-foreground` -> `bg-surface-2 text-primary`; shadcn hover/active `bg-accent text-accent-foreground` -> `bg-hover text-primary`.
- `bg-muted` -> `bg-hover` or `bg-surface-2`; `text-muted-foreground` -> `text-tertiary`; `placeholder:text-muted-foreground` -> `placeholder:text-faint`.
- `bg-destructive`/`text-destructive`/`text-destructive-foreground` -> `bg-danger`/`text-danger`/`text-white`.
- `border-border`/`border-input`/`divide-border` -> `border-subtle`/`border-subtle-strong`/`divide-subtle`; `ring-ring`/`border-ring` -> `ring-accent`/`border-accent`.
- `bg-input/...` -> `bg-surface-2/...`; overlay `shadow-lg`/`shadow-md` -> `shadow-app`; prefer MervCode dense radii/dimensions (`rounded`, compact heights for buttons/inputs/select triggers/dropdown items; default Button `h-8 px-3 text-[12px]`, compact icon `size-7`/call-site overrides).
- Also remove every other shadcn palette token left by the generator, including variants and `dark:`/`data-[variant=destructive]`/`aria-invalid` modifiers: `text-foreground`/`text-card-foreground`/`text-popover-foreground`, `text-accent-foreground`, `border-ring`/`ring-offset-background`, `bg-input` (even without a `/` opacity suffix), `bg-foreground`/`text-background` (e.g. Tooltip), `border-destructive`/`ring-destructive`, and `bg-sidebar*`/`chart-*` if any. Map them to the MervCode table above (for Tooltip use `bg-surface-2 text-primary` or `bg-hover text-primary`; for `dark:` variants drop/replace with MervCode tokens; destructive focus/ring states use `danger`/`accent` tokens).
- Reconcile focus: ensure exactly one visible focus indicator. Prefer keeping MervCode's global `:where(button, ...):focus-visible` outline and removing duplicate `focus-visible:ring-*` classes on shadcn primitives, or scope the global rule to exclude `[data-slot]` elements and keep shadcn rings; do not leave double rings.
- Keep Radix structure, `data-slot` attributes, `cva` variants, and accessibility semantics intact.

- [ ] **Step 6: Verify bootstrap and guards**

Run:
```sh
pnpm --dir frontend run typecheck
pnpm --dir frontend run build
pnpm --dir frontend exec biome check src/lib/utils.ts src/components/controls/SelectField.tsx src/components/ui src/index.css tsconfig.json vite.config.ts
rg -n "bg-background|text-foreground|bg-card|text-card-foreground|bg-popover|text-popover-foreground|bg-primary|text-primary-foreground|bg-secondary|text-secondary-foreground|bg-muted|text-muted-foreground|text-accent-foreground|bg-destructive|text-destructive|border-border|border-input|border-ring|ring-ring|ring-offset-background|bg-input|bg-foreground|text-background|border-destructive|ring-destructive|sidebar|chart-" frontend/src/components/ui
rg -n -- "--primary:|--accent:|--secondary:|--muted:|--destructive:" frontend/src/index.css
```
Expected: typecheck/build pass; Biome clean on touched/new files; first `rg` zero matches in generated UI files (the restyled Button's brand `bg-accent`/`text-white` is allowed; only shadcn's palette tokens above must be gone); second `rg` shows no newly added shadcn palette variable definitions (existing MervCode `--accent`-prefixed theme mappings may match `--accent-...`; inspect and ensure no shadcn `:root` palette block was added). Confirm no `frontend/src/components/ui/{Select,Slider,Toggle}.tsx` uppercase files exist.

---

### Task 3: Workbench CSS bridge and stylesheet import order

**Files:**
- Create: `frontend/src/styles/workbench-theme.css`
- Modify: `frontend/src/main.tsx`

**Interfaces:**
- Produces CSS classes used by later tasks: `.merv-workbench-root`, `.merv-editor-column`, `.merv-panel-hidden`, `.merv-panel-maximized` effect (`.workbench.merv-panel-maximized .merv-editor-column { display: none; }`), `.merv-sidebar-panel`, `.resizable-pane--bottom` flex chain for `.merv-terminal`, `.merv-terminal`, `.is-resizing` pointer-events guard.

- [ ] **Step 1: Wire CSS imports in `frontend/src/main.tsx`**

Import in this order before app code:
1. `vscode-workbench/styles/tokens.css`
2. `vscode-workbench/styles/shell.css`
3. `vscode-workbench/styles/title-bar.css`
4. `vscode-workbench/styles/resizable-pane.css`
5. `./index.css`
6. `./styles/workbench-theme.css`

Keep existing `bootstrap-icons` CSS, tracing/logging side-effect ordering, and `createRoot` bootstrapping intact. Never import `vscode-workbench/styles/global.css`/`sidebar.css`/other upstream CSS.

- [ ] **Step 2: Create `workbench-theme.css`**

Define, in this order:
- `:root` geometry/fonts: `--app-titlebar-height: 36px`, `--app-statusbar-height: 24px`, `--app-tabs-height: 35px`, `--app-activitybar-width: 48px`, `--app-font-ui` matching MervCode's existing body font stack, `--app-font-mono: "Monaspace Argon", ui-monospace, monospace` (match existing editor default), `--app-radius: 4px`.
- `:root[data-theme="dark"], :root[data-theme="light"]` VS Code token bridge: `--vscode-font-family: var(--app-font-ui)`, `--vscode-editor-font-family: var(--app-font-mono)`, and mapping `--vscode-foreground`, `--vscode-descriptionForeground`, `--vscode-focusBorder`, `--vscode-toolbar-hoverBackground`, `--vscode-titleBar-activeBackground`, `--vscode-titleBar-activeForeground`, `--vscode-titleBar-inactiveBackground`, `--vscode-titleBar-border`, `--vscode-activityBar-foreground`, `--vscode-input-background`, `--vscode-input-foreground`, `--vscode-input-border`, `--vscode-editor-background`, `--vscode-editor-foreground`, `--vscode-sash-hoverBorder`, `--vscode-panel-border`, `--vscode-editorGroup-border`, `--app-border`, `--app-panel-border`, `--app-shadow` to existing MervCode vars (`--text-primary`, `--text-tertiary`, `--border-focus`, `--bg-hover`, `--bg-panel`, `--border`, `--bg-surface`, `--border-strong`, `--bg-canvas`, `--accent`, `--shadow-color`), following spec §6.2's exact values. Verify variable names exist in `index.css`; use only existing ones (read `index.css` before writing).
- Layout helpers:
  - `.merv-workbench-root { width: 100%; height: 100dvh; overflow: hidden; background: var(--bg-canvas); color: var(--text-primary); }`
  - `.merv-editor-column { display: flex; flex-direction: column; flex: 1 1 auto; min-width: 0; min-height: 0; background: var(--bg-canvas); }`
  - `.merv-panel-hidden { display: none !important; }`
  - `.workbench.merv-panel-maximized .merv-editor-column { display: none; }`
  - `.merv-sidebar-panel { height: 100%; min-height: 0; overflow: hidden; }`
  - `.resizable-pane--bottom { display: flex; flex-direction: column; }`
  - `.resizable-pane--bottom > .merv-terminal { flex: 1 1 auto; min-height: 0; width: 100%; }`
  - `.is-resizing .monaco-editor, .is-resizing .xterm { pointer-events: none; }`
  - Keep `.merv-panel` helper only if used (do not set `height: 100%` that fights ResizablePane inline height).
  - Optional shared terminal tab/active-indicator classes if used by Task 7.

- [ ] **Step 3: Verify CSS build and import guards**

Run:
```sh
pnpm --dir frontend run typecheck
pnpm --dir frontend run build
pnpm --dir frontend exec biome check src/main.tsx src/styles/workbench-theme.css
rg -n "vscode-workbench" frontend/src
```
Expected: build passes; `rg` shows only the four allowed CSS imports (and later allowed React primitive imports); no `global.css`/`sidebar.css`/preset imports.

---

### Task 4: Shared paths, command model, and menus

**Files:**
- Create: `frontend/src/workbench/paths.ts`
- Create: `frontend/src/workbench/commands.ts`

**Interfaces:**
- Produces:
  ```ts
  // src/workbench/paths.ts
  export interface RevealRequest { path: string; nonce: number; }
  export function relativePath(path: string, rootPath?: string | null): string;
  export function workspaceNameFromPath(rootPath?: string | null): string | null;

  // src/workbench/commands.ts
  import type { Dispatch, SetStateAction } from "react";
  import type { ThemeMode } from "../contexts/ThemeContext";
  import type { FileTab } from "../types";

  export interface ShellCommand {
    id: string;
    label: string;
    category?: string;
    shortcut?: string;
    icon?: string;
    run: () => void;
  }
  export interface ShellMenuLayoutItem { id: string; separatorBefore?: boolean; }
  export interface ShellMenuLayout { id: "file" | "view" | "navigate" | "developer"; label: string; items: ShellMenuLayoutItem[]; }
  export const SHELL_MENU_LAYOUT: readonly ShellMenuLayout[];
  export interface ShellCommandParams {
    tabs: FileTab[];
    activePath: string | null;
    sidebarCollapsed: boolean;
    terminalOpen: boolean;
    theme: ThemeMode;
    setActiveTab: Dispatch<SetStateAction<string>>;
    setActivePath: Dispatch<SetStateAction<string | null>>;
    setSidebarCollapsed: Dispatch<SetStateAction<boolean>>;
    setTerminalOpen: Dispatch<SetStateAction<boolean>>;
    setPaletteOpen: Dispatch<SetStateAction<boolean>>;
    toggleTheme: () => void;
    saveActiveFile: () => Promise<void>;
    closeTab: (path: string) => void;
    closeAllTabs: () => void;
    openSettings: () => void;
    openFolder: () => void;
    toggleDevTools: () => void;
  }
  export function buildShellCommands(params: ShellCommandParams): ShellCommand[];
  ```
- Menu layout exactly: File = `open-folder`, `save-file`, sep `close-tab`, `close-all-tabs`, sep `quit`; View = `toggle-sidebar`, `toggle-terminal`, `toggle-theme`, sep `command-palette`; Navigate = `show-explorer`, `go-to-search`, `go-to-source-control`, sep `open-settings`; Developer = `toggle-lsp-inspector`, sep `show-android`, `show-jvm`, `show-go`, `show-rust`, `show-cpp`.
- Command IDs preserved from existing palette: `toggle-terminal`, `toggle-sidebar`, `toggle-theme`, `save-file`, `close-tab`, `close-all-tabs`, `go-to-search`, `go-to-source-control`, `open-settings`, `open-folder`, `toggle-lsp-inspector`, `goto-${t.path}`; added: `command-palette`, `quit`, `show-explorer`, `show-android`, `show-jvm`, `show-go`, `show-rust`, `show-cpp`.

- [ ] **Step 1: Implement `paths.ts`**

Move logic from `Header.tsx`: `relativePath` strips normalized root prefix + leading slash; `workspaceNameFromPath` returns last path segment or null. Export `RevealRequest`.

- [ ] **Step 2: Implement `commands.ts`**

- Build commands with these exact labels/categories/shortcuts (moved from `Header.tsx`, preserving dynamic labels; only real shortcuts `Ctrl+S`, `Ctrl+W`, `Ctrl+B`, `Ctrl+\``, `Ctrl+Shift+P`, `Ctrl+,`, `Ctrl+Shift+L`; no `Ctrl+O`, no placeholder action):
  - `toggle-terminal`: label `terminalOpen ? "Close Terminal" : "Open Terminal"`, category `"View"`, shortcut ``"Ctrl+`"``, icon `"terminal"`.
  - `toggle-sidebar`: `sidebarCollapsed ? "Show Sidebar" : "Hide Sidebar"`, `"View"`, `"Ctrl+B"`, `"layout-sidebar"`.
  - `toggle-theme`: `theme === "dark" ? "Switch to Light" : "Switch to Dark"`, `"Appearance"`, no shortcut, `"circle-half"`.
  - `save-file`: `"Save Active File"`, `"File"`, `"Ctrl+S"`, `"floppy"`; run `() => void saveActiveFile()`.
  - `close-tab`: `"Close Active Tab"`, `"File"`, `"Ctrl+W"`, `"x-lg"`; run only when `activePath`: `if (activePath) closeTab(activePath)`.
  - `close-all-tabs`: `"Close All Tabs"`, `"File"`, no shortcut, `"x-lg"`; run `closeAllTabs`.
  - `go-to-search`: `"Search in Workspace"`, `"Navigate"`, no shortcut, `"search"`; run `setSidebarCollapsed(false); setActiveTab("search")`.
  - `go-to-source-control`: `"Source Control"`, `"Navigate"`, no shortcut, `"git"`; run `setSidebarCollapsed(false); setActiveTab("source-control")`.
  - `open-settings`: `"Open Settings"`, `"Navigate"`, `"Ctrl+,"`, `"gear"`; run `openSettings`.
  - `open-folder`: `"Open Folder"`, `"File"`, no shortcut, `"folder2-open"`; run `openFolder`.
  - `toggle-lsp-inspector`: `"Toggle LSP Inspector"`, `"Developer"`, `"Ctrl+Shift+L"`, `"bug"`; run `toggleDevTools`.
  - `goto-${t.path}` per open tab: label `t.name`, category `"Go to File"`, icon `"file-earmark"`, run `() => setActivePath(t.path)`.
  - New: `command-palette` (`"Command Palette"`, `"View"`, `"Ctrl+Shift+P"`, `"search"`; run `() => setPaletteOpen(true)`); `quit` (`"Quit"`, `"File"`; run `() => window.dispatchEvent(new CustomEvent("mervcode:quit"))`); `show-explorer` (`"Explorer"`, `"Navigate"`; run `setSidebarCollapsed(false); setActiveTab("explorer")`); `show-android`/`show-jvm`/`show-go`/`show-rust`/`show-cpp` (labels `"Android"`/`"Java & Kotlin"`/`"Go"`/`"Rust"`/`"C/C++"`, category `"Developer"`, run `setSidebarCollapsed(false); setActiveTab("android" | "jvm" | "go" | "rust" | "cpp")`).
- `SHELL_MENU_LAYOUT` as exact list above (Navigate reuses `go-to-search`/`go-to-source-control`; no duplicate search/source-control command IDs).

- [ ] **Step 3: Verify**

Run:
```sh
pnpm --dir frontend run typecheck
pnpm --dir frontend exec biome check src/workbench/paths.ts src/workbench/commands.ts
```
Expected: pass. (No visual change yet.)

---

### Task 5: `useTabManager` deferred dirty discard + reorder + `DiscardChangesDialog`

**Files:**
- Modify: `frontend/src/hooks/useTabManager.ts`, `frontend/src/pages/Home.tsx`
- Create: `frontend/src/components/editor/DiscardChangesDialog.tsx`

**Interfaces:**
- Produces:
  ```ts
  export type PendingDiscardKind = "close" | "close-others" | "close-right" | "close-all";
  export interface PendingDiscard {
    kind: PendingDiscardKind;
    path?: string;
    dirtyPaths: string[];
    names: string[];
  }
  export function reorderTabsByPath(tabs: FileTab[], sourcePath: string, targetPath: string): FileTab[];
  // Hook additions/changes:
  reorderTabs: (sourcePath: string, targetPath: string) => void;
  pendingDiscard: PendingDiscard | null;
  confirmPendingDiscard: () => void;
  cancelPendingDiscard: () => void;
  // Remove confirmDiscard.
  ```
- `DiscardChangesDialog` props: `{ pending: PendingDiscard | null; onCancel: () => void; onConfirm: () => void }`.

- [ ] **Step 1: Add `reorderTabsByPath` and `reorderTabs`**

Move the existing index-adjustment math from `handleTabDrop` into exported pure `reorderTabsByPath(list, sourcePath, targetPath)` returning unchanged list if source/target missing/equal; `reorderTabs` updates tabs via functional `setTabs(prev => reorderTabsByPath(prev, source, target))`. Route existing drag-drop handler through the helper temporarily (drag state remains until Task 6 cleanup so old `TabBar` still compiles).

- [ ] **Step 2: Implement deferred close flow**

- Replace `confirmDiscard`/`window.confirm` with `pendingDiscard` state + internal `requestClose(kind, paths, path?)`.
- If `dirtyPaths.length === 0`, execute close immediately via shared internal `performCloseTab/Others/ToRight/All` helpers preserving exact existing logic: next active path fallback for close/closeTabsToRight, `setTabs`, `setActivePath`, `editorRefs.current` deletion for closeTab.
- If dirty, set pending descriptor with display names (`tabs.find(...)?.name ?? p`), do not modify tabs yet. Under `exactOptionalPropertyTypes`, include `path` only via conditional spread when relevant (or type it `path: string | undefined`).
- `closeTab`, `closeOthers`, `closeTabsToRight`, `closeAllTabs` call `requestClose`; keep temporary `setContextMenu(null)` inside close helpers until Task 6 removes the old context menu state (do not introduce new context menu logic).
- `confirmPendingDiscard` clears pending and performs the descriptor's operation against current tabs/activePath; `cancelPendingDiscard` clears pending only. Export both + `pendingDiscard`; remove `confirmDiscard`.

- [ ] **Step 3: Create `DiscardChangesDialog.tsx` and wire in `Home.tsx`**

Use shadcn `AlertDialog`:
- controlled `open={pending !== null}`; `onOpenChange={(open) => { if (!open) onCancel(); }}`
- `AlertDialogTitle`: "Discard unsaved changes?"
- `AlertDialogDescription`: for 1 dirty path `"<name>" has unsaved changes. Discard them?`, for multiple `<n> files have unsaved changes (<names>). Discard them?` (truncate long list sensibly)
- `AlertDialogCancel` "Keep editing" -> `onCancel`; `AlertDialogAction` destructive "Discard changes" -> `onConfirm`.
Render `<DiscardChangesDialog pending={tab.pendingDiscard} onCancel={tab.cancelPendingDiscard} onConfirm={tab.confirmPendingDiscard} />` in `Home` (inside fragment, alongside settings overlay).

- [ ] **Step 4: Verify**

Run:
```sh
pnpm --dir frontend run typecheck
pnpm --dir frontend run build
pnpm --dir frontend exec biome check src/hooks/useTabManager.ts src/pages/Home.tsx src/components/editor/DiscardChangesDialog.tsx
rg -n "window\.confirm|\bconfirm\(|confirmDiscard" frontend/src/hooks/useTabManager.ts
```
Expected: pass; `rg` zero matches. Manual check: dirty tab close via `Ctrl+W`/close button/middle-click/context menu Close All shows AlertDialog; Cancel keeps tabs unchanged; Discard closes with proper fallback; clean tab closes immediately; Escape/overlay = Keep editing.

---

### Task 6: `EditorTabs` shadcn tab strip with ContextMenu; remove old tab components/drag/context hook state

**Files:**
- Create: `frontend/src/components/editor/EditorTabs.tsx`
- Modify: `frontend/src/components/editor/EditorArea.tsx`, `frontend/src/pages/Home.tsx`, `frontend/src/hooks/useTabManager.ts`
- Delete: `frontend/src/components/editor/TabBar.tsx`, `frontend/src/components/editor/TabContextMenu.tsx`

**Interfaces:**
- Produces:
  ```ts
  interface EditorTabsProps {
    tabs: FileTab[];
    activePath: string | null;
    isDirty: (path: string) => boolean;
    showIcons: boolean;
    onTabClick: (path: string) => void;
    onTabClose: (path: string) => void;
    onCloseOthers: (path: string) => void;
    onCloseToRight: (path: string) => void;
    onCloseAll: () => void;
    onRevealInExplorer: (path: string) => void;
    onCopyPath: (path: string) => void;
    onReorder: (sourcePath: string, targetPath: string) => void;
  }
  ```
- `useTabManager` removes `ContextMenuState`, `contextMenu`, `setContextMenu`, `handleContextMenu`, `draggedTabPath`, `dropTargetPath`, `handleTabDragStart/Over/Drop/End`; close helpers no longer call `setContextMenu(null)`. `EditorAreaProps` gains `onReorderTabs: (sourcePath: string, targetPath: string) => void` and drops removed tab/context/drag props.

- [ ] **Step 1: Implement `EditorTabs.tsx`**

- Single strip `div` height ~35px (`h-9`), `bg-panel border-b border-subtle flex items-center min-w-0 shrink-0 select-none`; horizontal scroll area for tabs.
- Local `useState` for dragged/drop-target path; HTML5 drag handlers call `onReorder(sourcePath, targetPath)` on drop (matching current drag behavior/opacity/drop-target styling).
- Each tab wrapper `div role="tab" aria-selected tabIndex={0}` with click/Enter/Space activate, middle-click (`onAuxClick` button 1) close, `draggable`, title, active classes `bg-canvas text-primary` + 2px top accent bar, inactive `bg-tab text-tertiary hover:bg-hover hover:text-secondary`.
- Tab body shows `FileTabIcon` when `showIcons`, truncated name; dirty dot over close area (`isDirty(t.path)`, fades on hover per existing pattern).
- Close action is sibling shadcn `Button variant="ghost" size="icon"` compact (`h-5 w-5`) with lucide `X`, `aria-label={`Close ${name}`}`, stops propagation, calls `onTabClose`. Avoid nested `<button>`.
- Right close-all shadcn `Button` ghost icon `X`, title/aria "Close all tabs", visible when tabs non-empty, calls `onCloseAll`.
- Wrap each tab wrapper with shadcn `ContextMenu` (`ContextMenuTrigger asChild`), `ContextMenuContent` with items: Close (`onTabClose`), Close Others (`onCloseOthers`), Close to the Right (`onCloseToRight`), separator, Close All (`onCloseAll`), separator, Reveal in Explorer (`onRevealInExplorer`), Copy Path (`onCopyPath`). Radix closes automatically; no manual close needed.

- [ ] **Step 2: Update `EditorArea.tsx`, `Home.tsx`, `useTabManager.ts`; delete old files**

- `EditorArea`: remove `TabBar`/`TabContextMenu` imports/render and removed props; render `EditorTabs` with `onReorder={onReorderTabs}` and existing close/reveal/copy callbacks. Keep TerminalPanel embedded in EditorArea for now (moved in Task 9).
- `useTabManager`: remove now-unused context/drag state/handlers and return fields; remove `setContextMenu(null)` from close helpers.
- `Home`: drop removed props passed to EditorArea; pass `onReorderTabs={tab.reorderTabs}`; keep `tab.reorderTabs` export.
- Delete `TabBar.tsx` and `TabContextMenu.tsx` after `rg` confirms no importers.

- [ ] **Step 3: Verify**

Run:
```sh
pnpm --dir frontend run typecheck
pnpm --dir frontend run build
pnpm --dir frontend exec biome check src/components/editor/EditorTabs.tsx src/components/editor/EditorArea.tsx src/pages/Home.tsx src/hooks/useTabManager.ts
rg -n "TabBar|TabContextMenu|ContextMenuState|handleContextMenu|handleTabDrag" frontend/src
```
Expected: pass; `rg` zero matches. Manual: tab drag reorder, active indicator, dirty dot, middle-click/close/context actions including AlertDialog on dirty close, Close All button.

---

### Task 7: `TerminalPanel` full redesign, downward profile dropdown, container-maximize/close props

**Files:**
- Modify: `frontend/src/components/editor/TerminalPanel.tsx`
- Optionally modify: `frontend/src/styles/workbench-theme.css` (terminal scrollbar/viewport classes)

**Interfaces:**
- Add props:
  ```ts
  fillContainer?: boolean;      // default false; true renders merv-terminal flex-fill root, no internal resize handle
  maximized?: boolean;         // default false
  onToggleMaximized?: () => void;
  onClosePanel?: () => void;
  ```
- Preserve all existing props/behavior (`visible`, `defaultShell`, font/cursor/line-height/letter-spacing/smooth-scroll/minimum-contrast/scrollback/configuredHeight) and all PTY/xterm effects/refs (`initTerminal`, `addTab`, `reconnectTab`, `closeTab`, `StopTerminal` cleanup, `ResizeObserver`, delayed fit, profile refresh, android device events, `mervcode:terminal:open` detail listener).

- [ ] **Step 1: Update xterm palettes + full viewport chrome**

- Update `XTERM_DARK_THEME`/`XTERM_LIGHT_THEME` constants: background = MervCode canvas (dark `#000000`, light `#ffffff`), foreground primary text, brand accent cursor (`#3b82f6` dark / `#0078d4` light) with cursorAccent matching background, translucent accent selection (`rgba(59,130,246,0.30)` dark / `rgba(0,120,212,0.22)` light), and readable ANSI 16-color palette (black/red/green/yellow/blue/magenta/cyan/white + bright variants) with contrast on both backgrounds. Keep the live theme effect updating `term.options.theme` for all sessions; keep all existing terminal settings applied to xterm options unchanged.
- Keep per-session absolute-fill xterm containers toggled with `display: block/none` (do not unmount inactive terminals or change PTY lifecycle).
- Add viewport padding/chrome classes and thin themed `.xterm-viewport` scrollbar styling (in `workbench-theme.css` if global); verify FitAddon fit still matches reported rows/cols (if padding skews fit, keep padding on an outer wrapper outside xterm's measured parent). Empty state when no tabs: centered lucide `SquareTerminal`, "No terminal sessions", shadcn `Button` "New Terminal" calling `addTab()`. Initial mount still auto-starts first terminal once (unchanged logic).

- [ ] **Step 2: Build single shadcn header**

- Header `h-8` single row `flex shrink-0 items-center gap-1 border-b border-subtle bg-panel px-1.5 select-none`; no second header, no internal height drag handle when `fillContainer`.
- Left scrollable session tabs: group wrapper active/inactive styling (`bg-canvas`/`bg-active` + accent indicator), main session Button (lucide `SquareTerminal` for shell / `Smartphone` for adb, label + ` (exitCode)` when exited), reconnect adb Button only when exited adb (lucide `RotateCw`, calls `reconnectTab`), close session Button (lucide `X`, calls `closeTab(tab.id)`).
- Right action group: New Terminal `+` Button (`addTab()`), profile `DropdownMenu` trigger Button (lucide `ChevronDown`, `aria-label="Terminal profiles"`, controlled `open`/`onOpenChange` that calls `refreshProfiles()` on open), vertical `Separator`, maximize/restore Button (lucide `ChevronUp`/`ChevronDown`, title "Maximize Panel Size"/"Restore Panel Size", `aria-pressed={maximized}`, calls `onToggleMaximized` when provided), close panel Button (lucide `X`, title "Close Panel (Ctrl+\`)", calls `onClosePanel` when provided).
- Remove old `menuRef`/click-outside/keydown effects and old hand-rolled menu markup (including `absolute bottom-0`).

- [ ] **Step 3: Implement guaranteed-downward profile DropdownMenu**

- `DropdownMenuContent`: Radix portal (default body portal), `side="bottom"`, `align="end"`, `sideOffset={4}`, `avoidCollisions={false}`, `collisionPadding={8}`; never `absolute bottom-0`/parent-relative.
- Hold trigger ref (`useRef<HTMLButtonElement>(null)`) and menu max-height state; on open (or trigger pointerdown/openChange) measure `rect = triggerRef.current.getBoundingClientRect()` and set `maxHeight = Math.max(96, window.innerHeight - rect.bottom - 12)` (optionally cap at 320px when plenty of room). Pass inline `style={{ maxHeight }}` to `DropdownMenuContent` with base class `w-64 overflow-y-auto rounded-md border border-subtle-strong bg-surface p-1 text-primary shadow-app z-50`.
- Menu content: `DropdownMenuLabel` "Local shells" / group of available shell profiles; device shells group; item icon + label + detail (two-line layout), `onSelect={() => addTab(profile)}`; separator; "Refresh devices" item with `RotateCw` calling `refreshProfiles()`; disabled/label "No terminal profiles available." if none. Keep existing availability filtering (`p.available`) and grouping by shell/adb. If window resizes while open, close/re-measure.

- [ ] **Step 4: Root layout props**

- When `fillContainer`: root includes `merv-terminal flex min-h-0 flex-1 flex-col overflow-hidden bg-canvas` and ignores local height state / omits internal drag handle (ResizablePane sash owns resize in Task 9). Keep `visible` passed through for existing fit effects; hidden wrapper handled by CSS in Task 9. When `fillContainer` false (until Task 9), preserve legacy root sizing + handle so old embedded EditorArea usage stays functional.
- Ensure root does not apply `border-t` that duplicates ResizablePane bottom border when fillContainer.

- [ ] **Step 5: Verify**

Run:
```sh
pnpm --dir frontend run typecheck
pnpm --dir frontend run build
pnpm --dir frontend exec biome check src/components/editor/TerminalPanel.tsx src/styles/workbench-theme.css
rg -n "absolute bottom-0|bottom-0 right-0" frontend/src/components/editor/TerminalPanel.tsx
rg -n "avoidCollisions|side=\"bottom\"" frontend/src/components/editor/TerminalPanel.tsx
```
Expected: pass; first `rg` zero; second shows downward props. Guard that PTY functions/effects remain (compare diff: no `StopTerminal`/`initTerminal`/`addTab`/`ResizeObserver` behavior removed). Manual (deferred to final): profile menu always below trigger even with panel at minimum height/small window, scrolls internally, starts profiles, refresh works; terminal looks clean in dark/light with themed scrollbar/padding/empty state; settings still apply.

---

### Task 8: Shell chrome components (`WorkbenchTitleBar`, `ActivityBar`, rewritten `StatusBar`, slim `Sidebar`)

**Files:**
- Create: `frontend/src/components/workbench/WorkbenchTitleBar.tsx`
- Create: `frontend/src/components/editor/ActivityBar.tsx`
- Modify: `frontend/src/components/editor/StatusBar.tsx`, `frontend/src/components/editor/Sidebar.tsx`
- Modify minimal temporary wiring: `frontend/src/pages/Home.tsx`

**Interfaces:**
- `WorkbenchTitleBarProps`: `{ activeFile: FileTab | undefined; rootPath?: string | null; sidebarCollapsed: boolean; terminalOpen: boolean; theme: ThemeMode; devToolsOpen: boolean; commands: ShellCommand[]; onToggleSidebar: () => void; onToggleTerminal: () => void; onToggleTheme: () => void; onOpenPalette: () => void; onOpenSettings: () => void; onToggleLspInspector: () => void; }`
- `ActivityBarProps`: `{ activeTab: string; sidebarCollapsed: boolean; theme: ThemeMode; onActivateTab: (tabId: string) => void; onOpenSettings: () => void; onToggleTheme: () => void; }`
- `StatusBarProps`: `{ fileType?: string; line?: number; column?: number; unsavedCount?: number; rootPath?: string | null; onOpenSourceControl?: () => void; }`
- `SidebarProps` slimmed: `{ activeTab: string; setActiveTab: React.Dispatch<React.SetStateAction<string>>; activeFile: FileTab | undefined; workspaceRoot: WorkspaceRoot | null; setWorkspaceRoot: (root: WorkspaceRoot | null) => void; openDirs: string[]; onOpenDirsChange: (openDirs: string[]) => void; openFile: (file: FileTab, revealLine?: number) => void; openPathByString: (path: string, line?: number) => void; openFolderRequest: number; onOpenFolderRequestHandled: () => void; }`

- [ ] **Step 1: Implement `WorkbenchTitleBar.tsx`**

- Wrap in upstream `<TitleBar left={...} center={...} right={...} label="Title bar" />` from `vscode-workbench/react`. No window controls, no `onDoubleClick`, no `.draggable`.
- Left: shadcn `Menubar` with `SHELL_MENU_LAYOUT` menus using command labels/shortcuts from `commands` map by id; selecting item runs `command.run()`. Dynamic labels come from `buildShellCommands`. Only real shortcuts displayed.
- Center: shadcn `Button variant="outline"` command center with lucide `Search`, active file relative path (`relativePath(activeFile.path, rootPath)`) or "MervCode", workspace name hint (`workspaceNameFromPath(rootPath)`), title "Command Palette (Ctrl+Shift+P)", onClick `onOpenPalette`.
- Right: shadcn ghost icon `Button`s with lucide `PanelLeft` (sidebar toggle, active/pressed), `PanelBottom` (terminal toggle, active/pressed), `Sun`/`Moon` (theme), `Bug` (LSP inspector, pressed when `devToolsOpen`), `Settings`; titles/aria labels with shortcuts; call provided callbacks.

- [ ] **Step 2: Implement `ActivityBar.tsx`**

- `<aside>` width 48px (`w-12` or `w-[var(--app-activitybar-width)]`), border-r/bg-panel, flex column centered, `select-none`.
- Items from `frontend/src/vars/sideBarTabs.ts` ids/labels; lucide map: explorer `Files`, search `Search`, source-control `GitBranch`, android `Smartphone`, jvm `Coffee`, go `Code`, rust `Cog`, cpp `Braces`. Core tabs (explorer/search/source-control), separator, tool tabs, flexible spacer, separator, bottom Settings (`Settings`) and Theme (`Sun`/`Moon`) ghost icon Buttons.
- Active when `!sidebarCollapsed && activeTab === id`: left 2px accent bar (`bg-accent`), `bg-hover text-primary`; inactive `text-tertiary hover:text-primary`; titles/aria labels/aria-pressed/aria-current; onClick `onActivateTab(id)`.

- [ ] **Step 3: Rewrite `StatusBar.tsx`**

- Use Tailwind footer height matching `--app-statusbar-height` (e.g. `h-[var(--app-statusbar-height)]`), border-t/bg-panel, select-none, compact text.
- Move `GitStatus` branch fetching from `Header.tsx`: fetch on `rootPath` change with cancellation, catch -> null; only render branch when repo/branch present. Branch is shadcn ghost Button compact with lucide `GitBranch` + truncated branch, onClick `onOpenSourceControl`.
- Left: branch button, language `TechIcon`/`technologyForLanguage(fileType)` + uppercase label; right: unsaved accent dot/count, `Ln line, Col column`, dot, `UTF-8`. Preserve defaults.

- [ ] **Step 4: Slim `Sidebar.tsx` and temporary Home wiring**

- `Sidebar` renders `<div className="merv-sidebar-panel">` wrapping existing `ErrorBoundary` + panel switch (Explorer/Search/SourceControl/Android/Jvm/Go/Cpp/Rust/Placeholder) with same props. Remove `LeftBar`, `handleTabChange`, width/collapsed/resize props and resize button.
- Temporarily update `Home.tsx` so it renders `<ActivityBar .../>` beside `<Sidebar .../>` in the old body row with new Sidebar props, add `handleActivateTab` toggle semantics (`if (sidebarCollapsed && id === activeTab) setSidebarCollapsed(false); else if (id === activeTab) setSidebarCollapsed(v => !v); else { setActiveTab(id); setSidebarCollapsed(false); }`), and pass `rootPath={workspaceRoot?.path ?? null}`/`onOpenSourceControl` to StatusBar. Until Task 9 supplies the `ResizablePane`, keep the sidebar sized by wrapping `<Sidebar .../>` in `{!sidebarCollapsed && <div style={{ width: sidebarWidth }} className="h-full min-w-0 shrink-0 overflow-hidden border-r border-subtle bg-panel"><Sidebar .../></div>}` so intermediate UI stays usable. Keep old Header until Task 9 (so app stays functional/compilable). Use `useTheme()` in Home for `theme`/`toggleTheme` (or pass where needed). When wiring `WorkbenchTitleBar`/`StatusBar` props, pass defined values (`rootPath={workspaceRoot?.path ?? null}`) rather than explicit `undefined` under `exactOptionalPropertyTypes`.

- [ ] **Step 5: Verify**

Run:
```sh
pnpm --dir frontend run typecheck
pnpm --dir frontend run build
pnpm --dir frontend exec biome check src/components/workbench/WorkbenchTitleBar.tsx src/components/editor/ActivityBar.tsx src/components/editor/StatusBar.tsx src/components/editor/Sidebar.tsx src/pages/Home.tsx
rg -n "LeftBar|startResize|sidebarWidth|sidebarCollapsed" frontend/src/components/editor/Sidebar.tsx
```
Expected: pass; `rg` zero in Sidebar. New components use only allowed workbench import (`TitleBar`) and shadcn primitives/lucide.

---

### Task 9: Compose `Home` with `WorkbenchShell` + `ResizablePane`; move terminal to bottom slot; delete old shell files

**Files:**
- Modify: `frontend/src/pages/Home.tsx`, `frontend/src/components/editor/EditorArea.tsx`
- Delete: `frontend/src/components/editor/Header.tsx`, `frontend/src/components/editor/TopMenu.tsx`, `frontend/src/components/editor/LeftBar.tsx`

**Interfaces:**
- Consumes: `WorkbenchShell`, `TitleBar`, `ResizablePane` from `vscode-workbench/react`; Task 7 `TerminalPanel` props; Task 8 `WorkbenchTitleBar`/`ActivityBar`/`StatusBar`/slim `Sidebar`; Task 4 commands; Task 5-6 tabs; Task 2 shadcn `CommandPalette` still existing props for now.
- Home constants/state:
  ```ts
  const DEFAULT_TERMINAL_HEIGHT = 260;
  const [panelMaximized, setPanelMaximized] = useState(false);
  const [bottomPanelHeight, setBottomPanelHeight] = useState(() => settings.terminalHeight);
  const [viewport, setViewport] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  // sidebarMaxWidth = Math.max(320, Math.min(760, viewport.width - 280));
  // bottomPanelMaxHeight = Math.max(240, Math.min(900, Math.floor(viewport.height * 0.85)));
  const handleBottomPanelSizeChange = (size: number) => { setBottomPanelHeight(size); updateSettings({ terminalHeight: size }); };
  ```
  Keep sidebarWidth clamp on viewport resize `[200, sidebarMaxWidth]`; clamp bottomPanelHeight `[120, bottomPanelMaxHeight]`; sync `bottomPanelHeight` from `settings.terminalHeight`; clear `panelMaximized` when `terminalOpen` becomes false.

- [ ] **Step 1: Build shared commands and shell callbacks in Home**

- Use `const { theme, toggleTheme } = useTheme()`.
- `shellCommands = useMemo(() => buildShellCommands({ tabs, activePath, sidebarCollapsed, terminalOpen, theme, setActiveTab, setActivePath, setSidebarCollapsed, setTerminalOpen, setPaletteOpen, toggleTheme, saveActiveFile: () => saveActiveFile(tab.activeFile), closeTab: tab.closeTab, closeAllTabs: tab.closeAllTabs, openSettings, openFolder, toggleDevTools: () => setDevToolsOpen(v => !v) }), [...deps])`.
- Preserve `openSettings`/`openFolder` behavior; `handleActivateTab` toggle semantics; `handleOpenSourceControl = () => { setActiveTab("source-control"); setSidebarCollapsed(false); }`.
- Keep all existing effects/shortcuts/lifecycle; remove `dragging`/`startResize`/old resize effect replaced by viewport resize clamp effect.

- [ ] **Step 2: Compose shell JSX**

Render:
```tsx
<>
  <div className="merv-workbench-root" aria-hidden={settingsOpen || undefined}>
    <WorkbenchShell
      titleBar={<WorkbenchTitleBar ... />}
      activityBar={<ActivityBar ... />}
      {...(!sidebarCollapsed ? {
        primarySideBar: (
          <ResizablePane side="left" size={sidebarWidth} min={200} max={sidebarMaxWidth}
            onSizeChange={setSidebarWidth} onReset={() => setSidebarWidth(280)}
            label="Primary Side Bar">
            <Sidebar ... />
          </ResizablePane>
        ),
      } : {})}
      panel={(
        <ResizablePane side="bottom" size={bottomPanelHeight} min={120} max={bottomPanelMaxHeight}
          onSizeChange={handleBottomPanelSizeChange}
          onReset={() => handleBottomPanelSizeChange(DEFAULT_TERMINAL_HEIGHT)}
          label="Terminal panel" maximized={panelMaximized}
          className={terminalOpen ? "" : "merv-panel-hidden"}>
          <TerminalPanel
            visible={terminalOpen} fillContainer maximized={panelMaximized}
            onToggleMaximized={() => setPanelMaximized(v => !v)}
            onClosePanel={() => setTerminalOpen(false)}
            defaultShell={settings.defaultShell}
            fontSize={settings.terminalFontSize}
            fontFamily={settings.terminalFontFamily}
            cursorStyle={settings.terminalCursorStyle}
            cursorWidth={settings.terminalCursorWidth}
            cursorBlink={settings.terminalCursorBlink}
            lineHeight={settings.terminalLineHeight}
            letterSpacing={settings.terminalLetterSpacing}
            smoothScroll={settings.terminalSmoothScroll}
            minimumContrast={settings.terminalMinimumContrast}
            scrollback={settings.terminalScrollback}
            configuredHeight={settings.terminalHeight}
          />
        </ResizablePane>
      )}
      {...(settings.showStatusBar ? { statusBar: <StatusBar fileType={...} line={cursor.line} column={cursor.column} unsavedCount={tab.dirtyCount} rootPath={workspaceRoot?.path ?? null} onOpenSourceControl={handleOpenSourceControl} /> } : {})}
      className={panelMaximized ? "merv-panel-maximized" : ""}
    >
      <EditorArea ... onReorderTabs={tab.reorderTabs} ... />
    </WorkbenchShell>
  </div>
  <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={shellCommands} />
  <LspInspector open={devToolsOpen} onClose={() => setDevToolsOpen(false)} />
  {settingsOpen && <div className="fixed inset-0 z-[70]"><SettingsPanel ... /></div>}
  <DiscardChangesDialog pending={tab.pendingDiscard} onCancel={tab.cancelPendingDiscard} onConfirm={tab.confirmPendingDiscard} />
</>
```
- `WorkbenchTitleBar` receives `activeFile={tab.activeFile}`, `rootPath={workspaceRoot?.path ?? null}`, `sidebarCollapsed`, `terminalOpen`, `theme`, `devToolsOpen`, `commands={shellCommands}`, and the toggle/open callbacks; do not pass explicit `undefined` to optional props. Use `""` (not `undefined`) for `WorkbenchShell`/`ResizablePane` `className` when no class is needed, satisfying `exactOptionalPropertyTypes`.
- **Never** pass `panelMaximized` prop to `WorkbenchShell`; only `className="merv-panel-maximized"` triggers CSS hide. **Never** conditionally omit the bottom `ResizablePane`/TerminalPanel; hide via `merv-panel-hidden`. Pass `maximized={panelMaximized}` to the bottom `ResizablePane` exactly as shown. Use conditional spread for optional own-component props under strict exact optional types.
- Ensure overlays/dialogs/CommandPalette/LspInspector/Settings/DiscardChangesDialog render outside the `aria-hidden` root wrapper fragment.

- [ ] **Step 3: Clean `EditorArea.tsx` and delete old shell files**

- `EditorArea` root `<main className="merv-editor-column">` (remove old flex-1/height classes); remove `TerminalPanel` import/render and `terminalOpen`/`setTerminalOpen` props. Keep ToolchainPrompt, ToolBar, EmptyState, mounted all-tabs FileViewer stack (`hidden`/`block` never conditional unmount inactive tabs); keep ErrorBoundary.
- Delete `Header.tsx`, `TopMenu.tsx`, `LeftBar.tsx` after `rg` shows no importers. Ensure any old `StatusBar` branch prop signature is gone. Verify `Header`'s Git branch fetch now lives in StatusBar and command logic in `workbench/commands.ts`.

- [ ] **Step 4: Verify**

Run:
```sh
pnpm --dir frontend run typecheck
pnpm --dir frontend run build
pnpm --dir frontend exec biome check src/pages/Home.tsx src/components/editor/EditorArea.tsx
rg -n "panelMaximized=" frontend/src/pages/Home.tsx
rg -n "<TerminalPanel|merv-panel-hidden|ResizablePane|WorkbenchShell" frontend/src/pages/Home.tsx
rg -n "from \"./(Header|TopMenu|LeftBar|TabBar|TabContextMenu)\"|from \"../components/editor/(Header|TopMenu|LeftBar|TabBar|TabContextMenu)\"" frontend/src
rg -n "vscode-workbench/react" frontend/src
```
Expected: typecheck/build pass; first `rg` zero (`ResizablePane` receives `maximized={panelMaximized}`, not a `panelMaximized` prop). Second shows `TerminalPanel` rendered unconditionally in the `panel` prop and the `merv-panel-hidden` class; third zero; fourth shows only `{ WorkbenchShell, TitleBar, ResizablePane }`. Manual checklist: layout renders correctly; hide terminal via Ctrl+`/title/View/close keeps sessions when reopened; maximize hides editor without unmount/restore preserves Monaco; sash drag persists `settings.terminalHeight` and fits xterm; double-click resets 260; status bar hides when `showStatusBar` off; title bar buttons/menus work; all shortcuts intact.

---

### Task 10: State-driven Reveal in Explorer (fix lost event race)

**Files:**
- Modify: `frontend/src/hooks/useTabManager.ts`, `frontend/src/pages/Home.tsx`, `frontend/src/components/editor/Sidebar.tsx`, `frontend/src/components/editor/ExplorerPanel.tsx`

**Interfaces:**
- `useTabManager` param `onRevealInExplorer: (path: string) => void` replaces `setActiveTab` (verify hook no longer uses `setActiveTab` elsewhere).
- Home state: `const [revealRequest, setRevealRequest] = useState<RevealRequest | null>(null);`; callback `handleRevealInExplorer = useCallback((path) => { setSidebarCollapsed(false); setActiveTab("explorer"); setRevealRequest(prev => ({ path, nonce: (prev?.nonce ?? 0) + 1 })); }, [])`.
- `SidebarProps` adds required `revealRequest: RevealRequest | null`; passes it to `ExplorerPanel`.
- `ExplorerPanelProps` adds required `revealRequest: RevealRequest | null` (required so no call site can forget it; `Sidebar` is the only importer).

- [ ] **Step 1: Replace event dispatch with callback**

- In `useTabManager`, `revealTabInExplorer(path)` calls `onRevealInExplorer(path)`; remove `mervcode:reveal-in-explorer` dispatch and `setContextMenu` remnants (already removed). Home passes helper callback to hook and no longer passes `setActiveTab` to hook; Home passes `revealRequest` through Sidebar to ExplorerPanel.

- [ ] **Step 2: Implement prop/effect in `ExplorerPanel`**

- Remove window `mervcode:reveal-in-explorer` listener and its effect. Add `lastRevealNonceRef = useRef<number | null>(null)` and reset when `root?.path` changes (or key handled state by root path).
- Effect keyed on `[root?.path, revealRequest?.nonce]`: if no `root` or no `revealRequest` return; if `lastRevealNonceRef.current === revealRequest.nonce` return; set handled nonce; run async reveal with a cancelled flag: compute ancestors from `dirname(path)` up to root, `ReadDir` missing cache dirs and merge into cache (preserve existing sortItems behavior), `setOpenDirs` mark ancestors open, then `requestAnimationFrame` find `[data-path="${CSS.escape(path)}"]` inside `containerRef.current`, `scrollIntoView({ block: "center", behavior: "smooth" })`. Return cleanup setting cancelled true. Ensure behavior matches existing expansion/scroll logic; repeated reveal (new nonce) re-triggers even same path; cold mount waits until root loads.
- Keep the reveal effect's dependency list to `[root?.path, revealRequest?.nonce]` only: read the latest cache through a ref (e.g. `cacheRef` updated each render/effect) rather than adding `cache` to deps, because `setCache` during the async reveal would otherwise run cleanup and cancel the `scrollIntoView`; likewise don't include `openDirs`. Do not let a stale `cache` closure skip or duplicate `ReadDir` fetches.

- [ ] **Step 3: Verify**

Run:
```sh
pnpm --dir frontend run typecheck
pnpm --dir frontend run build
pnpm --dir frontend exec biome check src/hooks/useTabManager.ts src/pages/Home.tsx src/components/editor/Sidebar.tsx src/components/editor/ExplorerPanel.tsx
rg -n "reveal-in-explorer" frontend/src
```
Expected: pass; `rg` zero matches. Manual: reveal works with collapsed sidebar, from Search/Source Control/Android tab, on cold Explorer mount where root loads asynchronously, and triggering same file twice; sidebar opens on Explorer and ancestor dirs expand/scroll target into view.

---

### Task 11: Command Palette -> shadcn `Command`/`CommandDialog`

**Files:**
- Modify: `frontend/src/components/editor/CommandPalette.tsx` (and export/import `ShellCommand`/`Command` type from `workbench/commands.ts`; keep `Command` alias/export if needed, check importers with `rg "from.*CommandPalette" frontend/src`)

**Interfaces:**
- Props unchanged: `{ open: boolean; onClose: () => void; commands: ShellCommand[] }` (or alias `Command` matching existing export).
- Preserve existing fuzzyScore ranking and `>` prefix behavior.

- [ ] **Step 1: Migrate to shadcn CommandDialog**

- Use `CommandDialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}` (or `Dialog` + `Command`) with accessible `DialogTitle` (sr-only "Command Palette") and description. Style content with MervCode tokens (`max-w-xl`, top offset around 12vh / responsive width); no default shadcn palette.
- Use `Command shouldFilter={false}`, `CommandInput value={query} onValueChange={...}` preserving `>` prefix normalization and reset to `">"` on open with focus/selection at index 1 (requestAnimationFrame + ref), `CommandList` with `CommandEmpty` "No commands match", `CommandGroup`/`CommandItem` using existing `fuzzyScore` sorted `filtered` list; item `onSelect` closes then runs command. Keep icons (`cmd.icon` bootstrap class or lucide), category caption, shortcut `kbd`, footer hints (↑↓ Navigate, ↵ Select, Esc, count). Keyboard nav/Enter/Escape via cmdk/Radix. Resetting active index on mouse enter/query change as needed.
- Remove raw fixed overlay, raw `<input>`, raw `<button>` elements.

- [ ] **Step 2: Verify**

Run:
```sh
pnpm --dir frontend run typecheck
pnpm --dir frontend run build
pnpm --dir frontend exec biome check src/components/editor/CommandPalette.tsx
rg -n "<button|<input|<textarea|<select|fixed inset-0" frontend/src/components/editor/CommandPalette.tsx
```
Expected: pass; `rg` zero. Manual: Ctrl+Shift+P/command button opens, `>` filtering/ranking preserved, arrows/Enter/Escape work, Go to File entries present and run.

---

### Task 12: `SettingsPanel` shadcn full-window Dialog + controls; delete ui-legacy wrappers

**Files:**
- Modify: `frontend/src/components/editor/SettingsPanel.tsx`
- Delete: `frontend/src/components/ui-legacy/Select.tsx`, `Slider.tsx`, `Toggle.tsx` (and empty directory)
- Possibly modify: `frontend/src/pages/Home.tsx` (if Dialog manages own open state/close; keep existing mount/aria/escape)

**Interfaces:**
- `SettingsPanelProps` unchanged: `{ settings: EditorSettings; onSettingsChange: (patch: Partial<EditorSettings>) => void; onSettingsReset: () => void; onClose: () => void }`.
- Uses shadcn `Dialog`, `Button`, `Input`, `Select`/`SelectField` (or shadcn Select with sentinel for `defaultShell` empty value), `Slider`, `Switch`, `Tabs` (group tabs), shadcn Dialog content/title/description.

- [ ] **Step 1: Wrap in shadcn Dialog full-window**

- Render shadcn `Dialog` with `open` and `onOpenChange={(next) => { if (!next) onClose(); }}` (Home still conditionally mounts `SettingsPanel` and handles `Ctrl+,`/Esc; keep Home's `z-[70]` wrapper or apply `z-[70]` to the dialog overlay/content) with `DialogContent` full viewport `h-screen w-screen max-w-none rounded-none border-0 p-0 gap-0 bg-canvas flex flex-col shadow-none`, `DialogTitle` (visible or sr-only "Settings") + `DialogDescription` sr-only; single accessible Back/close control (suppress built-in dialog X or hide it so no duplicate close; ensure one visible focus indicator).
- Keep existing layout/state/logic: active section, active group, search query/results, shell options fetch, reset state/timers, shortcuts list. Do not change settings schema or `useEditorSettings` behavior.

- [ ] **Step 2: Migrate controls**

- Search input -> shadcn `Input` preserving ref/focus, clear Button; category nav items -> ghost Buttons with active bg-hover/left accent bar; group switching -> shadcn `Tabs` (controlled by active group title/index) or equivalent shadcn TabsList/TabsTrigger preserving search/group rendering; reset confirm/defaults -> Button variants (danger/secondary/success state).
- `SettingControl`: theme & select fields -> shadcn `Select` (use `SelectField` with `EMPTY_SELECT_VALUE` mapping for empty option values; show shell options/default label behavior); toggle -> shadcn `Switch` (`checked={field.get(settings)}`, `onCheckedChange={() => ...}`); slider -> shadcn `Slider` (`min/max/step/value`, `onValueChange={(values) => { const v = values[0]; if (v !== undefined) ... }}` — guard `values[0]` because `noUncheckedIndexedAccess` makes it `number | undefined`; show value + suffix text beside it); keep `SettingRow` layout showing label/description left and control right. Preserve step/suffix handling and typed casts (`field.set`).
- Remove old `../ui-legacy` imports; delete ui-legacy files after `rg -n "ui-legacy" frontend/src` zero.

- [ ] **Step 3: Verify**

Run:
```sh
pnpm --dir frontend run typecheck
pnpm --dir frontend run build
pnpm --dir frontend exec biome check src/components/editor/SettingsPanel.tsx
rg -n "ui-legacy|<button|<input|<select|<textarea" frontend/src/components/editor/SettingsPanel.tsx
```
Expected: pass; `rg` zero; old uppercase UI files gone. Manual: Ctrl+,/Esc/Back toggles; shortcuts blocked behind modal; search, categories, group tabs, shell select, sliders/switches/theme select update and persist; reset confirm works; focus outline single; dialog content follows dark/light theme and fits window.

---

### Task 13: Dialog/overlay components and shell small controls to shadcn

**Files:**
- Modify: `frontend/src/components/editor/LspInspector.tsx`, `ToolchainPrompt.tsx`, `PathValue.tsx`, `EmptyState.tsx`, `ErrorBoundary.tsx`, `PlaceHolderPanel.tsx`

**Interfaces:**
- All external props unchanged (`LspInspector` `{open,onClose}`, `ToolchainPrompt` `{language,onResolved,onDismiss}`, `PathValue` `{label,value,className?,actionLabel?}`, `EmptyState` existing props, `ErrorBoundary` existing props, `PlaceHolderPanel` existing props).
- Uses shadcn `Dialog`/`AlertDialog`/`Button`/`Input`/`Badge` etc as appropriate; preserve logic/data/Wails calls/effects.

- [ ] **Step 1: Migrate `LspInspector`**

- Replace fixed overlay div with shadcn `Dialog` controlled by `open`; `onOpenChange={(next) => { if (!next) onClose(); }}`; `DialogContent` large layout (`max-w-6xl w-[92vw] h-[85vh] p-0 flex overflow-hidden`), `DialogTitle` ("LSP Inspector")/`DialogDescription` (sr-only or visible header), section nav Buttons (active styling), refresh/kill/clear/action Buttons. Preserve poll/interval `ListLSPServers`, connection snapshots, logger store, section rendering; remove manual backdrop/click-outside.

- [ ] **Step 2: Migrate `ToolchainPrompt`, `PathValue`, `EmptyState`, `ErrorBoundary`, `PlaceHolderPanel`**

- `ToolchainPrompt`: shadcn `Dialog` controlled by derived open (`state.missingType != null`); `DialogTitle`/Description, Buttons for install/dismiss/retry/copy/etc; preserve `CheckLanguageTools`, installation flow/events/progress/state/effects and `onResolved`/`onDismiss` semantics; only close via expected dismissal behavior.
- `PathValue`: trigger Button opens shadcn `Dialog` with `DialogTitle={label}` + description; pre value; Copy/Copied Button and Done Button; preserve clipboard copy + copied timer; remove manual Esc listener/fixed overlay (Radix handles close).
- `EmptyState`: Open Folder Button -> shadcn Button; keep Ctrl+Shift+P kbd hint.
- `ErrorBoundary`: retry Button -> shadcn Button; preserve class component behavior/state reset.
- `PlaceHolderPanel`: back Button -> shadcn Button; preserve props/onBack.

- [ ] **Step 3: Verify**

Run:
```sh
pnpm --dir frontend run typecheck
pnpm --dir frontend run build
pnpm --dir frontend exec biome check src/components/editor/LspInspector.tsx src/components/editor/ToolchainPrompt.tsx src/components/editor/PathValue.tsx src/components/editor/EmptyState.tsx src/components/editor/ErrorBoundary.tsx src/components/editor/PlaceHolderPanel.tsx
rg -n "<button|<input|<select|<textarea|fixed inset-0" frontend/src/components/editor/LspInspector.tsx frontend/src/components/editor/ToolchainPrompt.tsx frontend/src/components/editor/PathValue.tsx frontend/src/components/editor/EmptyState.tsx frontend/src/components/editor/ErrorBoundary.tsx frontend/src/components/editor/PlaceHolderPanel.tsx
```
Expected: pass; `rg` zero (Dialog primitives live in `components/ui`). Manual: LSP Inspector opens/polls/sections/kill/refresh/close; ToolchainPrompt install/dismiss flow; PathValue copy/Done/Esc; empty state/error retry/placeholder back.

---

### Task 14: `ExplorerPanel` shadcn controls, dropdown options menu, node context menu, Dialog/AlertDialog prompts

**Files:**
- Modify: `frontend/src/components/editor/ExplorerPanel.tsx`

**Interfaces:**
- External props unchanged (plus `revealRequest` from Task 10). Uses shadcn `Button`, `Input`, `DropdownMenu`, `ContextMenu`, `Dialog`, `AlertDialog`; preserve all file operations (`ReadDir`, `CreateFile`/`CreateFolder` etc. as currently used), tree/cache/refresh/expansion state, active file highlight, open-folder request handling, recent projects, error/loading states.

- [ ] **Step 1: Replace options popup with DropdownMenu**

- Replace `menuOpen`/`optionsMenuRef`/manual mousedown effect/absolute div with shadcn `DropdownMenu` trigger ghost icon Button (lucide `Ellipsis` or existing `bi-three-dots`), items New File/New Folder/Collapse All/Close Folder/Open Folder and recent projects list with separators; preserve handler logic and disabled/visibility conditions.

- [ ] **Step 2: Replace tree node context menu with shadcn ContextMenu**

- Remove fixed-position `contextMenu` state/div; wrap each tree node row with shadcn `ContextMenu` (`ContextMenuTrigger asChild`, `ContextMenuContent` items New File/New Folder/Rename/Delete with danger styling for Delete); keep `Node` recursion/expansion/cache and actions.

- [ ] **Step 3: Replace prompts/confirm with Dialog/AlertDialog**

- Replace all `window.prompt` for new file/new folder/rename with a local shadcn `Dialog` state (`mode`, target directory/path, initial value) containing `DialogTitle`/`DialogDescription` (e.g. "New File"/"New Folder"/"Rename"), Input + Cancel/Confirm (Create/Rename) Buttons; submit on Enter when valid non-empty; preserve target path/rename/delete logic; close/cancel clears state.
- Replace delete `window.confirm` with shadcn `AlertDialog` controlled by pending delete item with `AlertDialogTitle`/`AlertDialogDescription`; Cancel/Delete Buttons; execute existing delete after confirm; keep error handling.
- Migrate remaining raw `<button>`/`<input>` (header actions, tree buttons, empty/open buttons, inline controls) to shadcn `Button`/`Input` preserving logic/titles/aria/compact sizing/icons. Remove now-unused manual outside-click effects/refs.

- [ ] **Step 4: Verify**

Run:
```sh
pnpm --dir frontend run typecheck
pnpm --dir frontend run build
pnpm --dir frontend exec biome check src/components/editor/ExplorerPanel.tsx
rg -n "<button|<input|<select|<textarea|window\.prompt|window\.confirm|\b(prompt|confirm)\(|optionsMenuRef|menuOpen" frontend/src/components/editor/ExplorerPanel.tsx
```
Expected: pass; `rg` zero. Manual: new file/folder/rename dialog validation/Enter/cancel; delete AlertDialog; options DropdownMenu actions/recent projects; tree context menu; open/close folder; expansion/cache; reveal integration still works.

---

### Task 15: Android panel + sections to shadcn controls

**Files:**
- Modify: `frontend/src/components/editor/AndroidPanel.tsx`
- Modify: `frontend/src/components/editor/android/{AppsSection,BuildSection,DevicesSection,FilesSection,MirrorSection,ToolsSection,shared}.tsx`

**Interfaces:**
- External props unchanged. Uses shadcn `Button`/`Input`/`SelectField`/`DropdownMenu` where appropriate; preserve all ADB/Wails calls, device/mirror/files/apps/build/tools logic, events/progress/errors/refresh, and screen mirroring UI.

- [ ] **Step 1: Migrate sections and shared helpers**

- Replace raw `<button>`/`<input>`/`<select>` across all six sections with shadcn `Button`/`Input`/`SelectField` (compact classes); for BuildSection's 3 selects with empty string options use `SelectField` sentinel mapping (`value=""`/root project etc.); preserve disabled/placeholder/value/onChange semantics.
- Update `android/shared.tsx`: replace/remove raw `inputClass`/button class exports; keep only layout/text helper classes still used (header/section/mono) or remove unused; ensure no dead exports lint issues.
- Preserve every handler/state/effect; only markup/control substitution.

- [ ] **Step 2: Migrate AndroidPanel chrome**

- Back/refresh/action buttons -> shadcn Button; preserve props (`rootPath`, `onBack`) and layout.

- [ ] **Step 3: Verify**

Run:
```sh
pnpm --dir frontend run typecheck
pnpm --dir frontend run build
pnpm --dir frontend exec biome check src/components/editor/AndroidPanel.tsx src/components/editor/android
rg -n "<button|<input|<select|<textarea" frontend/src/components/editor/AndroidPanel.tsx frontend/src/components/editor/android
```
Expected: pass; `rg` zero. Manual: Android panel tabs/sections actions/device shell open (`mervcode:terminal:open`), mirror/device/file/app/build controls still behave.

---

### Task 16: Language panels to shadcn controls

**Files:**
- Modify: `frontend/src/components/editor/JvmPanel.tsx`, `frontend/src/components/editor/GoPanel.tsx`

**Interfaces:**
- External props unchanged. Uses shadcn `Button`/`Input`/`SelectField`/`AlertDialog`/`Dialog` where applicable; preserve all Wails calls, project/task/config logic, outputs, progress, refresh/back behavior, and existing state.

- [ ] **Step 1: Migrate `JvmPanel` and `GoPanel`**

- Replace all raw `<button>`/`<input>`/`<select>` with shadcn controls compact classes; JvmPanel's 2 selects include empty option ("Auto-detect...", "No tasks") -> `SelectField` sentinel; preserve `details`/`summary` disclosures (native disclosure widget may remain) and all build/run/task/install actions/logic.
- GoPanel buttons/inputs -> shadcn Button/Input; preserve module/toolchain/run/install logic and outputs.

- [ ] **Step 2: Verify**

Run:
```sh
pnpm --dir frontend run typecheck
pnpm --dir frontend run build
pnpm --dir frontend exec biome check src/components/editor/JvmPanel.tsx src/components/editor/GoPanel.tsx
rg -n "<button|<input|<select|<textarea" frontend/src/components/editor/JvmPanel.tsx frontend/src/components/editor/GoPanel.tsx
```
Expected: pass; `rg` zero. Manual spot-check tasks/selects/run/build/install flows unaffected.

---

### Task 17: Rust/C++ panels, Search/SourceControl panels, media viewers to shadcn controls

**Files:**
- Modify: `frontend/src/components/editor/RustPanel.tsx`, `frontend/src/components/editor/CppPanel.tsx`
- Modify: `frontend/src/components/editor/SearchPanel.tsx`, `frontend/src/components/editor/SourceControlPanel.tsx`
- Modify: `frontend/src/pages/ImageViewer.tsx`, `frontend/src/pages/SpreadSheetViewer.tsx`

**Interfaces:**
- External props unchanged. Uses shadcn `Button`/`Input`/`SelectField` (Rust 3 selects incl empty "Default / workspace root"; Cpp 2 selects) with compact classes; preserve all Wails calls/state/effects/rendering logic, search debounce/results, git actions, zoom/reset, sheet filter/selection.

- [ ] **Step 1: Migrate Rust/C++ panels**

- Replace raw buttons/inputs/selects with shadcn controls; preserve task/config/build/run/install/refresh/back logic, `details` disclosures, progress/output state. Use `SelectField` for Rust/Cpp selects including empty options.

- [ ] **Step 2: Migrate Search/SourceControl and media viewers**

- `SearchPanel`: search input -> shadcn Input with icon/clear Button; result rows/actions -> shadcn Buttons preserving open result/line behavior and search request logic.
- `SourceControlPanel`: all action/refresh/file row buttons -> shadcn Buttons preserving git operations/state/error handling.
- `ImageViewer`: zoom/reset/fit/etc Buttons -> shadcn Buttons ghost/outline compact; preserve image transform controls.
- `SpreadSheetViewer`: filter input -> shadcn Input preserving text select/filter/table selection behavior.

- [ ] **Step 3: Verify**

Run:
```sh
pnpm --dir frontend run typecheck
pnpm --dir frontend run build
pnpm --dir frontend exec biome check src/components/editor/RustPanel.tsx src/components/editor/CppPanel.tsx src/components/editor/SearchPanel.tsx src/components/editor/SourceControlPanel.tsx src/pages/ImageViewer.tsx src/pages/SpreadSheetViewer.tsx
rg -n "<button|<input|<select|<textarea" frontend/src/components/editor/RustPanel.tsx frontend/src/components/editor/CppPanel.tsx frontend/src/components/editor/SearchPanel.tsx frontend/src/components/editor/SourceControlPanel.tsx frontend/src/pages/ImageViewer.tsx frontend/src/pages/SpreadSheetViewer.tsx
```
Expected: pass; `rg` zero. Manual spot-check search/git/C++/Rust/KPM tasks/selects/image zoom/spreadsheet filter.

---

### Task 18: Documentation updates and attribution

**Files:**
- Modify current-state docs found by `rg` (do not edit historical `AUDIT_REPORT.md`/`CHANGELOG.md`): `README.md`, `docs/Tooling.md`, `docs/ProjectOverview.md`, `docs/FRONTEND/APP_SHELL.md`, `docs/SettingsAndTerminal.md`, and `docs/ARCHITECTURE.md`/`docs/ROADMAP/README.md` only if they describe current shell/React versions.

**Interfaces:**
- Docs reflect actual final code names/behaviors (no code interfaces changed).

- [ ] **Step 1: Update docs content**

- React 19 + strict TypeScript status; UI stack: `vscode-workbench@0.1.3` layout primitives/CSS (MIT attribution), shadcn/ui + Radix UI + cmdk + lucide-react, MervCode token theming.
- Shell architecture: `Home` composition of `WorkbenchShell`/`TitleBar`/`ResizablePane`, `WorkbenchTitleBar`, `ActivityBar`, slim `Sidebar` (`merv-sidebar-panel`), `EditorArea` + `EditorTabs` (ContextMenu), bottom terminal `ResizablePane` + redesigned `TerminalPanel`, `StatusBar` branch. Remove/update stale references to `Header`, `TopMenu`, `LeftBar`, `TabBar`, `TabContextMenu`, hand-rolled Select/Slider/Toggle.
- Settings/Terminal docs: full terminal redesign (header/tabs/empty state/viewport padding/scrollbar/xterm dark/light palette), profile dropdown always opens downward with measured max-height, bottom sash persists `terminalHeight`/double-click resets 260, hide keeps PTYs alive, maximize hides editor via CSS keeping Monaco mounted, `mervcode:terminal:open` behavior unchanged.
- Mention dirty-tab discard AlertDialog deferred flow and state-driven Reveal in Explorer in app shell/state docs where relevant. Keep docs concise/current; skip historical snapshots.

- [ ] **Step 2: Verify stale references resolved**

Run:
```sh
rg -n "Header\.tsx|TopMenu|LeftBar|TabBar|TabContextMenu|React 18|components/ui/(Select|Slider|Toggle)" README.md docs --glob '!docs/superpowers/**'
```
Expected: no stale current-state references (except intentional historical notes if clearly marked; fix any current-state ones). No further code checks needed for docs-only changes; no commits.

---

### Task 19: Final verification, guard checks, and cleanup

**Files:**
- No new feature files; fix any issues found across touched files only. Do not mass-format unrelated files.

**Interfaces:**
- Consumes all prior tasks.

- [ ] **Step 1: Run automated verification**

Run:
```sh
go test ./...
pnpm --dir frontend run typecheck
pnpm --dir frontend run build
pnpm --dir frontend run lint
```
Expected: `go test ./...` pass; typecheck zero errors; build exit 0; capture full Biome output and separately confirm touched/new files clean with:
```sh
pnpm --dir frontend exec biome check <all touched/new frontend-relative paths>
```
If full repo lint has broad pre-existing issues (per AGENTS.md), report touched-file cleanliness separately; do not mass-format unrelated files.

- [ ] **Step 2: Run all spec guard checks**

Run:
```sh
rg -n "from ['\"]vscode-workbench['\"]|useWorkbenchStore|VSCodeWorkbench|elements/all|global\\.css|vscode-workbench/styles/(menu-bar|icon-button|activity-bar|tab-strip|panel|status-bar|context-menu|sidebar)" frontend/src
rg -n "vscode-workbench/react" -A2 frontend/src
rg -n "absolute bottom-0|bottom-0 right-0" frontend/src
rg -n "avoidCollisions" frontend/src/components/editor/TerminalPanel.tsx
rg -n "reveal-in-explorer" frontend/src
rg -n "window\\.confirm|\b(window\\.)?(confirm|prompt|alert)\\(" frontend/src --glob '*.ts*'
rg -n "<button|<input|<select|<textarea" frontend/src/components/editor frontend/src/components/workbench frontend/src/components/controls frontend/src/pages --glob '*.tsx' --glob '!**/Workspace.tsx' --glob '!**/Footer.tsx'
rg -n "bg-background|text-foreground|bg-card|text-card-foreground|bg-popover|text-popover-foreground|bg-primary|text-primary-foreground|bg-secondary|text-secondary-foreground|bg-muted|text-muted-foreground|text-accent-foreground|bg-destructive|text-destructive|border-border|border-input|border-ring|ring-ring|ring-offset-background|bg-input|bg-foreground|text-background|border-destructive|ring-destructive|sidebar|chart-" frontend/src/components/ui
rg -n -- "--primary:|--accent:|--secondary:|--muted:|--destructive:" frontend/src/index.css
rg -n "@vscode-elements|@vscode/codicons|ui-legacy" frontend/src frontend/package.json
pnpm --dir frontend why @vscode-elements/elements
rg -l "vscode-elements|codicons|lit-html" frontend/dist
```
Expected: first zero; second only WorkbenchShell/TitleBar/ResizablePane; third zero; fourth shows downward props; fifth zero; sixth zero (all native confirm/prompt/alert gone; beforeunload not matched); seventh zero in app component dirs (shadcn internals under `components/ui/` are excluded by the path list; dead legacy Workspace/Footer excluded; report any hit in app components); eighth zero (restyled shadcn components contain no shadcn palette tokens; brand `bg-accent`/`text-white` is allowed); ninth no shadcn palette block added; tenth `frontend/package.json` no direct @vscode-elements/codicons and no ui-legacy imports (transitive lockfile/node_modules mention in why output accepted); last zero/matches report carefully (no bundled elements). Also verify `frontend/src/components/ui/{Select,Slider,Toggle}.tsx` absent, `frontend/src/components/ui-legacy` removed, and `frontend/src/components/editor/{Header,TopMenu,LeftBar,TabBar,TabContextMenu}.tsx` absent.

- [ ] **Step 3: Review final diff/status and manual verification handoff**

- Run `git status --short`; confirm only intended code/docs changes plus pre-existing `wails.json`, design doc, and plan doc; no commits/branches created; `wails dev` never run; no long-running processes left.
- Fix any failures found and re-run affected checks until green; do not claim manual runtime verification was performed automatically. Provide the user the spec §11 manual checklist (startup/layout, shadcn controls everywhere, terminal full redesign/downward dropdown/hide/maximize/sash, activity bar/sidebar/reveal, tabs/context/dirty AlertDialog, Monaco/LSP, menus/palette/status, Settings/LSP Inspector/dialogs, themes, persistence/shutdown) for verification in the Wails desktop app.
