# Settings and Terminal

This document covers editor/terminal settings, the full-window Settings page, and integrated terminal behavior.

## Settings architecture

Settings are represented by the `EditorSettings` interface in `frontend/src/types.ts`. Despite the name, it currently includes both editor settings and terminal settings. Terminal settings are kept in separate fields and consumed only by `TerminalPanel`.

Settings flow:

```mermaid
flowchart TD
    Types[types.ts EditorSettings] --> Defaults[useEditorSettings defaults]
    Defaults --> Storage[localStorage mervcode:editorSettings]
    Defaults --> Schema[settingsSchema.ts]
    Schema --> Panel[SettingsPanel]
    Panel --> Hook[updateSettings/resetSettings]
    Hook --> Consumers[Editor/EditorArea/TerminalPanel]
    Consumers --> Monaco[toMonacoOptions/toModelOptions]
```

## Storage

Settings are stored in:

```text
localStorage["mervcode:editorSettings"]
```

`useEditorSettings.ts` deep-merges saved values with defaults. This is important because nested settings such as `minimap`, `scrollbar`, `hover`, `inlayHints`, and terminal settings can gain new fields over time without breaking existing users.

## Reset defaults

The full-window Settings page (opened from the activity bar, app menu, command palette, or `Ctrl/Cmd+,`) exposes a **Reset Defaults** button with confirmation. It resets editor and terminal settings to `defaultEditorSettings` and restores the dark theme. Press `Esc` or **Back** to return to the workspace without losing open tabs.

The Settings page uses shadcn/ui controls (Radix `Select`/`Slider`/`Switch`, native-style `Input`, `Button`, `AlertDialog`) restyled to MervCode tokens in flat, compact rows with 3–4px radii and no card-heavy chrome. The dark theme is pure black (`#000000`) with blue accents (`#3b82f6`); the light theme uses a white canvas and ghost-white (`#fafafa`) chrome with blue accents (`#0078d4`). No gradients or glow effects are used; shadcn's default palette variables are not imported.

Settings load through `useEditorSettings.ts`, which deep-merges saved values with defaults and migrates saved legacy terminal fonts (including `ui-monospace`, which renders proportionally under Linux WebKitGTK) to the System Default monospace stack, and migrates the old `terminalLetterSpacing: 4` default to `0`.

## Adding a setting

1. Add the field to `EditorSettings` in `frontend/src/types.ts`.
2. Add a default to `defaultEditorSettings` in `frontend/src/hooks/useEditorSettings.ts`.
3. Add a UI field in `frontend/src/editor/settingsSchema.ts`.
4. Consume the setting in one of:
   - `frontend/src/editor/monaco/toMonacoOptions.ts`
   - `frontend/src/editor/monaco/toMonacoOptions.ts` `toModelOptions`
   - `frontend/src/pages/Editor.tsx`
   - `frontend/src/components/editor/EditorArea.tsx`
   - `frontend/src/components/editor/TerminalPanel.tsx`
5. Validate that changing the setting has an effect and does not affect unrelated UI.

## Editor settings

Major setting groups:

- Workbench (theme, status bar, editor toolbar, tab icons)
- Font and ligatures
- Indentation
- Wrapping
- Line numbers/highlight
- Minimap
- Scrollbar and overview ruler
- Folding/glyph margin
- Whitespace/rendering guides
- Bracket pair colorization
- Sticky scroll
- Cursor and selection
- Multi-cursor
- Suggestions/snippets/hover/parameter hints
- Saving and formatting
- Auto-closing/indent
- Scrolling/padding
- Unicode/highlighting/inlay hints
- Performance/large file behavior
- Terminal (shell, typography, cursor, scrolling, scrollback, panel height)

`toMonacoOptions.ts` maps editor settings to Monaco `IEditorOptions` / `IGlobalEditorOptions`. `toModelOptions` maps model-level settings such as tab size and insert spaces.

## Auto-save behavior

Supported values:

- `off`
- `afterDelay`
- `onFocusChange`
- `onWindowChange`

`afterDelay` uses `autoSaveDelay`. `formatOnSave` is applied before save when enabled. Auto-save modes are implemented in `Editor.tsx` and should not affect terminal or app-global UI.

## Terminal settings

Terminal settings are separate from Monaco editor settings:

- `defaultShell`
- `terminalFontFamily`
- `terminalFontSize`
- `terminalLineHeight`
- `terminalLetterSpacing`
- `terminalMinimumContrast`
- `terminalCursorStyle`
- `terminalCursorWidth`
- `terminalCursorBlink`
- `terminalSmoothScroll`
- `terminalScrollback`
- `terminalHeight`

They are passed from `EditorArea.tsx` into `TerminalPanel.tsx` and used by xterm. Existing terminal tabs update font/cursor/scrollback/theme options where xterm supports it. New tabs use the current `defaultShell` and active theme.

The System Default terminal font stack starts with real monospace families (`"DejaVu Sans Mono", "Liberation Mono", "Noto Sans Mono", Menlo, Consolas`) followed by Nerd Font fallbacks (`JetBrainsMono Nerd Font Mono`, `FantasqueSansM Nerd Font Mono`, `Symbols Nerd Font Mono`, etc.) so glyphs such as the Linux Tux icon render without breaking xterm cell measurement. The stack still ends in generic `monospace`.

## Terminal panel UI

`TerminalPanel.tsx` has a single compact shadcn header containing session tabs,
new-terminal, profile picker, clear, maximize/restore, and close controls, plus an
empty state when no session exists. The xterm viewport has padding and MervCode-styled
scrollbar chrome, with dedicated dark (`#000000`) and light (`#ffffff`) xterm palettes.

- The profile picker is a portaled Radix `DropdownMenu` that always opens downward
  (`side="bottom"`, `align="end"`, `avoidCollisions={false}`), measures the trigger rect
  for an internal scrolling `maxHeight`, and never uses `absolute bottom-0`.
- The bottom panel is a `vscode-workbench` `ResizablePane`: dragging persists
  `terminalHeight` and double-clicking the sash resets it to the 260px default.
- Hiding the panel toggles `.merv-panel-hidden` on the mounted pane instead of
  unmounting `TerminalPanel`, so live PTY sessions and scrollback survive.
- Maximizing hides the editor column via CSS while keeping Monaco tabs mounted; the
  shell is never passed `panelMaximized={true}`.
- `mervcode:terminal:open` (and the title-bar/status/shortcut toggles) continue to open
  and focus the panel without restarting sessions.

## Integrated terminal architecture

```mermaid
flowchart TD
    TerminalPanel[TerminalPanel.tsx xterm] -->|StartTerminal / StartTerminalProfile| Backend[terminal.go]
    TerminalPanel -->|TerminalInput| Backend
    TerminalPanel -->|ResizeTerminal| Backend
    TerminalPanel -->|StopTerminal| Backend
    Backend -->|terminal:output:id| TerminalPanel
    Backend -->|terminal:exit:id| TerminalPanel
    Backend --> PTY[go-pty (cross-platform)]
    PTY --> Shell[bash/zsh/fish/sh/pwsh/powershell/cmd]
```

Terminal tabs can be started as the default/system shell or via profiles
(`StartTerminalProfile`): local shells, ADB device shells, C/C++ toolchain
environment profiles, and `rust:selected` (normal host shell with the selected
Rust/Cargo environment injected). Environment profiles use `mergeEnv` and do not
create a custom shell.

## Terminal lifecycle

- `StartTerminal(id, shell)` starts a PTY session via `github.com/aymanbagabas/go-pty`.
- Output is streamed through `terminal:output:<id>` events.
- Backend waits for process exit and emits `terminal:exit:<id>` with:

```ts
{
  exitCode: number;
  ok: boolean;
  error?: string;
}
```

- Frontend marks the tab as exited and stops sending input to that session.
- Post-exit input is a no-op in the backend to avoid noisy races.
- Closing a terminal tab calls `StopTerminal(id)` and disposes xterm resources.

## Ctrl+C behavior

Ctrl+C is sent as normal terminal input through xterm to the PTY. If the foreground command exits with a non-zero code after interruption, the terminal displays that exit code. The important behavior is that the tab no longer hangs: backend `Wait` emits the exit event and closes PTY handles so output reads unblock.

## Do not mix editor and terminal settings

Editor font settings should not automatically change terminal font settings. Terminal settings should not change Monaco options. Keep this separation when adding new settings.
