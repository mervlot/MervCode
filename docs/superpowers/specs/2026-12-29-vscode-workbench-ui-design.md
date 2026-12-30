# MervCode UI: `vscode-workbench` layout shell + shadcn/ui controls

Date: 2026-12-29
Status: Approved by user (2026-12-29). Implementation plan: `docs/superpowers/plans/2026-12-29-vscode-workbench-shadcn-ui.md`.
Scope: Replace MervCode's hand-rolled UI chrome and small controls with (a) `vscode-workbench` layout primitives and (b) shadcn/ui components, plus a terminal header/dropdown redesign, React 18 -> 19 upgrade, and keeping every existing IDE feature working unchanged (Monaco + LSP, file tree/search/Git, language panels, xterm + go-pty terminals, settings, LSP inspector, command palette).

Revision note: the first draft of this document (pure `vscode-workbench` composition) was superseded by the user's follow-up: install shadcn/ui, replace all dropdowns/buttons/small components with shadcn, and fix the terminal (which looks bad and whose profile dropdown opens upward instead of down). The user chose **Hybrid: workbench layout + shadcn controls** when asked how far shadcn should take over.

Builder-check resolutions (2026-12-29, after user answers):
- Terminal redesign is **full panel scope** (user-selected): header/tabs/profile dropdown **plus** xterm viewport chrome (padding, scrollbar) and a MervCode-tuned xterm palette for dark/light, while preserving every existing terminal setting and all PTY logic.
- Dirty-tab discard prompt is migrated to shadcn `AlertDialog` (user-selected) via a deferred pending-close state in `useTabManager`; close method signatures stay synchronous and every close entry point routes through it. Only the browser-native `beforeunload` warning stays native.
- Terminal profile menu **always opens downward** and never flips upward: `avoidCollisions={false}` plus a trigger-measured scrolling max-height, rather than relying on Radix flip/collision behavior.
- "Reveal in Explorer" uses a state-driven `{ path, nonce }` request passed from `Home` through `Sidebar` to `ExplorerPanel` (waits for async `root` load), not a synchronous window event + wrapped setter (which is lost when `ExplorerPanel` is unmounted or its root has not loaded yet).
- pnpm's `autoInstallPeers: true` will auto-install the non-optional `@vscode-elements/elements` peer (and its transitive deps) of `vscode-workbench@0.1.3` into `node_modules`/`pnpm-lock.yaml`; that transitive presence is acceptable as long as it is not a root `package.json` dependency, is not imported anywhere in `frontend/src`, and is not bundled.

---

## 1. Intent and why

MervCode's current shell is entirely hand-rolled: `Header` + `TopMenu`, `LeftBar` + `Sidebar`, `TabBar`, `TabContextMenu`, `EditorArea` with embedded `TerminalPanel`, and `StatusBar`, plus hand-rolled `Select`, `Slider`, `Toggle`, custom fixed-overlay dialogs, and raw `<button>`/`<input>`/`<select>` controls across every side panel.

The user asked to:
1. Pull in `https://github.com/mode777/vscode-workbench` and replace the current UI.
2. Install shadcn/ui and use its components to replace all the dropdowns, buttons, and other small components.
3. Fix the terminal, which "looks really bad", and specifically its profile dropdown, which opens upward and is clipped (screenshot shows the menu anchored upward through `absolute bottom-0` inside the terminal bar).

The design keeps MervCode's real state and backends as the single source of truth and uses:
- **`vscode-workbench@0.1.3`** only for the structural workbench layout primitives and class-scoped CSS: `WorkbenchShell`, `TitleBar`, `ResizablePane`, and `tokens.css` / `shell.css` / `title-bar.css` / `resizable-pane.css`.
- **shadcn/ui** (Radix primitives + `cmdk`, styled to MervCode's tokens) for all interactive UI: menubar, buttons, dropdowns, context menus, selects, sliders, switches, dialogs, inputs, tabs, command palette, status bar controls, terminal header, activity bar, editor tabs, side-panel controls.
- **lucide-react** (already installed) for new icons. No `vscode-elements` custom elements and no `@vscode/codicons` font are needed.

What `vscode-workbench` is (verified by cloning commit `f3d1b4e` into `/tmp/opencode/vscode-workbench` and running its full `npm run check`: 394 tests across 50 files, lint/format/tsc, all sample builds passed):
- Published npm package `vscode-workbench` `0.1.3`, MIT. Subpath exports `./react`, `./core`, `./elements/*`, `./styles/*.css`.
- `/react` primitives are controlled, presentational, layout-only. They own no domain state and no store reads.
- Its root preset (`VSCodeWorkbench`, `useWorkbenchStore`) bundles mock file tree/documents/SCM/chat/terminal, placeholder toasts, a `"preview"` badge, and a Zustand store persisted under `desktop-ui-template:v1`. **We do not use it.**
- Peer deps: `react >=19`, `react-dom >=19`, `@vscode-elements/elements >=2.5.1 <3` (only needed by its `./elements/*` subpaths, which we will not import). Runtime dep `zustand ^5.1.0` is transitive and unused by our imports.
- `./react` peer-requires React 19, so `frontend/package.json` must move from React 18 to React 19.

---

## 2. Goals, non-goals, anti-goals

### Goals
- Keep MervCode's region layout (native OS title bar above, then title bar strip, activity bar + resizable sidebar left, editor center, resizable bottom terminal panel, status bar bottom).
- Use `vscode-workbench` primitives for the shell: `WorkbenchShell` (`.workbench` / `.workbench-body` / `.workbench-center` layout), `TitleBar` (`.titlebar` structure), `ResizablePane` (sidebar and bottom panel sashes with pointer/keyboard/double-click reset), and their class-scoped CSS.
- Use shadcn/ui for every interactive control in the app:
  - Shell: `Menubar` top menus, `Button` title-bar actions, `Button` activity-bar items, `Button`-based editor tabs, `ContextMenu` tab menu, `Button`/`DropdownMenu` terminal header and profile picker, `Button` status-bar items, `CommandDialog`/`Command` command palette.
  - Panels/dialogs: `Dialog`/`AlertDialog` for Settings, LSP Inspector, Toolchain Prompt, PathValue viewer, Explorer prompts/delete confirm, and the dirty-tab discard prompt; `Input`, `Textarea` (if any), `Select`, `Slider`, `Switch`, `Button`, `Tabs`, `ScrollArea`, `Separator`, `Badge`, `Tooltip` as appropriate across Explorer, Search, Source Control, Android, JVM, Go, Rust, C++, image/spreadsheet viewers, EmptyState, ErrorBoundary.
- Redesign the **full terminal panel**: single compact shadcn-styled header (session tabs + new terminal + profiles dropdown + maximize + close), empty state, xterm viewport chrome (padding/scrollbar), and a MervCode-tuned dark/light xterm palette (keeping existing terminal settings and all PTY behavior unchanged); replace the clipped upward-opening profile menu with a Radix `DropdownMenu` portaled to `document.body` that **always opens downward** (`side="bottom"`, `avoidCollisions={false}`, trigger-measured max-height with internal scroll).
- Keep MervCode's visual identity: dark pure-black (`#000000`) surfaces, `#3b82f6` accent; light `#ffffff` canvas with `#fafafa` chrome and `#0078d4` accent; flat surfaces; no gradients/glows; Monaspace editor font; Monaco `merv-dark` / `merv-light`.
- Preserve state/data flow: `Home` / `useTabManager` / `useFileOps`, `ThemeContext`, `useEditorSettings`, `persistence.ts`.
- Preserve all IDE functionality and shortcuts: Monaco tabs with LSP/format/lint, dirty prompts, tab drag reorder, context actions, side panels, xterm PTY sessions (shell + ADB profiles), Settings, LSP Inspector, Command Palette, project persistence, pagehide shutdown/lifecycle.
- Upgrade to React 19 cleanly; keep strict TypeScript (`exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`) and production build green.

### Non-goals
- Using the `vscode-workbench` root preset, its Zustand store, `useWorkbenchStore`, mock data, toast placeholders, upstream window-control buttons, or upstream demo state. Native OS window decorations remain (`main.go` `Frameless: false`).
- Using upstream `MenuBar`, `ActivityBar`, `TabStrip`, `Panel`, `StatusBar`, `IconButton`, `<vscode-*>` custom elements, or importing `@vscode-elements/elements` / `@vscode/codicons` (explicitly chosen away from in hybrid scope; pnpm may still auto-install `@vscode-elements/elements` transitively as `vscode-workbench`'s peer — see §5.1).
- Adopting shadcn's default neutral/oklch palette, CSS variable names that collide with MervCode's Tailwind theme, sidebar/chart themes, or a shadcn `Sidebar` component.
- Adding a secondary/right sidebar, chat panel, notifications/toasts, split editor groups, or a frontend test runner (none exists today).
- Changing Go backend, Wails window options, LSP protocol, PTY lifecycle, or `AGENTS.md` rules.
- Converting `Workspace.tsx` / `Footer.tsx` (currently unimported dead components) or doing repo-wide icon replacement of bootstrap-icons in business logic. New shell/terminal icons use lucide; existing panel icons may remain bootstrap-icons.
- Replacing the browser-native `beforeunload` dirty warning with custom UI (browsers do not allow custom dialogs there). All in-app dirty discard prompts (`useTabManager` close flow and ExplorerPanel delete confirm) **are** migrated to shadcn `AlertDialog`; ExplorerPanel's `prompt()` dialogs migrate to shadcn `Dialog`.

### Anti-goals (ways this fails even if it compiles)
- Unmounting `TerminalPanel` (or its PTY sessions) when hiding the bottom panel. Its unmount cleanup calls `StopTerminal` for every live session and disposes xterm.
- Unmounting Monaco editors when maximizing the bottom panel or switching tabs. Never pass `panelMaximized={true}` to `WorkbenchShell` (its implementation renders `{null}` instead of `children`), and never stop mounting inactive `FileViewer`s.
- Passing `panel={undefined}` when closing the terminal; that unmounts `TerminalPanel`. Keep the bottom `ResizablePane` mounted and hide via CSS (`display: none`).
- Terminal profile dropdown still clipped or opening upward because it stays inside the panel's `overflow: hidden` / uses `absolute bottom-0`, or because Radix flips it upward on collision. It must be a Radix `DropdownMenu` portal that always renders below the trigger (see §8.7).
- Reveal in Explorer dispatching the synchronous window event before `ExplorerPanel` mounts/loads its root (lost event, feature silently does nothing). Must use the state-driven reveal request (§8.5).
- Dirty-tab close still calling native `window.confirm` (or any close path bypassing the deferred AlertDialog / skipping active-tab fallback or editorRef cleanup). See §8.11.
- Clobbering MervCode's theme: shadcn's default `--accent`, `--primary`, `--secondary` variables/Tailwind colors conflict with MervCode's existing `bg-accent` (brand blue), `text-primary` (main text), `text-secondary` (muted text). Must restyle shadcn component classes to MervCode tokens instead of importing shadcn's palette.
- Windows case-insensitive filename collisions: existing `frontend/src/components/ui/Select.tsx`, `Slider.tsx`, `Toggle.tsx` (uppercase) collide with shadcn's generated `select.tsx`, `slider.tsx`, `switch.tsx` on Windows. Delete old hand-rolled files before adding shadcn ones.
- Importing upstream `global.css` or CSS bundles with bare `button`/`a`/`*` rules that beat Tailwind v4 layered utilities.
- Radix `Select` runtime error from `<SelectItem value="">`: empty-string item values are forbidden by Radix; map `""` to a sentinel value.
- Menu items with shortcuts that aren't real bindings, or placeholder/no-op actions.
- Committing changes, running `wails dev`, or clobbering `wails.json` (user's uncommitted `--host` edit). The user's uncommitted `bottom-0` terminal menu edit is intentionally superseded because that hand-rolled menu is being replaced by shadcn `DropdownMenu`.

---

## 3. Constraints and repo rules

1. **AGENTS.md takes precedence:**
   - Use `pnpm` for every frontend command (`pnpm --dir frontend ...`); never npm locally. Lockfile is `frontend/pnpm-lock.yaml`.
   - **Never run `wails dev`**; do not start long-running watchers/servers.
   - **Do not commit changes or create branches** unless requested (also applies to this doc and implementation).
   - Preserve existing uncommitted `wails.json` (`--host` flag). `TerminalPanel.tsx`'s uncommitted `bottom-0` profile menu line is replaced as part of the requested fix.
   - Core layout stays sidebar left, editor center, terminal bottom, status bar bottom.
   - `gofmt` if any Go file changes (none planned). Do not touch Go files or `frontend/wailsjs/` generated bindings.
2. **Strict TypeScript (`frontend/tsconfig.json`):**
   - `strict`, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `isolatedModules`, `noUncheckedSideEffectImports`, `skipLibCheck`, `"types": []`, `moduleResolution: "bundler"`, `jsx: "react-jsx"`.
   - Never pass `prop={cond ? val : undefined}` for an optional prop typed `?: T`; omit via conditional spread or pass non-undefined.
   - Type-only imports must use `import type`.
   - Add `"baseUrl": "."`, `"paths": { "@/*": ["./src/*"] }` for shadcn imports; configure matching Vite alias.
3. **CSS cascade with Tailwind v4:**
   - `frontend/src/index.css` starts with `@import "tailwindcss";` and defines MervCode tokens via `@theme inline`. Unlayered CSS beats Tailwind layers, so unlayered component CSS and our existing global focus/scrollbar rules can override utility classes.
   - Upstream `tokens.css`, `shell.css`, `title-bar.css`, `resizable-pane.css` contain only class/custom-property selectors (verified); safe to import.
   - Do not import `global.css`, `workbench.css`, `styles/index.css`, `styles`, `sidebar.css`, `menu-bar.css`, `icon-button.css`, `activity-bar.css`, `tab-strip.css`, `panel.css`, `status-bar.css`, `context-menu.css`.
4. **Wails asset serving:** `main.go` embeds `//go:embed all:frontend/dist/*`; Vite builds to `frontend/dist`. No new static assets needed (no codicon font).
5. **Native OS frame:** `main.go` `Frameless: false`; no custom window-control buttons and no `.draggable` on workbench chrome.

---

## 4. Approaches

### Approach A — Hybrid: `vscode-workbench` layout + shadcn/ui controls (chosen by user)
Keep `vscode-workbench` for layout structure (`WorkbenchShell`, `TitleBar`, `ResizablePane`, tokens/shell/title-bar/resizable CSS). Build every interactive component with shadcn/ui (Radix) using MervCode's palette tokens. Drop upstream interactive primitives and custom elements/codicons.
- Pros: real workbench layout and sash mechanics from `vscode-workbench`; consistent, accessible shadcn/Radix controls everywhere; portal-based dropdowns/selects/menus cannot be clipped; terminal redesign naturally fits; single UI primitive library for all small components.
- Trade-off: we own the shadcn component restyling and the thin shell composition layer.

### Approach B — Fully shadcn, drop `vscode-workbench` entirely (rejected by user)
Build shell layout too with shadcn's `Resizable`/Tailwind and drop `vscode-workbench`.
- Why not chosen: user wanted both the pulled workbench layout and shadcn controls; `vscode-workbench`'s shell/title-bar/resizable CSS + sash behavior is already tested and gives the VS Code-like workbench frame without rebuilding it; dropping it would also remove the React 19 peer driver. (Could be revisited later; not scoped now.)

### Approach C — Upstream chrome + shadcn only inside panels (rejected by user)
Keep upstream `MenuBar`/`ActivityBar`/`TabStrip`/`Panel`/`StatusBar`/`IconButton` (and codicons/custom elements), use shadcn only for MervCode's own controls. Rejected because user asked shadcn to replace all dropdowns/buttons/small components and the terminal dropdown/header should be shadcn.

### Approach D — Upstream preset or fork (rejected earlier)
`<VSCodeWorkbench>` preset or vendored fork fights a parallel Zustand store/mock domain data and placeholder commands. Not compatible with MervCode's single source of truth.

---

## 5. Packages, shadcn bootstrap, and theme strategy

### 5.1 React 19 first (two-step validation)
Install and fix React 19 **before** adding the UI library so type failures are isolated:
1. `pnpm --dir frontend add react@^19 react-dom@^19`
   `pnpm --dir frontend add -D @types/react@^19 @types/react-dom@^19`
   Run `pnpm --dir frontend run typecheck` on the *existing* UI and fix only React 19 type errors:
   - Global `JSX` namespace removed -> use `React.JSX.Element` or `import type { JSX } from "react"`.
   - `useRef<T>()` with no argument now errors -> pass `null`/`undefined` (`rg -n "useRef<[^>]+>\\(\\)" frontend/src`).
   - Ref callbacks returning values now error -> use block bodies `ref={(el) => { refs.current[i] = el; }}`.
   - `ReactDOM.createRoot` is already used in `main.tsx`.
   Confirm `pnpm --dir frontend run build` still succeeds on the old UI.
2. Then add UI deps:
   - `pnpm --dir frontend add vscode-workbench@0.1.3` (exact pin; upstream is `0.x`).
   - Add shadcn runtime deps (exact versions resolved by pnpm lockfile): `class-variance-authority`, `clsx`, `tailwind-merge`, `radix-ui` or individual `@radix-ui/react-*` pulled by `shadcn add`, `cmdk` (for `command`), `tw-animate-css` (CSS animations import). Dev dep `@types/node` if using `node:url`/`path` in Vite config (recommended for shadcn docs; also keeps Biome/TS editor happy).
   - **Do not add** `@vscode-elements/elements` or `@vscode/codicons` to `frontend/package.json` dependencies or import them anywhere in `frontend/src`. Note: `vscode-workbench@0.1.3` declares `@vscode-elements/elements >=2.5.1 <3` as a **non-optional peer** (no `peerDependenciesMeta`), and this repo's pnpm has `autoInstallPeers: true` (recorded in `frontend/pnpm-lock.yaml`), so `pnpm add vscode-workbench@0.1.3` will automatically install `@vscode-elements/elements` (plus `lit`, `@lit/context`, and its peer `@vscode/codicons`) transitively into `node_modules` and `pnpm-lock.yaml`. That transitive presence is expected and acceptable because nothing imports it and Vite will not bundle it; do not edit `frontend/pnpm-workspace.yaml` just to suppress the peer.

### 5.2 shadcn project bootstrap
1. Add path aliases:
   - `frontend/tsconfig.json`: `"baseUrl": "."`, `"paths": { "@/*": ["./src/*"] }`.
   - `frontend/vite.config.ts`: `resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } }` (ESM-safe on Windows; import `fileURLToPath` from `node:url`).
2. Create `frontend/components.json`:
   ```json
   {
     "$schema": "https://ui.shadcn.com/schema.json",
     "style": "new-york",
     "rsc": false,
     "tsx": true,
     "tailwind": { "config": "", "css": "src/index.css", "baseColor": "neutral", "cssVariables": true, "prefix": "" },
     "iconLibrary": "lucide",
     "aliases": {
       "components": "@/components",
       "utils": "@/lib/utils",
       "ui": "@/components/ui",
       "lib": "@/lib",
       "hooks": "@/hooks"
     }
   }
   ```
   (Tailwind v4 uses `"config": ""` — CSS-first config.)
3. Create `frontend/src/lib/utils.ts` with standard `cn(...inputs: ClassValue[])` using `clsx` + `twMerge`.
4. **Delete old hand-rolled UI files first** (Windows case-insensitive safety): `frontend/src/components/ui/Select.tsx`, `Slider.tsx`, `Toggle.tsx` (only importer is `SettingsPanel.tsx`, which is being rewritten). Then add shadcn components under lowercase kebab filenames via `pnpm dlx shadcn@latest add --yes`:
   `button`, `menubar`, `dropdown-menu`, `context-menu`, `select`, `slider`, `switch`, `dialog`, `alert-dialog`, `input`, `textarea`, `tabs`, `tooltip`, `scroll-area`, `separator`, `badge`, `command`.
   (No `resizable` — `ResizablePane` from `vscode-workbench` is used; no `sidebar`/`sheet`/`sonner`.)
   If `shadcn add` attempts to modify `index.css`, keep only our own theme setup and `@import "tw-animate-css";`; do not let it replace MervCode's palette variables.
5. `frontend/src/index.css`: add `@import "tw-animate-css";` immediately after `@import "tailwindcss";` (imports must precede other statements). Do **not** paste shadcn's `:root` neutral/oklch palette or `--sidebar-*`/`--chart-*` blocks.

### 5.3 Token collision resolution (critical)
MervCode's `@theme inline` already uses these Tailwind color names, and many existing components rely on them:
- `--color-accent` = brand blue (`bg-accent` buttons/bars, `hover:bg-accent/40`, etc.)
- `--color-accent-fg`, `--color-accent-strong`, `--color-accent-soft`, `--color-accent-soft-strong`
- `--color-primary` = main text (`text-primary` everywhere)
- `--color-secondary` = muted text (`text-secondary`)
- `--color-subtle` / `--color-subtle-strong` = borders

shadcn's generated components use `bg-primary`, `text-primary-foreground`, `bg-secondary`, `text-secondary-foreground`, `bg-accent`, `text-accent-foreground`, `bg-muted`, `text-muted-foreground`, `bg-popover`, `bg-card`, `bg-background`, `text-foreground`, `border-border`, `border-input`, `ring-ring`, `bg-destructive`, etc., and shadcn's default theme defines `--primary`, `--accent`, `--secondary` as different colors. **Do not add shadcn CSS variables that redefine MervCode's `--accent`/`--primary`/`--secondary` theme mappings.** Instead, after generating shadcn files, restyle the generated component class strings once to MervCode utility tokens (we own `src/components/ui/*.tsx` source):

| shadcn class intent | MervCode class to use |
| --- | --- |
| `bg-background`, `text-foreground` | `bg-canvas`, `text-primary` |
| `bg-card`, `text-card-foreground` | `bg-surface`, `text-primary` |
| `bg-popover`, `text-popover-foreground` | `bg-surface`, `text-primary` |
| `bg-primary`, `text-primary-foreground` (default button) | `bg-accent`, `text-white` (hover: `bg-accent-strong`; do not replace MervCode's standalone `text-primary`) |
| `bg-secondary`, `text-secondary-foreground` | `bg-surface-2`, `text-primary` (hover `bg-hover`) |
| `bg-accent`, `text-accent-foreground` (shadcn hover/active rows) | `bg-hover`, `text-primary` |
| `bg-muted`, `text-muted-foreground` | `bg-hover` or `bg-surface-2`, `text-tertiary`; `placeholder:text-muted-foreground` -> `placeholder:text-faint` |
| `bg-destructive`, `text-destructive`, `text-destructive-foreground` | `bg-danger`, `text-danger`, `text-white` |
| `border-border`, `border-input`, `divide-border` | `border-subtle`, `border-subtle-strong`, `divide-subtle` |
| `ring-ring`, `border-ring` | `ring-accent`, `border-accent` |
| `bg-input/...` | `bg-surface-2/...` |
| `shadow-lg`/`shadow-md` on overlays | `shadow-app` (flat MervCode shadow); radii `rounded-md` -> `rounded` (4px) where matching MervCode density |
| `text-destructive` hover states | `text-danger` / `hover:bg-danger-soft` |

Notes:
- **Replace shadcn `bg-accent` occurrences inside `src/components/ui/*.tsx` only** (they mean subtle hover). Never global-search/replace `bg-accent` across MervCode (it means brand blue there).
- Restyle only class tokens; keep Radix structure, `data-slot` attributes, accessibility, `cva` variants, and focus behavior. Components remain recognizable shadcn source, customized to MervCode tokens.
- Portaled shadcn content (DropdownMenu, Select, Dialog, Tooltip, Menubar, CommandDialog) renders under `<body>`; Tailwind classes resolve MervCode CSS variables (`--bg-*`, `--text-*`, `--border*`, `--accent*`) defined on `:root[data-theme]` on `<html>`, so both themes apply automatically.
- Global unlayered focus rule in `index.css` (`:where(button, a, [role=...]):focus-visible { outline: 2px solid var(--border-focus); outline-offset: -1px; }`) can override shadcn utility ring classes. Resolve to one focus treatment: either keep the existing global outline and remove duplicate `focus-visible:ring-*` from restyled components, or scope the global rule to exclude shadcn `[data-slot]` elements and keep shadcn rings. Prefer keeping the subtle 2px focus outline (MervCode native feel) with no double ring; builder ensures only one visible focus indicator.
- `Button` sizing: default shadcn sizes are large for a dense IDE; adjust base/variant sizes (e.g. default `h-8 px-3 text-[12px]`, `sm` `h-7 px-2.5 text-[11.5px]`, `icon` `size-7`) or pass compact `className="h-6 w-6"` at dense panel call sites. Keep touch/click targets reasonable (24-32px).
- `Input`/`SelectTrigger` density: preserve compact panel sizing with `className` (`h-7 text-[12px]`, etc.) while inheriting MervCode borders/focus; avoid fixed shadcn h-9 defaults squeezing panel layouts.

### 5.4 Icons
- Use `lucide-react` (already a dependency) for all new shell/terminal/activity/status/dialog icons.
- Existing panels heavily use `bootstrap-icons` (`<i className="bi bi-...">`); keep those inside migrated shadcn Buttons/Inputs where present to avoid churn and visual regressions. CommandPalette's `Command.icon` currently stores bootstrap icon names; keep that contract or migrate to lucide components (builder call; keeping bootstrap classes inside `CommandItem` is lowest risk).
- No codicon stylesheet, font copy, or `public/codicons/` directory.

---

## 6. CSS wiring and theme bridge

### 6.1 Import order (`frontend/src/main.tsx`)
Vite preserves CSS import order; load upstream tokens first, MervCode base theme second, bridge overrides last:
1. `import "vscode-workbench/styles/tokens.css";`
2. `import "vscode-workbench/styles/shell.css";`
3. `import "vscode-workbench/styles/title-bar.css";`
4. `import "vscode-workbench/styles/resizable-pane.css";`
5. `import "./index.css";` (Tailwind + MervCode tokens + tw-animate-css + fonts + base/scrollbars)
6. `import "./styles/workbench-theme.css";` (token bridge + layout helpers; must come after `tokens.css` and `index.css` for same-specificity overrides)
(Keep existing `installBackendTracing()`/`installFrontendLogging()` side-effect order relative to app imports; CSS order only matters among styles.)

### 6.2 `frontend/src/styles/workbench-theme.css`
Upstream styles used vars:
- `shell.css`: `--vscode-editor-background`, `--vscode-foreground`.
- `title-bar.css`: `--app-titlebar-height`, `--vscode-titleBar-border`, `--vscode-titleBar-activeBackground`, `--vscode-titleBar-activeForeground`, `--vscode-activityBar-foreground`, `--vscode-toolbar-hoverBackground`, `--vscode-input-border`, `--vscode-input-background`, `--vscode-input-foreground`, `--vscode-focusBorder`, `--vscode-descriptionForeground`.
- `resizable-pane.css`: `--app-border`, `--app-panel-border`, `--vscode-sash-hoverBorder`.

`tokens.css` defines `:root` geometry/fonts and `:root[data-theme='dark'|'light']` color values with defaults; override in `workbench-theme.css` after import:
```css
:root {
  --app-titlebar-height: 36px;       /* matches old h-9 header */
  --app-statusbar-height: 24px;      /* matches old h-6 footer; upstream default 22px */
  --app-tabs-height: 35px;
  --app-activitybar-width: 48px;
  --app-font-ui: system-ui stack used by MervCode body (keep consistent with existing UI);
  --app-font-mono: "Monaspace Argon", ui-monospace, monospace; /* keep same stack as editor defaults */
  --app-radius: 4px;
}

:root[data-theme="dark"],
:root[data-theme="light"] {
  --vscode-font-family: var(--app-font-ui);
  --vscode-editor-font-family: var(--app-font-mono);
  --vscode-foreground: var(--text-primary);
  --vscode-descriptionForeground: var(--text-tertiary);
  --vscode-focusBorder: var(--border-focus);
  --vscode-toolbar-hoverBackground: var(--bg-hover);
  --vscode-titleBar-activeBackground: var(--bg-panel);
  --vscode-titleBar-activeForeground: var(--text-primary);
  --vscode-titleBar-inactiveBackground: var(--bg-panel);
  --vscode-titleBar-border: var(--border);
  --vscode-activityBar-foreground: var(--text-primary);
  --vscode-input-background: var(--bg-surface);
  --vscode-input-foreground: var(--text-primary);
  --vscode-input-border: var(--border-strong);
  --vscode-editor-background: var(--bg-canvas);
  --vscode-editor-foreground: var(--text-primary);
  --vscode-sash-hoverBorder: var(--accent);
  --vscode-panel-border: var(--border);
  --vscode-editorGroup-border: var(--border);
  --app-border: var(--border);
  --app-panel-border: var(--border);
  --app-shadow: 0 4px 12px var(--shadow-color);
}
```
Because MervCode theme vars swap under `:root[data-theme="light"]`, these references follow the active theme automatically (values are `var(...)` resolved at use time). Both selectors have same specificity as upstream `tokens.css`; loading `workbench-theme.css` last ensures override.

Layout helpers in `workbench-theme.css`:
```css
.merv-workbench-root {
  width: 100%;
  height: 100dvh;
  overflow: hidden;
  background: var(--bg-canvas);
  color: var(--text-primary);
}

/* Center editor column (WorkbenchShell children) */
.merv-editor-column {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  background: var(--bg-canvas);
}

/* Hide bottom panel without unmounting TerminalPanel (PTYs stay alive) */
.merv-panel-hidden {
  display: none !important;
}

/* Panel maximize WITHOUT WorkbenchShell's panelMaximized prop (which would
   unmount the center children/all Monaco editors). */
.workbench.merv-panel-maximized .merv-editor-column {
  display: none;
}

/* Sidebar content fills ResizablePane */
.merv-sidebar-panel {
  height: 100%;
  min-height: 0;
  overflow: hidden;
}

/* Bottom panel root fills ResizablePane */
.merv-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--bg-canvas);
}

/* Terminal header/tab pill helpers (shadcn Buttons inside) */
.merv-terminal-tab { /* small flex wrapper for select/close sibling buttons */ }
.merv-tab-active-bar { /* 2px accent indicator */ }

/* Optional: prevent pointer capture fights while ResizablePane drags over
   Monaco/xterm; ResizablePane sets body.is-resizing + cursor + user-select. */
.is-resizing .monaco-editor,
.is-resizing .xterm {
  pointer-events: none;
}
```
- `.titlebar` upstream CSS handles titlebar height/padding/border/background; `.titlebar-left`, `.command-center-spacer`, `.titlebar-actions` provide structure. Pass shadcn controls in slots; `.titlebar-actions` already `margin-left: auto`.
- `ResizablePane` left gets `height: 100%; border-right: 1px solid var(--app-border)`; bottom gets `width:100%; border-top:1px solid var(--app-panel-border)` and inline width/height (or `flex: 1 1 auto` when maximized). `.resize-handle:hover/.is-resizing` uses `--vscode-sash-hoverBorder` (bridged accent blue). Sash hit area 7px; left handle positioned `right: -4px`; bottom `top: -4px`.
- Existing global scrollbar styles in `index.css` apply; shadcn `ScrollArea` has its own scrollbar component.

---

## 7. Target layout

```
┌──────────────────────────────────────────────────────────────────────────────────┐
│ [M] [File ▾][View ▾][Navigate ▾][Developer ▾]   [🔍 active/file.ts — workspace]  [sidebar][panel][theme][bug][gear] │  <- TitleBar (36px): shadcn Menubar + Button command center + Button icon actions
├──────┬──────────────────────────────────┬────────────────────────────────────────┤
│ Files│ ResizablePane side="left"        │ EditorTabs (shadcn Buttons/ContextMenu):│
│Search│  ┌────────────────────────────┐  │ [icon file.ts •  ×] [other.ts ×] ... [x all] │
│  Git │  │ ExplorerPanel / Search /   │  ├────────────────────────────────────────┤
│ ...  │  │ SourceControl / Android /  │  │ ToolchainPrompt (Dialog if tools missing)│
│ (48px│  │ Jvm / Go / Rust / Cpp      │  │ ToolBar (if settings.showToolBar)       │
│ act. │  │ (own h-9 headers; shadcn   │  │ tabs.map(t => <div class=block|hidden>  │
│ bar, │  │ Button/Input/Select/... )  │  │   <FileViewer active={...}/></div>)     │
│ shadcn│ └────────────────────────────┘  │ OR <EmptyState onOpenFolder=.../>        │
│ Buttons)  sash (7px, accent hover)     ├────────────────────────────────────────┤
│      │                                  │ ResizablePane side="bottom"              │
│      │                                  │  ┌────────────────────────────────────┐  │
│      │                                  │  │ Terminal header: [shell 1 ×] [+] [▾] … [max][close] │
│      │                                  │  │  DropdownMenu (portaled, opens DOWN) │  │
│      │                                  │  │ xterm viewport(s)                    │  │
│      │                                  │  └────────────────────────────────────┘  │
├──────┴──────────────────────────────────┴────────────────────────────────────────┤
│ ⎇ branch   Ln X, Col Y · TS · 2 unsaved · UTF-8                                  │  <- Status bar (24px, shadcn Buttons/items)
└──────────────────────────────────────────────────────────────────────────────────┘
Portals: Menubar dropdowns, terminal DropdownMenu, Select listboxes, ContextMenu,
CommandDialog, Dialog/AlertDialog (Settings, LSP Inspector, ToolchainPrompt, PathValue, Explorer prompts).
```

---

## 8. Component mapping and behavior contracts

### 8.1 `WorkbenchShell` invariants
- Children of `WorkbenchShell` (inside `.workbench-center`, `.workbench-center { display:flex; flex-direction:column; flex:1; min-width:0; min-height:0 }`) = `<main className="merv-editor-column">...</main>` (the editor area) and `panel` = bottom `<ResizablePane side="bottom" ...>` whose child is the terminal panel wrapper/`TerminalPanel`. Rendering `panel` directly inside `.workbench-center` keeps it a direct flex child; do not wrap it in an extra div that breaks `flex: 1 1 auto` maximize sizing.
- **Never pass `panelMaximized` to `WorkbenchShell`.** Pass `className={panelMaximized ? "merv-panel-maximized" : ""}`; CSS hides `.merv-editor-column` via `display:none` (Monaco stays mounted). Pass `maximized={panelMaximized}` to bottom `ResizablePane` so it sets inline `flex: 1 1 auto` and fills `.workbench-center`; it omits the sash while maximized.
- **Always pass the bottom `ResizablePane`** as `panel`, with `className={terminalOpen ? "" : "merv-panel-hidden"}`. Hiding via CSS `display:none` keeps `TerminalPanel` mounted so PTYs survive.
- `secondarySideBar` omitted (no right sidebar). `statusBar` passed only when `settings.showStatusBar` (safe: no child processes). `overlays` omitted; overlays/dialogs/portals render outside in a fragment (or through body portals) next to the `.merv-workbench-root` wrapper that carries `aria-hidden={settingsOpen || undefined}`.
- Root wrapper:
  ```tsx
  <div className="merv-workbench-root" aria-hidden={settingsOpen || undefined}>
    <WorkbenchShell
      titleBar={<WorkbenchTitleBar ... />}
      activityBar={<ActivityBar ... />}
      {...(sidebarCollapsed ? {} : { primarySideBar: <ResizablePane side="left" ...><Sidebar ... /></ResizablePane> })}
      panel={<ResizablePane side="bottom" ...><TerminalPanel ... /></ResizablePane>}
      {...(settings.showStatusBar ? { statusBar: <StatusBar ... /> } : {})}
      className={panelMaximized ? "merv-panel-maximized" : ""}
    >
      <EditorArea ... />
    </WorkbenchShell>
  </div>
  ```
  (Use conditional spread or `undefined` for JSX props; with `exactOptionalPropertyTypes`, ensure shadcn/custom prop types align; `WorkbenchShell` props are `ReactNode` optional, passing `undefined` is fine for its own JSX since its type is `ReactNode` includes undefined; for our own components be strict.)

### 8.2 Title bar (`TitleBar` primitive + shadcn `Menubar` / `Button`)
New `frontend/src/components/workbench/WorkbenchTitleBar.tsx` (replaces `Header.tsx` + `TopMenu.tsx`). Uses upstream `<TitleBar left center right label="Title bar" />` for structure; **no** window controls, **no** `onDoubleClick`, **no** `.draggable`.

- `left`:
  - Optional small non-interactive app mark (`M` / existing MervCode mark) rendered in `.app-mark`-like span or just the Menubar; no fake window controls.
  - shadcn `Menubar` (`MenubarMenu`/`MenubarTrigger`/`MenubarContent`/`MenubarItem`/`MenubarShortcut`/`MenubarSeparator`/`MenubarLabel`/`MenubarGroup`):
    - **File**: Open Folder (`open-folder`), Save (`save-file`, Ctrl+S), separator, Close Tab (`close-tab`, Ctrl+W), Close All Tabs (`close-all-tabs`), separator, Quit (`quit`).
    - **View**: dynamic `Hide/Show Sidebar` (`toggle-sidebar`, Ctrl+B), dynamic `Close/Open Terminal` (`toggle-terminal`, Ctrl+\`), dynamic `Switch to Light/Dark Theme` (`toggle-theme`), separator, Command Palette (`command-palette`, Ctrl+Shift+P).
    - **Navigate**: Explorer (`show-explorer`), Search (`go-to-search`), Source Control (`go-to-source-control`), separator, Settings (`open-settings`, Ctrl+,).
    - **Developer**: LSP Inspector (`toggle-lsp-inspector`, Ctrl+Shift+L), separator, Android (`show-android`), Java & Kotlin (`show-jvm`), Go (`show-go`), Rust (`show-rust`), C/C++ (`show-cpp`).
    - Only display shortcuts that actually exist in `Home.tsx` (`Ctrl+S`, `Ctrl+W`, `Ctrl+B`, Ctrl+\`, `Ctrl+Shift+P`, `Ctrl+,`, `Ctrl+Shift+L`). Do not show `Ctrl+O`.
    - Every menu item invokes the shared action table (see 8.4); no disabled prop complexity — guard no-ops inside actions (save with no active file, close tab with no activePath).
- `center`: shadcn `Button` (`variant="outline"` styled like command center, `className="mx-auto h-6 w-[min(44vw,620px)] min-w-[180px] justify-start gap-2 px-2.5 text-xs font-normal"` or wrap in flex container `flex min-w-0 flex-1 justify-center px-2` to center between left/right). Shows search icon (`Search` lucide size 14), active file path relative to workspace root (`relativePath(active.path, rootPath)`) or `"MervCode"`, and workspace folder name hint (`workspaceNameFromPath(rootPath)` hidden under 820px). `onClick={() => setPaletteOpen(true)}`, `title="Command Palette (Ctrl+Shift+P)"`. Do not render upstream `.command-center` markup; keep shadcn Button + MervCode tokens.
- `right` (inside `.titlebar-actions`, which already has `margin-left:auto`, gap, padding):
  - Sidebar toggle: shadcn `Button variant="ghost" size="icon"` lucide `PanelLeft`, `aria-label`/`title` dynamic `Show/Hide Primary Side Bar (Ctrl+B)`, active styling when expanded, `onClick={() => setSidebarCollapsed(v => !v)}`.
  - Terminal toggle: shadcn `Button` ghost icon lucide `PanelBottom` (or `Terminal`), dynamic title `Show/Hide Bottom Panel (Ctrl+\`)`, active styling when open, `onClick`: toggle `terminalOpen` (Home effect clears `panelMaximized` when `terminalOpen` becomes false).
  - Theme: shadcn `Button` ghost icon lucide `Sun`/`Moon`, title dynamic `Switch to Light/Dark Theme`, `onClick={toggleTheme}`.
  - LSP Inspector: shadcn `Button` ghost icon lucide `Bug`, title `LSP Inspector (Ctrl+Shift+L)`, active state when `devToolsOpen`.
  - Settings: shadcn `Button` ghost icon lucide `Settings`, title `Settings (Ctrl+,)`, `onClick={openSettings}`.
  - All `aria-label`, `aria-pressed` for toggles; use `title` for native tooltip (or shadcn `Tooltip` if added cleanly; either acceptable).
- Move `relativePath` / `workspaceNameFromPath` helpers out of `Header.tsx` into `WorkbenchTitleBar.tsx` or `frontend/src/workbench/paths.ts`.
- Delete `Header.tsx` and `TopMenu.tsx` after migration (verify `rg` no importers). `Header`'s `commands` + `GitStatus` branch logic move out (see 8.4 and 8.9).

### 8.3 Activity bar (`ActivityBar.tsx` using shadcn `Button` + lucide)
Replace `LeftBar.tsx` with `frontend/src/components/editor/ActivityBar.tsx` (or `components/workbench/`), styled as an `aside` width 48px (`w-12` or var) `h-full shrink-0 select-none flex flex-col items-center border-r border-subtle bg-panel`, `no-drag`.
- Items sourced from `frontend/src/vars/sideBarTabs.ts` ids/labels, buttons are shadcn `Button variant="ghost" size="icon"` with lucide icons:
  - `explorer` -> `Files`
  - `search` -> `Search`
  - `source-control` -> `GitBranch`
  - `android` -> `Smartphone`
  - `jvm` -> `Coffee`
  - `go` -> `Code`
  - `rust` -> `Cog`
  - `cpp` -> `Braces`
- Layout: core tabs (explorer/search/source-control) at top, a separator (`bg-subtle` 1px), tool tabs (android/jvm/go/rust/cpp), flexible spacer, separator, bottom actions Settings (`Settings` icon) and Theme (`Sun`/`Moon`). Active item shows 2px left accent bar (`bg-accent`) and `bg-hover text-primary`; inactive `text-tertiary hover:text-primary`; `aria-label`, `title`, `aria-pressed`/`aria-current`.
- Props: `activeTab: string`, `sidebarCollapsed: boolean`, `onActivate(id)`, `onOpenSettings()`, `onToggleTheme()`, `theme`.
- Toggle semantics (move `handleTabChange` from old `Sidebar.tsx` into `Home`/ActivityBar):
  - `sidebarCollapsed && id === activeTab` -> `setSidebarCollapsed(false)`
  - `id === activeTab` (sidebar visible) -> `setSidebarCollapsed(v => !v)`
  - else -> `setActiveTab(id); setSidebarCollapsed(false)`
  Active indicator reflects `sidebarCollapsed ? null : activeTab`.
- Delete `LeftBar.tsx` after verifying no importers.

### 8.4 Shared command table (menubar + command palette)
Create `frontend/src/workbench/commands.ts` (or `useShellCommands.ts`) with:
- `Command` interface preserved from `CommandPalette.tsx` (`id`, `label`, `category?`, `shortcut?`, `icon?`, `run`).
- A single action map/command array built in `Home` (memoized) covering existing Header palette ids plus new menu ids:
  - existing: `toggle-terminal`, `toggle-sidebar`, `toggle-theme`, `save-file`, `close-tab`, `close-all-tabs`, `go-to-search`, `go-to-source-control`, `open-settings`, `open-folder`, `toggle-lsp-inspector`, and per-tab `goto-${path}` (`label: t.name`, `category: "Go to File"`, `icon: "file-earmark"`, `run: () => setActivePath(t.path)`).
  - add: `show-explorer`/`show-android`/`show-jvm`/`show-go`/`show-rust`/`show-cpp` (`setActiveTab(id); setSidebarCollapsed(false)`), `command-palette` (`setPaletteOpen(true)`), `quit` (`window.dispatchEvent(new CustomEvent("mervcode:quit"))`).
  - dynamic labels for toggle actions (`Close/Open Terminal`, `Show/Hide Sidebar`, `Switch to Light/Dark`).
  - guarded actions: `save-file` -> `void saveActiveFile(tab.activeFile)` (already guards missing file), `close-tab` -> `if (activePath) tab.closeTab(activePath)`, close-all calls `tab.closeAllTabs`.
- Menubar's `onValueChange`/item `onSelect` dispatches `actions[commandId]?.()`. CommandPalette receives the same `commands` list. This keeps menu/palette from drifting and avoids placeholders.

### 8.5 Primary side bar (`ResizablePane` + slimmed `Sidebar.tsx`)
- In `Home`, render `primarySideBar` only when `!sidebarCollapsed` (matches current unmount behavior; Explorer expansion state lives in `Home` `explorerOpenDirs` and restores):
  ```tsx
  <ResizablePane side="left" size={sidebarWidth} min={200} max={sidebarMaxWidth}
    onSizeChange={setSidebarWidth} onReset={() => setSidebarWidth(280)} label="Primary Side Bar">
    <Sidebar ... />
  </ResizablePane>
  ```
  - Window resize tracking: `sidebarMaxWidth = Math.max(320, Math.min(760, Math.floor(window.innerWidth * 0.55)))` or existing formula `Math.max(320, Math.min(760, window.innerWidth - 280))` (keep existing clamp behavior; store window width in state via `resize` listener or compute/clamp in effect). Clamp `sidebarWidth` on resize to `[200, max]`.
  - Remove old `dragging` state, `startResize` mouse-drag handler, resize button, outer width div from `Sidebar.tsx`; `ResizablePane` sash replaces them.
- `Sidebar.tsx` renders only `<div className="merv-sidebar-panel">` + `<ErrorBoundary label={`${activeTab} panel`} resetKey={activeTab}>` + existing panel switch (ExplorerPanel/SearchPanel/SourceControlPanel/AndroidPanel/JvmPanel/GoPanel/CppPanel/RustPanel/PlaceholderPanel) with identical props. Remove `LeftBar`, `sidebarWidth`, `sidebarCollapsed`, `setSidebarCollapsed`, `dragging`, `startResize`, `onOpenSettings` props (activity bar owns switching/settings). Keep `ErrorBoundary` behavior and panel callbacks `onBack={() => setActiveTab("explorer")}` (sidebar stays open).
- Tab "Reveal in Explorer" integration MUST be **state/prop-driven**, not a window event or wrapped setter: `ExplorerPanel` is unmounted whenever the sidebar is collapsed or another tab is active, and even after mounting its `root` loads asynchronously, so a synchronous event dispatched right after state setters is lost/batched.
  - In `Home`: `const [revealRequest, setRevealRequest] = useState<{ path: string; nonce: number } | null>(null);`
  - `useTabManager` takes `onRevealInExplorer: (path: string) => void` instead of `setActiveTab`. `revealTabInExplorer(path)` calls that callback and no longer dispatches `mervcode:reveal-in-explorer`. Home's callback runs `setSidebarCollapsed(false); setActiveTab("explorer"); setRevealRequest((prev) => ({ path, nonce: (prev?.nonce ?? 0) + 1 }))`.
  - Pass `revealRequest` through `Sidebar` to `ExplorerPanel` (new prop `revealRequest?: { path: string; nonce: number }`). Remove the window-event listener in `ExplorerPanel`; replace it with an effect keyed on `[root?.path, revealRequest?.nonce]` that returns until `root` exists, then runs the existing ancestor-expansion (`ReadDir` for uncached dirs), `setOpenDirs`, and `scrollIntoView` logic. Record handled nonce (e.g. `lastRevealNonceRef`, reset when root path changes) so re-renders don't repeat, while re-revealing the same file produces a new nonce and triggers again. Guard async reads with a cancelled flag. There is no other dispatcher/listener for `mervcode:reveal-in-explorer` in `frontend/src` (verified by rg), so remove the event entirely.
- Sidebar panels themselves are migrated to shadcn controls per §8.10.

### 8.6 Editor area, tabs, and tab context menu (shadcn replaces `TabBar`/`TabContextMenu`/upstream `TabStrip`)
Refactor `EditorArea.tsx`:
- Root becomes `<main className="merv-editor-column">` (no outer full-height flex sizing; shell owns center sizing).
- **Remove `<TerminalPanel>` from `EditorArea`** (moves to Home `panel` slot). Drop terminal-only props (`terminalOpen`, `setTerminalOpen`) and tab-drag/context props no longer needed if new tab component owns drag/context internally; keep all editor data props (`tabs`, `activePath`, `setActivePath`, `language`, `settings`, `cursor`, `setCursor`, `activeFile`, `isDirty`, `closeTab`, `closeOthers`, `closeTabsToRight`, `closeAllTabs`, `copyTabPath`, `revealTabInExplorer`, `onEditorReady`, `onChange`, `onSave`, `onOpenFolder`, `rootPath`). Pass `onReorder` from `tab.reorderTabs` (add to `useTabManager`, sharing existing index-adjust helper `reorderTabsByPath`).
- Keep ToolchainPrompt check state/effect verbatim (same imports `CheckLanguageTools`, `languageLabel`, `toolchainLanguageId`, same effect deps `[language, activePath]`); `ToolchainPrompt` itself migrates to shadcn Dialog/Buttons (see 8.10).
- Tab strip component (`EditorTabs.tsx`, replaces `TabBar.tsx`):
  - Rendered when `tabs.length > 0`, height ~35px (`h-9`), `bg-panel border-b border-subtle flex items-center min-w-0 shrink-0 select-none`.
  - Horizontal scroll container `flex min-w-0 flex-1 items-center overflow-x-auto` (class `merv-editor-tabs-scroll`).
  - Each tab: wrapper `div` `role="tab" aria-selected`, `draggable` with existing HTML5 drag handlers (or new `onReorder(sourcePath,targetPath)` using shared `reorderTabsByPath`), active classes `bg-canvas text-primary` + 2px top accent bar; inactive `bg-tab text-tertiary hover:bg-hover hover:text-secondary`; drop target accent-soft; min/max widths; middle-click (`onAuxClick` button 1) closes; keyboard Enter/Space activate, optional ArrowLeft/Right/Home/End navigation; right-click via shadcn `ContextMenu` (see below).
  - Inside tab: clickable main button area (switch tab; can be a styled native `<button>` or shadcn Button variant ghost with `className` flattening? Avoid nested `<button>`: use a `<div role="tab" tabIndex={0} onClick>` for the tab body or two sibling buttons inside wrapper. Prefer wrapper `div` with onClick/keydown and sibling shadcn `Button` for close so no nested buttons.) `FileTabIcon` shown when `settings.showTabIcons`; title truncated; dirty indicator dot when `isDirty(t.path)` (show on hover vs close button like current, or always show small dot; keep current behavior: dot overlays close button, fades on hover); close action shadcn `Button variant="ghost" size="icon" className="h-5 w-5"` with lucide `X`, `aria-label={`Close ${t.name}`}`, `onClick` stopPropagation + `onTabClose`; title.
  - Right-side close-all button: shadcn `Button variant="ghost" size="icon"` lucide `X`/`XCircle`? Existing uses `x-lg`; use `X` with title "Close all tabs"; visible when tabs > 0; calls `closeAllTabs`.
- Tab context menu: use shadcn `ContextMenu` wrapping each tab (`ContextMenuTrigger asChild` around tab wrapper, `ContextMenuContent` with `ContextMenuItem`s): Close, Close Others, Close to the Right, separator, Close All, separator, Reveal in Explorer, Copy Path. Items call `closeTab(t.path)`, `closeOthers(t.path)`, `closeTabsToRight(t.path)`, `closeAllTabs()`, `revealTabInExplorer(t.path)`, `copyTabPath(t.path)`. Radix closes the menu automatically on select; remove `contextMenu`/`setContextMenu`/`handleContextMenu` state and `setContextMenu(null)` calls from `useTabManager`, delete `TabContextMenu.tsx`, simplify Home/EditorArea props. `revealTabInExplorer` calls Home's `onRevealInExplorer` callback (see 8.5).
  - Dirty close actions route through the deferred shadcn `AlertDialog` flow (§8.11); non-dirty closes remain immediate with the same active-tab fallback and `editorRefs` cleanup as today.
- Keep ToolBar when `tabs.length > 0 && activeFile && settings.showToolBar`; migrate its contents only if it has controls (it currently has none).
- Editor stack: wrapper `flex-1 min-h-0 flex flex-col` -> inner `flex-1 min-h-0 relative`; when `tabs.length === 0` render `<EmptyState onOpenFolder={onOpenFolder} />`; else `tabs.map(t => <div key={t.path} className={`h-full ${t.path === activePath ? "block" : "hidden"}`}><FileViewer ... active={t.path === activePath} /></div>)`. **Never switch to rendering only activeFile.**
- `EmptyState` "Open Folder" button -> shadcn Button (default); keep Ctrl Shift P `kbd` hint.
- `ErrorBoundary` retry button -> shadcn Button; `ToolchainPrompt` modal -> shadcn Dialog/Button (see 8.10).

### 8.7 Bottom panel and terminal redesign (`ResizablePane` + redesigned `TerminalPanel`)
This is the centerpiece of the user's follow-up complaint.

State in `Home`:
- `const [panelMaximized, setPanelMaximized] = useState(false);`
- `const [bottomPanelHeight, setBottomPanelHeight] = useState(() => settings.terminalHeight);` (default 260 from `useEditorSettings`).
- `useEffect(() => setBottomPanelHeight(settings.terminalHeight), [settings.terminalHeight]);`
- `useEffect(() => { if (!terminalOpen) setPanelMaximized(false); }, [terminalOpen]);`
- Window-size-derived `bottomPanelMaxHeight = Math.max(240, Math.min(900, Math.floor(window.innerHeight * 0.85)))` (compute from window height state; clamp `bottomPanelHeight` on resize to `[120, max]`; default settings.terminalHeight=260 within range).
- `handleBottomPanelSizeChange(size)`: `setBottomPanelHeight(size); updateSettings({ terminalHeight: size });` (`ResizablePane` commits once on pointer release or keyboard step; no storage thrash). `onReset={() => handleBottomPanelSizeChange(DEFAULT_TERMINAL_HEIGHT /* 260 */)}` for sash double-click.
- Bottom pane (always mounted):
  ```tsx
  <ResizablePane
    side="bottom"
    size={bottomPanelHeight}
    min={120}
    max={bottomPanelMaxHeight}
    onSizeChange={handleBottomPanelSizeChange}
    onReset={() => handleBottomPanelSizeChange(260)}
    label="Terminal panel"
    maximized={panelMaximized}
    className={terminalOpen ? "merv-panel" : "merv-panel merv-panel-hidden"}
  >
    <TerminalPanel
      visible={terminalOpen}
      fillContainer
      maximized={panelMaximized}
      onToggleMaximized={() => setPanelMaximized((v) => !v)}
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
  ```
  — Wait: `ResizablePane` root gets inline `style={{ height: displaySize }}` (or flex maximized) and class `resizable-pane`; our `merv-panel` class sets flex column/height 100% — inline height from ResizablePane applies to root; `merv-panel` height:100% should not fight inline style (inline wins on height, same value not set conflict except when size given height px, `height:100%` CSS class overridden by inline). Better only use `merv-panel` for background/flex layout on a child, or let `ResizablePane` root contain `<div className="merv-panel h-full">`? The `ResizablePane` root needs to size via inline height; its child must fill it. `.resizable-pane` is block; its child `TerminalPanel` root with `height:100%` fills. If TerminalPanel itself has root `height:100%; display:flex; flex-direction:column; min-height:0; overflow:hidden; background:var(--bg-canvas)`, then no extra wrapper needed, and `ResizablePane` root just gets classes for display none. When maximized ResizablePane gets `flex: 1 1 auto` inline; child height 100% requires parent height definite; `.resizable-pane` maximized flex item has computed height from flex; height:100% of a flex item with flex-basis auto/height auto can be tricky: child `height:100%` resolves against parent's height; parent is flex:1 1 auto (height determined by flex) — usually percentage height inside flex item with definite flex basis works in Chromium if parent is flex item with computed height; to be safe, style `.resizable-pane.is-maximized > .merv-terminal { flex: 1 1 auto; min-height: 0; height: auto; }` or make ResizablePane root itself `display:flex; flex-direction:column`? Upstream `.resizable-pane` CSS not flex. We can add CSS in workbench-theme: `.resizable-pane--bottom { display:flex; flex-direction:column; } .resizable-pane--bottom > * { flex: 1 1 auto; min-height: 0; width: 100%; }` and TerminalPanel `flex: 1 1 auto; min-height: 0` when fillContainer. Then no reliance on percentage height; both normal (pane inline height) and maximized (pane flex 1) work. Document this exact CSS chain and note `TerminalPanel` fillContainer root classes: `h-full min-h-0 flex-1`? If child of flex-column ResizablePane, `flex:1 1 auto; min-height:0;` fills. Keep inline `style={{ height: "100%" }}` optional; use CSS `.resizable-pane--bottom { display:flex; flex-direction:column } .resizable-pane--bottom > .merv-terminal { flex:1 1 auto; min-height:0; }`. Good catch for builder.
  - Hiding: `.merv-panel-hidden { display: none !important; }` on the ResizablePane root. When hidden, inline height irrelevant. Keep `visible={terminalOpen}`.
- `TerminalPanel.tsx` changes:
  - Add props: `fillContainer?: boolean` (default false), `maximized?: boolean` (default false), `onToggleMaximized?: () => void`, `onClosePanel?: () => void`.
  - Keep all existing PTY logic unchanged: mount-only initial terminal profile start effect, unmount-only cleanup `StopTerminal` + dispose, `mervcode:terminal:open` listener, `ListTerminalProfiles` refresh/focus/android device events, `initTerminal`, `addTab`, `reconnectTab`, `closeTab`, `ResizeObserver` fit active terminal, `[visible, activeId]` 160ms fit effect, xterm theme switching (palette constants updated per full redesign below), `containerRefFor` absolute containers per tab, xterm viewport styles.
  - When `fillContainer`:
    - Render root without internal height drag handle (remove the `h-1` drag handle; `ResizablePane` sash is the only resize control). Root: `w-full h-full min-h-0 flex-1 flex flex-col overflow-hidden bg-canvas` (+ `border-t border-subtle` optional; `ResizablePane` already draws top border via `.resizable-pane--bottom`, so omit `border-t` to avoid double line). Inline style: none or `{height: "100%"}`; ignore local `height` state for sizing. Keep local height/drag handle code for non-fillContainer legacy mode (default false) so component remains self-contained; or gate with `!fillContainer`.
    - `visible` prop still passed and used by fit effect; do not set root height 0 when hidden (wrapper hides via CSS); maybe keep `aria-hidden`? Not needed since display:none hides from AT.
    - Header redesign (single row, height 32px / `h-8`): `flex h-8 shrink-0 items-center gap-1 border-b border-subtle bg-panel px-1.5 select-none`.
      - Left: session tabs area `flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto` (no visible scrollbar or styled thin).
      - Each session tab: wrapper `group flex h-6 shrink-0 items-center rounded-md` with active `bg-active text-primary` / inactive `text-tertiary hover:bg-hover hover:text-secondary`; accent indicator maybe bottom/top 2px bar; contains:
        - main select button (shadcn `Button variant="ghost" size="sm"` or styled button with `onClick={() => setActiveId(tab.id)}`, `className="h-6 gap-1.5 px-2 text-xs font-normal ..."`), icon lucide `Smartphone` for adb / `SquareTerminal` for shell size 12, label `tab.label` + ` (${exitCode})` when exited; `aria-label`/title; ensure text truncation if long? keep whitespace-nowrap.
        - reconnect ADB button (only exited adb): shadcn `Button variant="ghost" size="icon" className="h-5 w-5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"` with lucide `RotateCw` size 11, title "Reconnect ADB shell", stopPropagation, `reconnectTab(tab)`.
        - close session button: shadcn `Button variant="ghost" size="icon" className="h-5 w-5 ..."` with lucide `X` size 11, title "Close terminal", stopPropagation, `closeTab(tab.id)`; show on hover/active (`opacity-0 group-hover:opacity-100` or active always visible for usability; builder can make active tab close always visible).
      - Right: action group `flex items-center gap-0.5 shrink-0`:
        - New terminal `+`: shadcn `Button variant="ghost" size="icon" className="h-6 w-6"` lucide `Plus` size 14, title "New Terminal", onClick `addTab()`.
        - Profile picker: shadcn `DropdownMenu` + `DropdownMenuTrigger asChild` wrapping shadcn `Button variant="ghost" size="icon" className="h-6 w-6"` with lucide `ChevronDown` size 14, title "Terminal profiles", `aria-label`; controlled `open={menuOpen}` + `onOpenChange={(open) => { setMenuOpen(open); if (open) void refreshProfiles(); }}`; remove old `menuRef` click-outside/keydown effects (Radix handles). Radix trigger `Button` also toggles.
        - DropdownMenuContent: portal to body automatically (Radix default); never use `absolute bottom-0` or parent-relative positioning, so it cannot be clipped by the panel's `overflow: hidden`. **Always opens downward** (explicit user requirement): pass **`side="bottom"` `align="end"` `sideOffset={4}` `avoidCollisions={false}`** so Radix never flips it upward, and cap height to the space actually available below the trigger with internal scrolling. Measure the trigger button's `getBoundingClientRect()` when the menu opens (via trigger ref + `onOpenChange` or `onPointerDown`), and set inline `style={{ maxHeight: Math.max(96, window.innerHeight - rect.bottom - 12) }}` (optionally also cap at `320px` when space is plentiful), with base class `w-64 overflow-y-auto rounded-md border border-subtle-strong bg-surface p-1 text-primary shadow-app z-50`. Do not rely on `--radix-dropdown-menu-content-available-height` alone, since collision/available-height semantics can change if Radix flips; acceptance requires the menu top edge to be below the trigger bottom edge even with a short panel or small window, scrolling internally instead of overflowing/flipping. Verify the chosen prop is honored by the installed Radix version with a manual check at small window sizes; close/re-measure on window resize if needed.
        - Menu content: `DropdownMenuLabel` "Local shells" / `DropdownMenuGroup` with `DropdownMenuItem`s for available shell profiles and device shells (icons lucide `SquareTerminal`/`Smartphone`, label + detail text two-line layout); `onSelect={() => addTab(profile)}`. `DropdownMenuSeparator` then `DropdownMenuItem` "Refresh devices" with `RotateCw` icon calling `refreshProfiles()`; if no profiles render a disabled item/label "No terminal profiles available." Keep exact profile availability filtering (`p.available`), `profiles` grouping kind shell/adb, and `refreshProfiles()` on open / device events.
        - Separator (shadcn `Separator orientation="vertical" className="mx-0.5 h-4"`).
        - Maximize/Restore panel: shadcn `Button variant="ghost" size="icon" className="h-6 w-6"` lucide `ChevronUp` when not maximized / `ChevronDown` when maximized (title "Maximize Panel Size"/"Restore Panel Size", `aria-pressed={maximized}`, onClick `onToggleMaximized`), rendered only if callback provided.
        - Close/hide panel: shadcn `Button variant="ghost" size="icon" className="h-6 w-6"` lucide `X`, title "Close Panel (Ctrl+\`)", aria-label "Close panel", onClick `onClosePanel`, rendered only if provided.
      - Thus there is **one** header (no upstream `Panel` header above TerminalPanel's session bar). TerminalPanel's header doubles as panel chrome.
    - Viewport: `flex-1 min-h-0 relative` containing each tab's absolute-fill xterm container (`display: tab.id === activeId ? "block" : "none"`); keep contexts/styles. Ensure header does not scroll; xterm viewport background matches canvas (`#000000` dark / `#ffffff` light).
    - Full terminal panel redesign (user-selected scope, beyond just the header):
      - Header/tab strip: compact single row as described above; active session tab gets a subtle accent indicator (`bg-accent`), inactive tabs `text-tertiary hover:bg-hover hover:text-secondary`; session labels truncate with title tooltip; action buttons are compact ghost shadcn Buttons with lucide icons. No duplicate/second header.
      - Empty state (all sessions closed): centered muted lucide `SquareTerminal` icon, short text ("No terminal sessions"), and a shadcn `Button` "New Terminal" calling `addTab()`; initial mount still auto-starts a terminal once (logic unchanged).
      - Viewport chrome: padding around xterm (`p-2` on the container or outer wrapper — verify FitAddon row/col math still matches reported sizes; if padding interferes, apply padding on wrapper outside the measured `.xterm` parent or adjust), thin themed scrollbar for `.xterm-viewport` matching MervCode scrollbar tokens (dark and light), `overscroll-behavior: contain`, no default chunky white scrollbar; clean focus treatment consistent with the shell. Keep the terminal background transparent/canvas-colored so portaled and panel surfaces feel unified.
      - xterm palette: update `XTERM_DARK_THEME` / `XTERM_LIGHT_THEME` constants to a cohesive MervCode palette: background = canvas black/white; foreground = primary text; cursor = brand accent (`#3b82f6` dark / `#0078d4` light) with cursorAccent matching background; selection = translucent accent (`rgba(59,130,246,0.30)` dark / `rgba(0,120,212,0.22)` light); complete ANSI 16-color palette (black/red/green/yellow/blue/magenta/cyan/white + bright variants) chosen for readable contrast on both backgrounds (do not use unreadable pure blue on black). Live `theme` effect keeps updating `term.options.theme` on all sessions; keep `allowTransparency` off / solid canvas background.
      - Keep every existing terminal setting/behavior intact: `defaultShell`, `fontFamily`, `fontSize`, `cursorStyle`, `cursorWidth`, `cursorBlink`, `lineHeight`, `letterSpacing`, `smoothScroll`, `minimumContrast`, `scrollback`, profile selection, reconnect ADB, session switching, ResizeObserver fit, and PTY lifecycle. Visual redesign only changes markup/classes/palette; do not alter PTY/xterm event handling.
    - Preserve user's uncommitted `bottom-0` profile menu edit? The entire hand-rolled menu block (including that line) is removed and replaced by shadcn `DropdownMenu`; this directly implements the requested fix. Do not keep a dead `bottom-0` class elsewhere. All other `TerminalPanel` logic stays.
  - Maximize/hide invariants:
    - Closing/hiding panel (`onClosePanel` -> `setTerminalOpen(false)`) hides wrapper with CSS; TerminalPanel remains mounted; `useEffect` clears `panelMaximized`. Reopening via `Ctrl+\`` / title bar panel button / View menu shows same PTY sessions and scrollback.
    - Maximize sets `ResizablePane maximized` (inline `flex: 1 1 auto`, no sash), WorkbenchShell adds `merv-panel-maximized` class, `.merv-editor-column { display: none }` hides editor without unmounting Monaco; restoring shows editors with state preserved (Monaco `automaticLayout: true` + `editor.layout()` on active/settings effects already handle resize).
    - Fit behavior: existing `ResizeObserver` on active xterm container + `[visible, activeId]` delayed fit run when panel resizes, maximizes, hides/reopens. `ResizablePane` drag only previews locally; on release commits `terminalHeight` setting and fit fires via ResizeObserver on container height change. Good.

### 8.8 Status bar (custom shadcn-styled footer)
Rewrite `frontend/src/components/editor/StatusBar.tsx` using Tailwind + shadcn `Button` for interactive items (no upstream `vscode-workbench` `StatusBar`):
- `<footer className="flex h-6 shrink-0 select-none items-center justify-between border-t border-subtle bg-panel px-2.5 text-[10.5px] text-tertiary">` (height 24px matches `--app-statusbar-height`; or use `h-[var(--app-statusbar-height)]`).
- Left: 
  - Git branch item from `GitStatus(rootPath)` (move fetch logic/interface from deleted `Header.tsx` into StatusBar or a small hook): when repo & branch, shadcn `Button variant="ghost" size="sm"` compact (`h-5 px-1.5 gap-1 text-[10.5px] font-normal text-tertiary`) with lucide `GitBranch` size 12 and truncated branch; onClick -> open Source Control panel (`onOpenSourceControl` prop from Home calling `setActiveTab("source-control"); setSidebarCollapsed(false)`). Refresh on `rootPath` change (and optionally window focus), catch errors -> null.
  - Language item: existing `TechIcon` / `technologyForLanguage(fileType)` + uppercase label (`fileType` = `detectLang(activeFile.name)` or `"txt"`), static span or Button if opening something? Keep static span (no fake affordance). Or lucide icon mapping; preserving TechIcon is fine.
- Right:
  - Unsaved count when `unsavedCount > 0`: accent dot + `${unsavedCount} unsaved` (`text-accent-fg`), static span (or Button saving active file if desired; simplest span matching current behavior).
  - Cursor `Ln {line}, Col {column}` tabular-nums.
  - Separator dot/`Separator` vertical, `UTF-8`.
- Keep current information equivalence: old Header showed branch; now branch lives in status bar (VS Code convention); old StatusBar showed language left, unsaved/Ln/Col/UTF-8 right; place branch + language left, unsaved/Ln/Col/UTF-8 right (or keep old ordering with branch added left). Props: `fileType`, `line`, `column`, `unsavedCount`, `rootPath`, `onOpenSourceControl`. `Home` gates rendering by `settings.showStatusBar` via optional `statusBar` slot.
- If no branch/repo, omit branch button.

### 8.9 Command Palette → shadcn `Command` / `CommandDialog`
Rewrite `frontend/src/components/editor/CommandPalette.tsx` using shadcn `CommandDialog` (or `Dialog` + `Command`):
- Props unchanged: `{ open, onClose, commands }`; `Command` interface unchanged (id/label/category/shortcut/icon/run). Keep `Header.tsx` command construction moved to shared commands table (§8.4) so palette still gets all existing commands + `Go to File` entries.
- Use `CommandDialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}` with `DialogTitle` (sr-only "Command Palette") and `DialogDescription` sr-only / optional. `CommandInput` with controlled query; preserve `">"` prefix behavior: on open reset query to `">"` and focus input (Radix Dialog auto-focus + `requestAnimationFrame` selection range 1,1 if needed). Either:
  - preserve existing fuzzy scoring by using `Command shouldFilter={false}`, `CommandInput value={query} onValueChange={...}`, compute `filtered` with existing `fuzzyScore`, render `CommandList` with `CommandGroup`/`CommandItem` (value/id) and `onSelect` closing palette then running command; or
  - use cmdk built-in filtering with query stripped of leading `>` and `filter` override. Prefer preserving existing fuzzyScore/filter behavior to avoid ranking regressions; `Command` keyboard navigation (ArrowUp/Down, Enter) and Escape work via cmdk + Radix Dialog. Ensure selecting an item runs `cmd.run()` after `onClose()`, same as before.
- Preserve UI: search icon, shortcut kbd, category label, command icon (`<i className={...}>` bootstrap class or lucide if migrated), empty state "No commands match", footer hints (↑↓ Navigate, ↵ Select, Esc). Style `Command`/`DialogContent` with MervCode tokens via restyled shadcn components + className overrides (`max-w-xl`, top margin `mt-[12vh]` or translate; full-width on narrow). Avoid shadcn CommandDialog default centering if it clashes; use custom DialogContent classes with `top-[12vh] translate-y-0`.
- Home's global `Ctrl+Shift+P` still opens it; `Escape` closed via Dialog/Command; while open, Radix modal handles focus.

### 8.10 SettingsPanel and side panels: shadcn controls migration policy
Global policy for **used** components (`rg` inventories; apply across `frontend/src/components/editor/**` and `frontend/src/pages/{ImageViewer,SpreadSheetViewer}.tsx`):
- **Buttons:** every native `<button type="button">` becomes shadcn `<Button>` with an appropriate variant (`ghost` for icon/toolbar/list actions, `outline`/`secondary` for standard panel buttons, `default` for primary CTA like Open Folder/Install/Copy Done, `destructive` for danger like Delete/Kill/Reset confirm). Preserve all `onClick`, `disabled`, `title`, `aria-*`, `type="button"` (Button default type is button? shadcn Button renders `<button>` with `data-slot` and `type` not always set; pass `type="button"` when inside forms or default? Add `type="button"` where original had it to avoid form submits). Icon-only actions use `size="icon"` + compact `className` (`h-6 w-6`, `h-7 w-7`) and keep `title`/`aria-label`. Where an icon is a child `<i className="bi ...">`, keep it or use lucide; do not change the icon set across panels unnecessarily. Use `asChild` when wrapping links/custom triggers; avoid nested `<button>` (e.g., context menu triggers use `asChild` around a non-button div or wrap properly).
- **Inputs:** every `<input>` (all are text/number/search-like; no checkbox/radio found) becomes shadcn `<Input>` with `value`/`onChange`/`placeholder`/`type`/`disabled`/`min`/`max`/`step`/`className` preserved. For compact panels pass `className` to keep `h-7`/`h-6` density; check number input spinners styling. `SpreadSheetViewer` filter input -> `Input` with search icon. `SettingsPanel` search input -> `Input`.
- **Textareas:** none currently; if added use shadcn `Textarea`.
- **Selects:** every native `<select>` becomes shadcn `Select` (`SelectTrigger`/`SelectValue`/`SelectContent`/`SelectItem`). Call sites: `BuildSection` (3), `CppPanel` (2), `JvmPanel` (2), `RustPanel` (3), plus Settings `Select` controls (theme/defaultShell/options). Controlled mapping: Radix `Select` uses `value`/`onValueChange`; **Radix forbids `<SelectItem value="">`** in several versions (throws/at minimum breaks). Map empty string to a sentinel (e.g. `const EMPTY_SELECT = "__empty__"`) in a small local helper/wrapper (e.g. `frontend/src/components/controls/SelectField.tsx` with options array + sentinel translation, or inline at each site). Existing empty options: JvmPanel "Auto-detect..." and "No tasks", RustPanel "Default / workspace root", BuildSection "root project", Settings defaultShell option `value: ""` from schema/shell list. Ensure option label display for current value and `onValueChange` returns `""` for sentinel. Preserve compact height (`SelectTrigger className="h-7 text-[12px]"`), disabled states, and dynamic option lists (e.g. KPM tasks). For many options, `SelectContent` max-height scroll (Radix handles via viewport; style with MervCode popover).
- **Dropdowns/popup menus:**
  - `TopMenu.tsx` -> shadcn `Menubar` in title bar (see 8.2).
  - `TerminalPanel.tsx` profile menu -> shadcn `DropdownMenu` (see 8.7).
  - `ExplorerPanel.tsx` "More Actions" `optionsMenuRef`/`menuOpen` absolute div -> shadcn `DropdownMenu` with button trigger (`Button variant="ghost" size="icon"` lucide `Ellipsis` or existing `bi-three-dots`), items New File/New Folder/Collapse All/Close Folder/Open Folder/recent projects, separators; remove manual click-outside effect and ref.
  - `ExplorerPanel.tsx` tree node right-click fixed `contextMenu` div -> shadcn `ContextMenu` wrapping each node trigger with items New File/New Folder/Rename/Delete (Delete destructive variant/class `text-danger`). Remove fixed-position custom menu; use Radix portal/positioning. Keep `Node` recursion, expansion state, and file actions.
  - `TabBar`/`TabContextMenu` -> shadcn `ContextMenu` per tab (see 8.6); `TabContextMenu.tsx` deleted.
  - Any `details`/`summary` disclosures in JvmPanel/RustPanel/ToolsSection may remain native (they are disclosure widgets, not dropdowns); optionally use shadcn `Collapsible` but not required. Keep behavior.
- **Dialogs/overlays:** replace hand-rolled fixed overlays and `prompt`/`confirm` in used components with shadcn `Dialog`/`AlertDialog`:
  - `SettingsPanel`: keep full-window layout; wrap in shadcn `Dialog` (controlled by Home `settingsOpen`; `DialogContent` full-viewport classes `h-screen w-screen max-w-none rounded-none border-0 p-0 gap-0 bg-canvas flex flex-col`, no duplicate built-in close button or keep a single accessible close/back control; include `DialogTitle`/`DialogDescription` sr-only or visible header; preserve `Ctrl+,` toggle and `Escape` close in Home handler; Home `aria-hidden` wrapper stays or rely on Radix modal). Inside: `Button` for Back, clear search, category nav items (ghost with active bg-hover + left accent bar), group tabs (shadcn `Tabs` controlled by group index/title or `Button` row), reset confirm/defaults `Button` (danger/secondary/success state), shortcuts list unchanged; inputs/selects/sliders/switches migrated; delete `Select.tsx`/`Slider.tsx`/`Toggle.tsx` and their wrappers, replace with `SettingRow` layout + shadcn `Select`, `Slider` (with value label + suffix), `Switch` (`checked`/`onCheckedChange`). `Tabs` usage: use `TabsList`/`TabsTrigger` for group switching if active group renders below; ensure no layout regressions.
  - `LspInspector`: shadcn `Dialog` with large `DialogContent` (`max-w-6xl w-[92vw] h-[85vh] p-0 flex overflow-hidden`), section nav shadcn Buttons, refresh/kill/clear buttons -> Buttons, keep poll/interval logic and layout; add `DialogTitle` visible/sr-only. Remove hand-rolled backdrop/click-outside div (Radix handles overlay click/Escape).
  - `ToolchainPrompt`: shadcn `Dialog` (modal) with Buttons for install/dismiss/retry/copy; keep all Wails calls/progress/install flow/effects intact; ensure controlled open derived from `state.missingType`; `onOpenChange` only closes when dismissed (interactive blocking? existing bg fixed overlay; keep close behavior).
  - `PathValue`: trigger Button opens shadcn `Dialog` with Input? (no input; shows pre + Copy/Done Buttons, `DialogTitle` label, `DialogDescription`; remove Escape listener since Radix handles, or keep harmless); preserve clipboard copy + copied timeout.
  - `ExplorerPanel` new file/folder/rename prompts: replace `window.prompt` with a local shadcn `Dialog` containing `Input` + Cancel/Create buttons (validate non-empty; Enter submits; initial value for rename; target directory logic preserved). Delete confirm `window.confirm` -> shadcn `AlertDialog` with Cancel/Delete; execute `Delete` after confirm.
  - `DiscardChangesDialog` (dirty tab close prompt): shadcn `AlertDialog` driven by `useTabManager.pendingDiscard` (see 8.11).
  - `CommandPalette`: shadcn CommandDialog (see 8.9).
- **Android panel shared classes:** `android/shared.tsx` exports `inputClass`, `buttonClass`, `primaryButtonClass`, `dangerButtonClass` used by `AppsSection`, `BuildSection`, `DevicesSection`, `FilesSection`, `MirrorSection`, `ToolsSection`. Replace raw elements with shadcn `Button`/`Input`/`Select` (using compact className) and remove unused class constants (or keep only non-control layout classes like `panelHeaderClass`, `sectionHeaderClass`, `sectionBodyClass`, `monoClass`, etc.). Do not leave dead exports if Biome flags unused; verify all usages.
- **Media viewers:** `ImageViewer` zoom/reset buttons -> shadcn `Button` ghost/outline small; `SpreadSheetViewer` filter `<input>` -> `Input` (preserve text select, table layout).
- **Other components:** `AndroidPanel` back/refresh buttons -> Button; `SourceControlPanel` buttons; `SearchPanel` search input/clear/result buttons; `GoPanel`/`JvmPanel`/`RustPanel`/`CppPanel` all buttons/inputs/selects; `PlaceHolderPanel`/`ErrorBoundary`/`EmptyState` buttons. Keep all business logic/state/Wails calls byte-identical aside from UI wrapper substitution and replacing Explorer prompts/dialog confirmation state.

### 8.11 Dirty-tab discard AlertDialog (deferred close flow)
User selected migrating `useTabManager`'s dirty-discard confirm to shadcn `AlertDialog` instead of native `window.confirm`. Close methods keep synchronous `void` signatures; when closing dirty tabs, the action is deferred behind a pending descriptor and executed only after confirmation.

- `useTabManager`:
  - Remove `confirmDiscard`/`window.confirm`. Add state:
    ```ts
    type PendingDiscard = {
      kind: "close" | "close-others" | "close-right" | "close-all";
      path?: string;
      dirtyPaths: string[];
      names: string[];
    };
    ```
    (`exactOptionalPropertyTypes` note: only include `path` when relevant, or type `path: string | undefined`; builder's choice but be type-safe.)
  - Internal `requestClose(kind, paths, path?)`: compute `dirtyPaths = paths.filter(isDirty)`. If empty, run the corresponding close logic immediately (exactly the current behavior: next active path fallback for close/closeTabsToRight, `editorRefs.current` cleanup for closeTab, setTabs/setActivePath). If dirty, set pending descriptor with `dirtyPaths` and display names (`tabs.find(...)?.name ?? p`).
  - `closeTab(path)` -> `requestClose("close", [path], path)`; `closeOthers(path)` -> `requestClose("close-others", others, path)`; `closeTabsToRight(path)` -> `requestClose("close-right", removed, path)`; `closeAllTabs()` -> `requestClose("close-all", allPaths)`. Do not call `setContextMenu` (Radix closes automatically; contextMenu state removed).
  - `confirmPendingDiscard()`: clear pending state and execute the matching close operation via shared internal `performClose*` helpers against current tabs/activePath (preserving current active-tab fallback, `setTabs`, `setActivePath`, and `editorRefs` cleanup exactly). `cancelPendingDiscard()`: clear pending state only.
  - Export `pendingDiscard`, `confirmPendingDiscard`, `cancelPendingDiscard` (and remove `confirmDiscard`; verified no external usage, only internal hook).
- New `frontend/src/components/editor/DiscardChangesDialog.tsx` (or rendered directly in Home): shadcn `AlertDialog` controlled by `open={tab.pendingDiscard !== null}`; `onOpenChange={(open) => { if (!open) tab.cancelPendingDiscard(); }}`. `AlertDialogContent` with `AlertDialogTitle` "Discard unsaved changes?", `AlertDialogDescription` mirroring existing wording: single `"<name>" has unsaved changes. Discard them?`, multiple `<n> files have unsaved changes (<names>). Discard them?` (truncate long list if needed), `AlertDialogCancel` "Keep editing" -> cancel, `AlertDialogAction` destructive "Discard changes" -> `confirmPendingDiscard()`. Radix handles Escape/overlay click as cancel. Render in Home alongside CommandPalette/Settings/LspInspector overlays (Radix portals to body).
- Every close entry point stays unchanged and routes through hook methods: `Ctrl+W` shortcut in Home; tab close button; tab middle-click (`onAuxClick`); tab context menu Close/Close Others/Close to Right/Close All; EditorTabs close-all button. Signatures remain synchronous; callers do not await anything.
- `beforeunload` remains the browser-native dirty warning (browsers disallow custom UI there); do not try to show the shadcn dialog on unload.

### 8.12 z-index, portals, and focus
- Radix `Dialog`/`AlertDialog` use portal + overlay; set overlay/content z-index high enough (`z-50` or `z-[70]` for Settings/LspInspector/PathValue to sit above shell). Menubar/DropdownMenu/Select/ContextMenu portals default z-50; since only one modal context is typically active, and portals append to body in open order, standard z-50 works; builder may set Settings LspInspector wrapper to `z-[70]` matching old Settings. Ensure title bar/menubar children do not create stacking context that traps dropdowns — Radix dropdowns portal to body, so they escape.
- Shadcn Dialogs require a `DialogTitle` for accessibility (Radix warns in console otherwise); include visible or `sr-only` titles for CommandPalette, Settings, LspInspector, ToolchainPrompt, PathValue, Explorer prompts, and DiscardChangesDialog. Keep existing `aria-label`s where present.
- Radix modal dialogs manage focus trap/restore; existing keyboard shortcuts in Home already block workspace shortcuts while `settingsOpen`; be aware Home listens to `keydown` on window and Radix also handles Escape/arrow keys; ensure `isTypingTarget` behavior still sees inputs (Radix Select listbox is not an input; Ctrl+B etc. while select open rare; Radix Escape stops propagation? If not, Escape handling in Home only closes palette/settings; no conflict). Keep `Escape` closing Settings via Dialog `onOpenChange` and/or Home handler; avoid toggling twice (Home handler sets false; Dialog onOpenChange false idempotent).
- Radix Select/Dropdown portals should render within body; theme tokens on `:root[data-theme]` apply.

---

## 9. Keyboard shortcuts, events, lifecycle (must not regress)

Keep all of `Home.tsx` behavior; only JSX composition and lifted commands change:
- `settingsOpen` + `Escape` closes Settings (Home handler + Radix Dialog onOpenChange).
- `Ctrl+,` toggles Settings from anywhere (even inputs), closes palette.
- While Settings open, workspace shortcuts blocked.
- `Ctrl+S` everywhere (including sidebar/search inputs): active Monaco editor `getAction("merv-save-file")?.run()` (format-on-save), else `saveActiveFile(tab.activeFile)`.
- Gated by `isTypingTarget(e.target) && !isInsideMonacoEditor(e.target)`:
  - `Ctrl+Shift+P` -> open palette
  - `Ctrl+W` (when activePath) -> `tab.closeTab(activePath)` (dirty tabs open the deferred shadcn AlertDialog per §8.11)
  - ``Ctrl+` `` -> toggle terminal
  - `Ctrl+B` -> toggle sidebar
  - `Ctrl+Tab` / `Ctrl+Shift+Tab` -> `tab.cycleTab(±1)`
  - `Ctrl+Shift+L` -> toggle LSP Inspector
- Monaco `EditorZoom.onDidChangeZoomLevel` fold to `settings.fontSize` unchanged.
- Window custom events:
  - `mervcode:open-file` -> `openPathByString(path, line)`
  - `mervcode:terminal:open` -> `setTerminalOpen(true)` (Android panel)
  - `mervcode:quit` -> `Quit()` (menu Quit dispatches it)
  - Reveal in Explorer is **not** a window event anymore: `useTabManager.revealTabInExplorer(path)` -> Home `onRevealInExplorer` callback (`setSidebarCollapsed(false); setActiveTab("explorer"); setRevealRequest({ path, nonce })`) -> `Sidebar` passes `revealRequest` to `ExplorerPanel` -> effect waits for `root` load then expands ancestors and scrolls; repeated reveal increments nonce. Remove `mervcode:reveal-in-explorer` dispatcher/listener.
- Lifecycle:
  - `pagehide` -> `persistCurrentProjectState()`, `disposeAllConnections()`, `StopLSPBridge()`
  - `beforeunload` -> browser-native dirty warning (not migrated)
  - live content flush 150ms, workspace persistence debounce 800ms
  - `editorRefs`/`onEditorReady`, `savedContent`/`liveContent` dirty tracking unchanged.
- `EditorTabs`/context menu close actions use the deferred `AlertDialog` flow (§8.11) and preserve active tab fallback logic and `editorRefs` cleanup in `useTabManager`.
- Terminal:
  - initial mount effect starts first terminal profile once (unchanged).
  - unmount cleanup stops all PTY sessions (unchanged — why panel stays always mounted).
  - close terminal tab still stops that session; switching sessions preserves xterm instances; reconnect ADB behavior unchanged; profile refresh on trigger open/window focus/android devices event unchanged; profile menu always opens downward with measured max-height (§8.7).
  - full panel visual redesign changes markup/classes/xterm theme palette only; all PTY/xterm event/option handling and terminal settings preserved.
  - `mervcode:terminal:open` can open a specific profile/serial via existing event detail logic — keep listener; Home's listener just sets panel visible.

---

## 10. File-by-file implementation map

### New files
- `frontend/components.json`
- `frontend/src/lib/utils.ts` (`cn`)
- `frontend/src/styles/workbench-theme.css`
- `frontend/src/workbench/commands.ts` (or hook) — shared commands/action table
- `frontend/src/workbench/paths.ts` (if helpers split; optional)
- `frontend/src/components/workbench/WorkbenchTitleBar.tsx`
- `frontend/src/components/editor/ActivityBar.tsx` (replaces LeftBar)
- `frontend/src/components/editor/EditorTabs.tsx` (replaces TabBar + TabContextMenu orchestration)
- `frontend/src/components/editor/DiscardChangesDialog.tsx` (shadcn AlertDialog for dirty-tab deferred close; may instead be rendered inline in Home)
- `frontend/src/components/ui/*` generated by shadcn (button, menubar, dropdown-menu, context-menu, select, slider, switch, dialog, alert-dialog, input, textarea, tabs, tooltip, scroll-area, separator, badge, command), restyled to MervCode tokens
- Optional `frontend/src/components/controls/SelectField.tsx` (empty-value sentinel wrapper; or inline sentinel at call sites)

### Modified files
- `frontend/package.json`, `frontend/pnpm-lock.yaml` — React 19 + types + vscode-workbench@0.1.3 + shadcn deps + @types/node. Neither `@vscode-elements/elements` nor `@vscode/codicons` may appear in root `package.json` dependencies or be imported; pnpm's auto-installed transitive peer entries for them in `pnpm-lock.yaml`/`node_modules` are expected and acceptable (§5.1). Do not edit `frontend/pnpm-workspace.yaml` for this.
- `frontend/tsconfig.json`, `frontend/vite.config.ts` — `@/*` alias
- `frontend/src/main.tsx` — CSS import order (workbench tokens/shell/title-bar/resizable-pane, index.css, workbench-theme.css)
- `frontend/src/index.css` — `@import "tw-animate-css";`, focus-ring reconciliation if needed; keep MervCode theme tokens
- `frontend/src/pages/Home.tsx` — compose WorkbenchShell; panelMaximized/bottomPanelHeight state; window dimensions/max bounds; remove dragging/startResize; move terminal to bottom ResizablePane/TerminalPanel with fillContainer/maximize/close and full redesign props; ActivityBar + Sidebar slot with ResizablePane; StatusBar conditional with rootPath/onOpenSourceControl; TitleBar props/actions; EditorArea props cleanup; `revealRequest` state + `onRevealInExplorer` callback (replaces wrapped setter); render DiscardChangesDialog wired to `useTabManager.pendingDiscard`/confirm/cancel; overlays/dialogs/CommandPalette/Settings/LspInspector in fragment; keep all hooks/effects/shortcuts/lifecycle
- `frontend/src/components/editor/EditorArea.tsx` — merv-editor-column root; EditorTabs + Toolbar + ToolchainPrompt + mounted FileViewer stack + EmptyState; remove TerminalPanel/TabBar/TabContextMenu/contextMenu/drag props (or adapt); add onReorderTabs
- `frontend/src/components/editor/TerminalPanel.tsx` — full terminal panel visual redesign: redesigned shadcn header/session tabs/empty state/viewport padding+scrollbar/xterm dark/light palette (MervCode-tuned, all existing settings preserved); profile DropdownMenu portal pinned downward with `side="bottom"`, `avoidCollisions={false}`, trigger-measured max-height + internal scroll; fillContainer/maximized/onToggleMaximized/onClosePanel props; single header; remove internal drag handle in fillContainer and old hand-rolled `absolute bottom-0` menu; preserve all PTY/xterm logic
- `frontend/src/components/editor/Sidebar.tsx` — slim panel-switch wrapper inside ResizablePane; remove LeftBar/resize/width/collapsed props; pass `revealRequest` prop through to ExplorerPanel; keep ErrorBoundary + other panel props
- `frontend/src/components/editor/StatusBar.tsx` — shadcn-styled footer with branch (GitStatus fetch moved from Header), language, unsaved, Ln/Col, UTF-8; clickable branch opens source control
- `frontend/src/components/editor/CommandPalette.tsx` — shadcn Command/CommandDialog, preserve Command API/`>` prefix/filter/run behavior
- `frontend/src/components/editor/SettingsPanel.tsx` — shadcn Dialog full-window + Input/Button/Select/Slider/Switch/Tabs; SettingRow layout; delete old ui imports
- `frontend/src/components/editor/ExplorerPanel.tsx` — shadcn Button/Input, DropdownMenu options menu, ContextMenu on tree nodes, Dialog prompt for new file/folder/rename, AlertDialog delete confirm; replace `mervcode:reveal-in-explorer` window-event listener with `revealRequest` prop/effect (waits for `root`, ancestor expansion/ReadDir/openDirs/scroll, handled-nonce ref; cancelled async guard); preserve file ops/tree state
- `frontend/src/components/editor/SearchPanel.tsx`, `SourceControlPanel.tsx`, `AndroidPanel.tsx`, `android/{AppsSection,BuildSection,DevicesSection,FilesSection,MirrorSection,ToolsSection,shared}.tsx`, `JvmPanel.tsx`, `GoPanel.tsx`, `RustPanel.tsx`, `CppPanel.tsx`, `ToolchainPrompt.tsx`, `LspInspector.tsx`, `PathValue.tsx`, `EmptyState.tsx`, `ErrorBoundary.tsx`, `PlaceHolderPanel.tsx` — migrate raw controls to shadcn Button/Input/Select/Dialog/AlertDialog; preserve logic/styles
- `frontend/src/pages/ImageViewer.tsx`, `SpreadSheetViewer.tsx` — shadcn Button/Input
- `frontend/src/hooks/useTabManager.ts` — add `reorderTabs` + shared `reorderTabsByPath`; remove `contextMenu`/`setContextMenu`/`handleContextMenu` after ContextMenu migration; replace `confirmDiscard`/`window.confirm` with deferred `pendingDiscard` + `confirmPendingDiscard`/`cancelPendingDiscard` and shared `performClose*` logic preserving active-tab fallback/editorRefs cleanup (§8.11); take `onRevealInExplorer` callback and remove synchronous `mervcode:reveal-in-explorer` dispatch (§8.5)
- Docs: `README.md` (React 19, shell/UI stack, attribution `vscode-workbench` MIT + shadcn/ui + Radix? mention), `docs/Tooling.md`, `docs/ProjectOverview.md`, `docs/FRONTEND/APP_SHELL.md` (shell diagram/components; note terminal header/dropdowns; Header removed), `docs/ARCHITECTURE.md` if present, `docs/SettingsAndTerminal.md` (terminal header, sash persists terminalHeight, hide keeps PTYs, maximize hides editor), `docs/ROADMAP/README.md` mentions Header only as historical roadmap? grep and update only current-state docs, skip historical audit/changelog snapshots. Add third-party attribution for vscode-workbench (MIT), shadcn/ui (MIT), Radix UI (MIT) as appropriate.

### Deleted files (only after `rg` confirms zero importers)
- `frontend/src/components/editor/Header.tsx`
- `frontend/src/components/editor/TopMenu.tsx`
- `frontend/src/components/editor/LeftBar.tsx`
- `frontend/src/components/editor/TabBar.tsx`
- `frontend/src/components/editor/TabContextMenu.tsx`
- `frontend/src/components/ui/Select.tsx`, `Slider.tsx`, `Toggle.tsx` (replace with shadcn lowercase files; done before shadcn add)
- Leave `Workspace.tsx` / `Footer.tsx` untouched (unused legacy; not in scope; verify not imported).

### Do NOT touch
- Go files, `wails.json` (user's `--host` edit), `frontend/wailsjs/` bindings, `main.go` `Frameless: false`.
- `frontend/src/components/editor/TerminalPanel.tsx` PTY/xterm logic (only UI markup/classes, theme palette/chrome redesign per §8.7, and new props; leave PTY/xterm event handling and settings behavior unchanged).
- Do not import `vscode-workbench` root preset, `useWorkbenchStore`, `elements/all`, `global.css`, or add `@vscode-elements/elements`/`@vscode/codicons` to root dependencies or import them in `frontend/src`. Do not edit `frontend/pnpm-workspace.yaml` to suppress the auto-installed peer (transitive lockfile/node_modules entries are acceptable; see §5.1).

---

## 11. Validation plan and manual verification

### Automated checks (from repo root; never `wails dev`)
1. Baseline already verified before design (React 18): `pnpm --dir frontend run typecheck` and `pnpm --dir frontend run build` passed.
2. After React 19 + types upgrade (before UI additions): `pnpm --dir frontend run typecheck` passes; fix type-only issues; `pnpm --dir frontend run build` passes.
3. After full implementation:
   - `go test ./...` (backend untouched; must pass).
   - `pnpm --dir frontend run typecheck` — zero errors.
   - `pnpm --dir frontend run build` — must pass; verify `frontend/dist/index.html` references generated assets and build has no unresolved `@/` alias or missing imports.
   - `pnpm --dir frontend run lint` — Biome may report broad pre-existing issues (AGENTS.md warns). Capture output; separately run `pnpm --dir frontend exec biome check <touched/new files>` and report whether touched files are clean. Do not mass-format unrelated files.
   - Guard check: `rg -n "from ['\"]vscode-workbench['\"]|useWorkbenchStore|VSCodeWorkbench|elements/all|global\\.css|vscode-workbench/styles/(menu-bar|icon-button|activity-bar|tab-strip|panel|status-bar|context-menu|sidebar)" frontend/src` must return zero; only imports of `vscode-workbench/react` (WorkbenchShell/TitleBar/ResizablePane only) and the four allowed CSS paths in main.tsx.
   - Guard check: `rg -n "vscode-workbench/react" -A2 frontend/src` confirms only `WorkbenchShell`, `TitleBar`, `ResizablePane` imported.
   - Guard: no `absolute bottom-0` terminal profile menu remains; no `Select.tsx`/`Slider.tsx`/`Toggle.tsx` uppercase files; `rg -n "<button|<input|<select" frontend/src/components/editor frontend/src/pages` should show only intentional exceptions (none expected besides maybe hidden/native primitives inside shadcn or third-party; report any remaining).
   - Guard: no native browser dialogs remain in app code: `rg -n "\\b(window\\.)?(confirm|prompt|alert)\\(" frontend/src --glob '*.ts*'` should return zero (beforeunload is not a `confirm()` call); report any hit.
   - Guard: no legacy reveal event remains: `rg -n "reveal-in-explorer" frontend/src` should return zero; verify `useTabManager` takes/calls `onRevealInExplorer`, `Home` holds `revealRequest`, and `Sidebar`/`ExplorerPanel` consume the `revealRequest` prop.
   - Guard: `rg -n "avoidCollisions" frontend/src` shows the terminal profile menu uses `avoidCollisions={false}` with downward `side="bottom"` and trigger-measured max-height (manual UI check below confirms actual rendering below trigger).
   - Guard: `frontend/package.json` does not list `@vscode-elements/elements`/`@vscode/codicons`; `rg -n "@vscode-elements|@vscode/codicons" frontend/src` returns zero; `pnpm --dir frontend why @vscode-elements/elements` shows only transitive peer resolution via `vscode-workbench` (acceptable per §5.1); check production build output under `frontend/dist` for `vscode-elements`/`codicons`/`lit-html` and report absence (no bundle of unused elements).
   - No frontend test runner exists; don't add one.

### Manual verification (for user in Wails desktop app; builder must not claim runtime verification not performed)
1. **Startup/layout**: workbench renders with native frame; title bar: Menubar (File/View/Navigate/Developer), centered command button, right icon buttons (lucide icons visible, no blank glyphs), activity bar (48px) left, sidebar, editor column, bottom terminal, status bar. No console errors (especially Radix Dialog missing DialogTitle warnings or custom element errors).
2. **shadcn controls everywhere**: click title bar menus, Explorer "More Actions", terminal profiles, all side-panel selects/buttons/inputs, Settings selects/sliders/switches, dialogs/modals. All open/close via click/Escape/outside click; focus outlines single and visible; Dropdown/Select/ContextMenu/Menubar portals are not clipped by panel `overflow:hidden`.
3. **Terminal (primary fix, full panel redesign)**:
   - Header looks compact/clean: session tabs, new terminal +, profile dropdown chevron, maximize/restore, close panel. No double header or ugly default buttons.
   - Click profile dropdown: **opens downward below the chevron** (top edge below trigger bottom edge), floats over terminal/status area, not clipped, scrolls internally if needed; repeat with the terminal panel dragged to minimum height and with a small window — it still never flips above the trigger; shows Local shells/Device shells groups and Refresh devices; selecting profile starts session; pressing Escape/outside closes; refresh updates devices.
   - Full panel look: xterm viewport has clean padding and thin themed scrollbar; dark and light palettes follow the theme toggle live (cursor/selection/ANSI colors readable, background matches canvas); closing all sessions shows the styled empty state with New Terminal button; all terminal settings (font/cursor/line height/spacing/scrollback/etc.) still visibly apply.
   - Hide panel via `Ctrl+\`` / title bar button / View menu / close X: terminal disappears without PTY restart; reopen shows same session/prompt/scrollback intact.
   - Drag bottom sash: height changes live, xterm fits (`stty size` reflects new rows/cols); release persists `settings.terminalHeight` visible in Settings; double-click sash resets to 260px.
   - Maximize button: terminal fills center; Monaco tabs remain open; restore returns editors with undo/cursor intact.
   - Add/close terminal sessions, ADB reconnect, Android panel "open shell" (`mervcode:terminal:open`) all still work.
4. **Activity bar & sidebar**: all 8 items open their real panels; clicking active collapses sidebar; clicking again reopens; clicking other switches; `Ctrl+B` and title bar sidebar button toggle; left sash hover accent/drag/keyboard/double-click reset. Reveal in Explorer works when sidebar is collapsed, when another sidebar tab is active, when Explorer is cold-mounting (root loads asynchronously), and when revealing the same file twice in a row; target file expanded/visible and sidebar opens on Explorer.
5. **Editor tabs & context menu**: open files shows icons (respect `showTabIcons`), dirty dot, close X; `Ctrl+S` from editor and sidebar input saves + format-on-save clears dot; dirty close via close button, middle-click, `Ctrl+W`, context-menu close actions, and Close All shows the shadcn `AlertDialog` ("Keep editing" keeps tabs; "Discard changes" closes with proper active-tab fallback); closing clean tabs is immediate; drag reorder works; `Ctrl+Tab` cycles; right-click tab shows shadcn ContextMenu with Close/Close Others/Close to Right/Close All/Reveal/Copy Path all functional; Close All button works; `window.confirm`/`window.prompt` never appears anywhere in the app (except browser-native beforeunload warning).
6. **Monaco/LSP**: open Go/TS/Rust/Java files: highlighting, completion, hover, definition, diagnostics; multiple tabs across languages don't spawn duplicate LSP servers; ToolchainPrompt appears for missing tools as Dialog with working install/dismiss; ToolBar shows when enabled.
7. **Menus/palette/status**: Menubar items execute real actions (dynamic labels update; Quit dispatches `mervcode:quit`); no placeholder toasts; Command Palette opens via command button/Ctrl+Shift+P, `>` prefix filtering works, arrow/Enter runs+closes, Escape closes, Go to File entries present; status bar shows branch (click opens Source Control), language, unsaved count, Ln/Col updates, UTF-8; hides when `settings.showStatusBar` off.
8. **Settings/LSP Inspector/Dialogs**: `Ctrl+,` toggles Settings full-window Dialog, Escape/Back close, workspace shortcuts blocked behind it, state preserved after close; Settings search/categories/group tabs/reset confirm/controls all work with shadcn Select/Slider/Switch; `Ctrl+Shift+L`/bug button opens LSP Inspector Dialog with sections/poll/kill/refresh; PathValue dialog copy works; Explorer new file/folder/rename Dialog and Delete AlertDialog work; ToolchainPrompt Dialog works; dirty-tab DiscardChangesDialog: Escape/overlay = Keep editing, focus lands safely (Cancel default), destructive button styled correctly.
9. **Themes**: toggle dark/light from title bar, ActivityBar bottom, View menu, palette; pure black vs white/`#fafafa` palette; portaled menus/dropdowns/dialogs/selects follow theme; blue accent on active tabs/sash hover/focus; theme persists reload; Monaco theme matches.
10. **Persistence/shutdown**: folder/tabs/active path/expanded dirs restore after reload; Quit/window close leaves no orphan LSP processes.

---

## 12. Explicitly left to the builder
- Exact component file split under `frontend/src/components/workbench/` vs `Home.tsx` (keep Home readable; no `any`).
- Whether to use a small `SelectField` wrapper for sentinel mapping or inline sentinel mapping at the ~5 empty-value select sites.
- Exact lucide icon choices for activity bar/shell actions (suggestion above; any lucide equivalent is fine).
- Window resize state implementation (`useWindowDimensions` hook or inline effect) with no conditional hooks.
- Memoization details (`commands`, actions, title bar props) to keep MenuBar/Dialog renders stable.
- Minor visual density tuning of restyled shadcn components (heights, radii, active tab pill style, header button sizes) within MervCode token palette.
- Whether to also replace bootstrap-icons in migrated panels or keep them inside shadcn controls (default keep).
- Whether to add shadcn `Tooltip` around shell icon buttons or rely on `title` attributes (Tooltip component is in the add list; optional).
- Exact internal implementation of trigger-rect measurement for the terminal profile menu max-height (ref/state or layout effect) and the terminal padding wrapper approach that keeps FitAddon row/col math correct.
- Exact ANSI 16-color hex values for the redesigned xterm dark/light palette within the described MervCode token family/contrast constraints (backgrounds, foreground, cursor, selection are specified).
- Whether `DiscardChangesDialog` is its own component file or rendered inline in `Home` (behavior contract in §8.11 is fixed).
- Exact truncation of long dirty-file name lists in the discard dialog description (preserve existing single/multi wording semantics).
- Whether `revealRequest` state/dispatch lives in a tiny hook or inline `Home`; the prop contract through `Sidebar` to `ExplorerPanel` is fixed.
- Cleanup of now-unused drag/context state surface in `useTabManager` (verify no unused imports/lint on touched files).
- Settings full-window Dialog close button implementation (single Back control; avoid duplicate built-in X).
- Exact wording of docs updates (keep current-state docs accurate, skip historical snapshots).

---

## 13. Calls I made (proposals, not user-mandated beyond scope)
1. Hybrid scope per user selection: `vscode-workbench` only for `WorkbenchShell`, `TitleBar`, `ResizablePane`, tokens/shell/title-bar/resizable CSS; shadcn/ui for all controls; no upstream interactive primitives, no custom elements/codicons.
2. React 19 + `vscode-workbench@0.1.3` exact pin; shadcn deps + `@types/node`; `components.json` bootstrap + path alias; delete uppercase old ui components before shadcn add to avoid Windows filename collisions.
3. Restyle generated shadcn components to MervCode tokens rather than importing shadcn's palette, resolving collisions with MervCode `--color-accent`/`--color-primary`/`--color-secondary` and preserving existing utility classes.
4. Terminal profile dropdown uses portal-based shadcn `DropdownMenu` pinned downward (`side="bottom"`, `align="end"`, `avoidCollisions={false}`, trigger-measured max-height + internal scroll) so it always opens below the trigger and never clips/flips upward, replacing the hand-rolled `absolute bottom-0` menu (and superseding the user's uncommitted `bottom-0` edit); terminal header is single-row with session tabs + actions including maximize/close; maximize/close integrate via props while preserving PTY/Monaco state. Terminal redesign is full-panel scope (user-selected): header/tabs/dropdown + xterm viewport padding/scrollbar + MervCode-tuned dark/light xterm palette + styled empty state, with all existing terminal settings/PTY behavior unchanged.
5. Bottom panel hide + maximize via CSS + `ResizablePane maximized` (never `WorkbenchShell panelMaximized` or omitted panel) to keep PTYs and Monaco alive.
6. Bottom sash resize persists `settings.terminalHeight`; double-click resets to default 260.
7. Branch display moves from title bar to status bar (clickable to Source Control); title bar right side holds shell icon buttons; no fake window controls (native frame).
8. Activity bar uses lucide icons mapped to sidebar ids; labels remain from `sideBarTabs`; settings/theme at bottom.
9. Explorer prompts/delete confirm migrated to shadcn Dialog/AlertDialog. Per user selection, `useTabManager` dirty-tab discard is also migrated to shadcn AlertDialog via a deferred `pendingDiscard` state and `confirmPendingDiscard`/`cancelPendingDiscard` (methods keep synchronous signatures; every close path routes through it; active-tab fallback/editorRefs cleanup preserved). Only browser-native `beforeunload` warning remains native.
10. Double-header avoided by putting panel chrome (maximize/close) inside TerminalPanel's redesigned header instead of upstream `Panel`.
11. Leave design doc/implementation uncommitted per AGENTS.md.
12. Reveal in Explorer uses a state-driven `{ path, nonce }` request passed from `Home` through `Sidebar` to `ExplorerPanel` (waits for async root load, handled-nonce dedupe, repeated reveal works) instead of the lost synchronous `mervcode:reveal-in-explorer` event/wrapped setter.
13. Accept pnpm auto-installing `vscode-workbench`'s non-optional `@vscode-elements/elements` peer (and transitive lit/codicons) in `node_modules`/`pnpm-lock.yaml`; only forbid it in root `frontend/package.json` deps, `frontend/src` imports, and bundled output. Do not edit `frontend/pnpm-workspace.yaml` to block it.
14. Version the terminal panel visual redesign as a full redesign (header, empty state, viewport chrome, xterm palette) while deliberately not changing terminal option/PTY behavior or adding new settings.
15. Keep `beforeunload` dirty warning browser-native (browsers disallow custom UI during unload); all other confirm/prompt dialogs become shadcn Dialog/AlertDialog.
