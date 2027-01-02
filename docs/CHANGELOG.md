# Changelog

This is the documentation-audit changelog for the source tree as it exists today. It
records what the audit established and what was added to `docs/`. It is **not** a
product release history — the application has no embedded versioning, and no
git tags were used to produce this document.

## Update: 2026-12-30 the Java language server: launched the way the official script launches it

*"fix the java lsp it just showing yellow lines... web search how to use the
jdtsl or whate ever it called and integrate it well and fix all possible bugs"*.

Three separate defects were making Java unreliable, all fixed against how the
official `jdtls` launcher (`eclipse.jdt.ls/org.eclipse.jdt.ls.product/scripts/jdtls.py`)
actually starts the server:

1. **The server wrote into the application bundle.** `ResolveJDTLS` passed the
   bundled `config_<platform>` as `-configuration`, which makes JDTLS write its
   own state there - it fails on a read-only install and can leave a half-written
   `config.ini` behind. The bundled config is now a *read-only shared
   configuration area* (`-Dosgi.sharedConfiguration.area`,
   `-Dosgi.sharedConfiguration.area.readOnly=true`,
   `-Dosgi.configuration.cascaded=true`, `-Dosgi.checkConfiguration=true`), with
   each project keeping its own configuration under its `-data` directory. The
   JDK 24+ XML entity limits and `-Xms1G` are added too.
2. **The server ran on the project's JDK.** JDTLS needs 21+ (25 for the newest
   bundles); launching it on 17 dies during OSGi resolution with
   "Application org.eclipse.jdt.ls.core.id1 could not be found in the registry"
   (exit 13). `jdtlsMinJava` now reads the real requirement out of the bundled
   manifests (`Bundle-RequiredExecutionEnvironment` / `osgi.ee`), cached per
   runtime dir, and `resolveJDTLSRunJDK` picks the first installed JDK that
   satisfies it (configured → JAVA_HOME → PATH → discovered). The project JDK is
   unchanged and may still be 17.
3. **A plain Java project had no project model.** No `pom.xml`/`build.gradle`
   means an *invisible project*: no source folders, no output folder, no classpath
   beyond the default project. `ensureJVMEclipseProjectModel` (`jvm_project_model.go`)
   writes `.project`/`.classpath` for MervCode-registered Java/Kotlin projects that
   have no build file and no `.project`, using `src/main/java`-style folders when
   present and `.` for the default-package demos. Generated files are marked,
   never rewritten when unchanged, and never touch a hand-written `.project` or a
   Maven/Gradle project.

**And the status reporting stopped lying.** "java" in the missing-tools list read
as "Java is not installed" when a JDK was present but too old for the server.
`CheckLanguageTools("java")` now names `JDTLS (needs JDK 21+)` and carries the
reason; `JavaEnv` reports `jdtlsRunJdk` and `jdtlsRequiredJava`, and the Java &
Kotlin panel shows which JDK runs the server, the requirement, and the real
error.

**Tests.** `jdtls_test.go`: manifest scan (execution environment, wrapped
attribute, `osgi.ee` filter, manifest-less jar), `pickJDTLSRunJDK` (first
candidate that satisfies the requirement; error names what was found), launch
args (read-only shared config, no `-configuration`, JVM options before `-jar`,
JDK 24 limits first and only on 24+). `jvm_project_model_test.go`: metadata
written for a plain project, conventional source folders, well-formed XML,
idempotent, skipped for Maven/Gradle/hand-written/foreign folders.
`go vet` clean, all Go tests pass; frontend typecheck, 116 tests and build green.
## Update: 2026-12-30 demo projects, and Java stops crying wolf

*"lets make the create new add demo projects leik hello world type shia nd umm
bro fix the java lsp it just showing yellow lines on things that doesnt haev
meaning"*.

**New projects are demos now.** `projectTemplate` in `project_types.go` ships a
small program you can actually run instead of a stub, plus a `README.md` that
says how to run it:

| Type | Files |
| --- | --- |
| Go | `go.mod`, `main.go` (greeting + `greetings`), `main_test.go`, `README.md` |
| Java | `Main.java`, `Greeting.java` (Google style, Javadoc), `README.md` |
| Kotlin | `Main.kt`, `Greeting.kt`, `README.md` |
| Android | Gradle app + `MainActivity.kt` that counts taps, `gradle.properties`, `README.md` |

`PROJECT_TYPES` in `frontend/src/lib/projects.ts` mirrors the file lists (the
picker's "Creates ..." line).

**Java LSP noise.** Two sources of yellow that meant nothing:

1. *JDTLS*: a folder with no build file has no classpath, so JDTLS published
   "Classpath is incomplete. Only syntax errors will be reported" as a warning
   on every open - a statement about the project model, not the code.
   `jdtlsJavaSettings` now sends `java.errors.incompleteClasspath.severity =
   "ignore"` (JDTLS' default is `warning`).
2. *Checkstyle*: it ran Google's `google_checks.xml`, a **style** guide, as a
   live linter, so a brand new `Main.java` lit up for missing Javadoc and
   indentation. `checkstyle.go` now writes and passes its own rule set
   (`mervcodeCheckstyleConfig` -> `<user cache>/MervCode/checkstyle/mervcode_checks.xml`)
   that keeps only checks that find something actually wrong - unused imports,
   empty statements, `==` on strings, missing `break`/`default`, `equals`
   without `hashCode`, covariant `equals`, empty catch blocks. Style is
   `google-java-format`'s job. The Java demo is generated in Google style
   (two-space indent, Javadoc) so it stays quiet either way.

**Tests.** Go: `project_types_test.go` (demo files and READMEs per type, Java
demo already formatted, checkstyle config keeps correctness checks and drops
style ones, `checkstyleArgs` uses the MervCode config, the config file is
written and rewritten when stale), `jdtls_test.go` (incomplete-classpath
warning muted). `go vet` clean, all Go tests pass; frontend typecheck, 116
tests and build green.

## Update: 2026-12-30 the project window blurs the background and sits in the middle

*"blur the bacground and center the modal"*.

The backdrop had no scrim at all: it used `bg-app`, which is not a theme colour
(`--color-app` does not exist - the app surface is `--color-app-surface`), so the
class generated no CSS and the workbench showed through the panel unblurred, with
the panel pinned to the top (`items-start`, `py-10`).

- The scrim is now `bg-app-surface/80` (translucent app surface, so the workbench
  is dimmed and still readable as a background) plus `backdrop-blur-sm`.
  Tailwind emits `-webkit-backdrop-filter` as well, so the Wails webview on
  Linux (WebKitGTK 2.41) blurs too.
- The panel is centred with `m-auto` instead of `items-center`: `m-auto` centres
  a short panel and, when the panel is taller than the window, lets the scrim
  scroll instead of clipping its top edge.

**Tests.** `src/test/project-picker.test.tsx` gained one case (12 total) pinning
the scrim (`bg-app-surface/80`, `backdrop-blur-sm`) and the centred panel
(`m-auto`). 17 files / 116 frontend tests, typecheck and build green.

## Update: 2026-12-30 recent projects open from the window, and Exit project shows it at once

*"recemnt isnt working in the modal and the exit project shpould show the project
modal as soon as it is clicked so that you can enter recent or create a new one"*.

`Home` used to return `<ProjectPicker />` *instead of* the workbench whenever the
window was up. That unmounted `ExplorerPanel`, and the explorer is what consumes
the window's requests: `openRootRequest` (recent list, *New project*, *Open
folder*) and `closeProjectRequest` (*Exit project*). So a recent did nothing and
*Exit project* only raised the window after the folder had closed.

- The window is now an overlay (`fixed inset-0 z-[60]`) drawn over the workbench,
  which stays mounted underneath.
- `shouldShowPicker({ pickerOpen, hasWorkspace, rootLoading })` in
  `lib/projects.ts` owns the visibility rule: raised explicitly, or no project
  and nothing being restored.
- `openProject` sets `rootLoading` (no flash between the click and the workspace
  appearing), switches to the Explorer tab - the explorer is the component that
  reads the folder, and it only exists on that tab - and un-collapses the
  sidebar.
- `exitProject` raises the window immediately and tears the project down from
  `Home` itself: clear the stored last root, `StopWatcher()`, drop the
  workspace root. It no longer depends on a mounted explorer.
- The title bar keeps its polished pill and carries the one branding mark that
  uses Ice Blue: a small dot between the file name and the workspace name.
  (`main` had dropped it in "Polish title bar search pill" while
  `tokens.test.ts` still pinned it, so the palette test was red; the mark is
  back, the pinned budget is unchanged.)

**Tests.** New `src/test/home-projects.test.tsx` (3 tests): a recent opens from
the window over a live workbench; a recent opens even when the explorer tab is
not showing; *Exit project* shows the window at once and stops the watcher.
`projects.test.ts` gained 3 `shouldShowPicker` cases (11 total).
17 files / 115 frontend tests, typecheck and build green.

## Update: 2026-12-30 the project window closes on Escape and on an outside click

*"let excape or clicking outside the box close the modal"*.

`ProjectPicker` takes an optional `onDismiss`. When it is provided:

- `Escape` closes the window (a `keydown` listener on `document`, removed on unmount);
- a click on the backdrop closes it - `onMouseDown` with a `target === currentTarget`
  check, so a drag that starts inside the panel and ends outside does not;
- a small `×` in the header does the same, with `title="Close (Esc)"`.

The panel is now a real dialog (`role="dialog"`, `aria-modal`, `aria-label`).

`Home` only passes `onDismiss` when a project is open behind the window (it was
raised from the sidebar's *New project…* / *Switch project…*). With no project -
first launch, or after *Exit project* - the window **is** the app, so Escape and
outside clicks deliberately do nothing and no close button is shown.

**Tests.** `src/test/project-picker.test.tsx` (11 tests) gained two cases: Escape,
an outside click and the close button each dismiss, a click inside the panel does
not; and with no `onDismiss` the window stays open and has no close button.
109 frontend tests, typecheck and build green.

## Update: 2026-12-30 docs: brought current, de-duplicated, links fixed

A docs pass after the projects / palette / dialog rounds. What was stale, and what
changed:

**Living docs now describe the current tree.**
- `FRONTEND/APP_SHELL.md`: the project window (and why it waits for a loading
  workspace), project-type adoption/detection, "Exit project", plus new *Projects*
  and *Loading and view state* sections.
- `FRONTEND/ICON_SYSTEM.md`: the activity-bar table is the type-driven set
  (Projects, Go, Java & Kotlin, Android; `rust`/`cpp` artwork is not on the rail)
  and the open-view rule is Ice Blue, not "the existing blue accent bar".
- `FRONTEND/COMPONENTS.md`: `ProjectPicker`, `ProjectsPanel`, `EditorSkeleton`,
  `lib/tokens.ts`, `lib/projects.ts`; the primitives note names the `ice` and
  `accent-ink` families.
- `FRONTEND/EDITOR_AND_MONACO.md`, `TERMINAL_UI.md`, `SETTINGS_AND_STATE.md`:
  themes come from `lib/tokens.ts` (Midnight Chocolate / warm paper), not from
  per-file hexes; the old "pure black + `#3b82f6`" description is gone.
- `FRONTEND/README.md`, `PROJECT_OVERVIEW.md`: directory map and status rows
  (side panels, CI) updated.
- `FEATURES/README.md`: new rows for project types, the project window, the
  Projects tab, type-driven activity bar, placeholders and the colour system;
  CI and the test suite are no longer "ABSENT/BROKEN" / "no frontend tests";
  the broken-`kpm_lsp_test` failure is gone (the suite passes).
- `DEVELOPMENT/TESTING.md`: rewritten - per-file frontend inventory (16 files,
  107 tests), Go inventory, the five CI jobs, and what is still uncovered.
- `ROADMAP/README.md` P2.2 marked done for unit/component tests and CI.
- `guide.md`, `AGENTS.md`, `README.md`: the window-background note uses the
  current palette, the design-language rules state Midnight Chocolate + the
  Ice Blue rarity rule, and the doc pointers name the canonical set.

**De-duplicated.** `FeatureMatrix.md` was a second, drifting copy of
`FEATURES/README.md`; it is now a pointer, and `docs/README.md` lists it that
way. Two audit-era documents (`AUDIT_REPORT.md`, `IMPLEMENTATION_REPORT.md`) and
`AUDIT_SUGGESTIONS.md` carry a banner saying they are historical snapshots.

**Links.** Eight dead links to a `docs/KPM/` directory that does not exist were
fixed or removed (the KPM pages live in `PACKAGE_MANAGER/`; the storage and
test-results pages were never written and are now marked as such). A link check
over every Markdown file in the repo reports zero broken targets.

## Update: 2026-12-30 the new-project dialog stops overflowing on long paths

A screenshot of the New project dialog with Android selected showed the
"Creates ..." line running straight past the panel's right edge and over the
window: `settings.gradle.kts · build.gradle.kts · app/build.gradle.kts ·
app/src/main/AndroidManifest.xml · app/src/main/java/com/example/<name>/MainActivity.kt`
is one unbreakable mono string.

Cause: the form column is a grid item, and grid items default to
`min-width: auto`, so the line's min-content width widened the whole `1fr`
track - and with it the panel - past the window. `truncate` on the line could
not help, because the box it was supposed to clip had already grown.

Fix: the column is `min-w-0` (it may shrink below its content), and the
scaffold list wraps (`break-words`, relaxed leading) instead of being clipped,
so a long package path breaks across lines inside the panel. Pinned by a case
in `src/test/project-picker.test.tsx` that asserts the line wraps and its
column can shrink. 107 frontend tests, typecheck and build green.

## Update: 2026-12-30 Android gets the JVM panel; the project dialog loses its logo

Two pieces of feedback: *"i think android should also have the java and kotlin
tab"* and *"it looks shit i mean the project modal the new project modal remove
that stupid logo man and web search for modal ui kits that look good and less
ai"*.

**Android is a JVM project, so it gets both panels.** `ProjectTypeMeta.panel`
became `panels: string[]` and `panelsForProjectType()` replaces the
single-panel lookup: Go -> `["go"]`, Java and Kotlin -> `["jvm"]`, Android ->
`["jvm", "android"]`, a folder -> `[]`. `sideBarTabsFor()` appends every panel
the type lists, in rail order, so an Android project shows *Java & Kotlin* and
*Android* and nothing else; a Go project shows neither JVM icon.

**The project dialog is now one flat, IDE-shaped window.** What the research
said, and what changed:

- *AI tells* (livery.site, tasteprofile, designwithneha): identical rounded
  cards for every option, one radius on everything, a soft shadow under every
  card, a sentence under each label repeating it, chatty headlines, a logo
  dropped in to look branded. The dialog had all of them.
- *Modal kits* (CoreUI's 2026 comparison, Park UI, Aceternity): the app already
  sits on the shadcn/ui primitives layer, so the fix is composition, not a new
  dependency - one dialog, one primary action, hairline separation, radii by
  role.

So: the `M.` wordmark is gone, the two subtitle sentences are gone, the 2x2
grid of type cards became a generator list down the left (icon, name, one
line of what it makes, selected row marked by a left rule and a hover fill),
the form sits on the right with plain `Name` / `Location` labels, the only
helper text left is the folder name that will actually be created, the recent
list is hairline-divided rows instead of bordered cards, and the panel is the
only element with a shadow (`shadow-pop`, radius 10px; rows and inputs 6px,
chips 3px). `Recent` / `New project` is a plain underlined switch in the header.

**Tests.** `src/test/project-picker.test.tsx` gained a case pinning the removal
(no `M.`, no subtitle, a plain `Projects` heading and the two view buttons);
`projects.test.ts` and `activity-bar.test.tsx` now assert Android renders both
JVM panels and Go renders neither. 106 frontend tests, typecheck and build
green.

## Update: 2026-12-30 Midnight Chocolate: a new colour system, Ice Blue kept rare

A new palette, handed over as a token list: *"Locked. #C0D6DF — Ice Blue is the
new MervCode accent ... Hover, active and selection states remain grey. Keep Ice
Blue extremely rare. Unsaved indicators, occasional branding details and selected
special indicators."* The brief also pointed at Chakra UI's token/theme model and
Fluent UI's provider, and asked for it on the shadcn/ui shell the app already
uses - so the palette is now a token layer, not a pile of hexes.

**`src/lib/tokens.ts` is the palette.** Written the way Chakra writes a theme -
semantic tokens with a `value`, grouped by role, behind a `defineTokens` helper -
with `PALETTE.dark` ("Midnight Chocolate") and `PALETTE.light` (the same ladder on
warm paper, since the brief only specified the dark side):

| Role | Token | Dark |
| --- | --- | --- |
| Background | `bg.app` | `#0A0907` Deep Black (the native window) |
| Main background | `bg.canvas` | `#100E0C` |
| App surface | `bg.panel` | `#151310` |
| Panel | `bg.surface` | `#1B1915` |
| Elevated | `bg.raised` | `#24221D` |
| Hover / Pressed | `bg.hover` / `bg.pressed` | `#2E2C27` / `#38352F` |
| Border | `border.subtle` | `#34312B` |
| Text | `text.primary/secondary/muted/disabled` | `#E8E4DC` / `#A49F95` / `#716D65` / `#514E48` |
| Accent | `ice.base` | `#C0D6DF` Ice Blue |

**Two rules, enforced by tests.** Hover, active and selection stay grey: the old
`accent` family is now a *neutral* warm ladder (light in dark mode, dark in light
mode, with `accent.ink` as the readable text on top of it), so selected rows, hover
fills, sliders, switches, checkboxes and primary buttons are all grey without
touching a component. Ice Blue is the only chromatic token in the chrome besides
the status colours, and it is spent on exactly four things: the unsaved dot in a
tab, the activity bar's 2px open-view rule, the brand mark in the title bar, and
keyboard focus rings (inputs, selects, textareas, checkbox, slider, switch, plus
Monaco's find-match and peek-view border).

**Everything that paints a colour now reads the palette.** Monaco's two themes are
built by one `editorColors(palette)` function, the xterm themes by `xtermTheme(mode)`,
and the native window background follows `bg.app` (`palette.json` `#0a0907`,
`main.go` `NewRGB(10, 9, 7)`). `index.css` still carries the same values as custom
properties for the Tailwind bridge (`bg-*`, `text-*`, `border-*`, plus the new
`ice` and `accent-ink` families).

**Tests.** `src/lib/tokens.test.ts` (13 tests) parses `index.css` and fails if any
mirrored custom property drifts from the palette, asserts the state tokens never
lean blue, asserts Ice Blue is the only blue in the chrome, checks the focus ring
is Ice Blue and that ink on an accent fill clears 4.5:1, and walks `src/` to fail
if an `*-ice` class appears outside the nine files allowed to use it.
`theme.test.ts` pins the new window background, `activity-bar.test.tsx` and
`editor-save-stability.test.tsx` now look for `bg-ice` on the rule and the unsaved
dot. 105 frontend tests, `go vet` and `go test` green.

## Update: 2026-12-30 projects: types, a picker window, one panel per project

From a request to turn the app into an IDE with projects: *"if the app has no
project history or you close your current workspace it will show a window ...
where you can choose your project ... use predefined for now go java kotlin
android ... remove those side bar icons and only show the one dedicated to the
current project ... add a project tab in the sidebar to manage the current
project"*.

**A project is a folder with a type.** Four types are predefined - Go, Java,
Kotlin, Android - plus "folder" for anything else. The type lives on the
workspace entry (`projectType` in `.mervcode/workspaces.json`, Go
`ProjectWorkspaceState.ProjectType`, normalized to the known ids on both
sides) and decides two things: which files a new project is scaffolded with,
and which single toolchain panel the activity bar shows.

- `project_types.go`: `CreateProject(type, name, parentDir)` scaffolds a new
  folder (Go: `go.mod` + `main.go`; Java: `Main.java`; Kotlin: `Main.kt`;
  Android: a minimal Gradle app - settings/build scripts, manifest, one
  `MainActivity.kt`), registers it, and refuses to write over an existing
  folder. `DetectProjectType(root)` guesses a type from marker files
  (`go.mod`, Gradle + `AndroidManifest.xml`, `.kt`, `.java`/`pom.xml`);
  `SetProjectType` changes one without touching the rest of the saved state;
  `ListProjects` lists every project, newest first.
- **Picker window** (`ProjectPicker.tsx`): shown whenever no project is open -
  first launch, or after *Exit project* - and held back while a saved
  workspace is still being read so it never flashes over a restoring one. It
  follows the welcome screens it borrows from (Android Studio's Welcome,
  IntelliJ's welcome + New Project wizard): a recent list you click straight
  into, *New project...* (type cards -> name + location -> Create, with the
  folder name previewed as you type), and *Open folder...*, which detects the
  type. With a project open the same window can be raised from the sidebar.
- **Activity bar** (`vars/sideBarTabs.ts`, `ActivityBar.tsx`): Explorer,
  Search, Source Control, **Projects**, plus the one panel that belongs to the
  open project (Go / Java & Kotlin / Android). The Rust and C++ icons are gone
  from the rail and a folder project shows no toolchain icon at all. Switching
  to a project of another type falls the sidebar back to the explorer.
- **Projects tab** (`ProjectsPanel.tsx`): the current project card (name, type,
  path), *New project...*, *Open folder...*, *Switch project...*, *Exit
  project* (closes the folder exactly like Close Folder - watcher stopped,
  last-root cleared, so a restart lands on the picker), a row of type chips to
  change the project's type, and the recent list.

**Tests.** `src/lib/projects.test.ts` (8 tests) pins the type ids, the panel
mapping, the activity-bar composition per type, folder-name sanitising and the
relative timestamps; `src/test/project-picker.test.tsx` (6 tests) drives the
picker - recent list, create flow with the folder preview, an error that keeps
the form, open-folder detection. Go: `TestCreateProjectScaffoldsEachPredefinedType`,
`TestCreateProjectRejectsBadInput`, `TestDetectProjectTypeReadsMarkerFiles`,
`TestSetProjectTypeKeepsTheRestOfTheProjectState`,
`TestListProjectsIsNewestFirstWithTypes`. 87 frontend tests, `go vet` and
`go test` green.

## Update: 2026-12-30 editor view state and quiet placeholders

Two things from a bug report: *"save the editor stats to the workspace like
cursor position ... the app just restarts to line one on file open"*, and *"the
stuff takes time to load ... add a small loader, not a loader, just a small
blank or something, then after it loads let it show up"*.

**Cursor, selection and scroll now survive closing a tab and restarting the
app.** `editor/viewState.ts` captures the primary cursor, its selection and the
viewport offset off the live editor and puts them back. The state is stored per
absolute path in the workspace registry (`.mervcode/workspaces.json`,
`editorState`) next to the open tabs and expanded folders, with matching
`WorkspaceEditorState` / `WorkspaceSelection` types on the Go side and in the
generated bindings.

- `Editor` restores the cursor as soon as it mounts and the scroll offset on
  the first frame the tab is laid out (a hidden tab cannot scroll), reports
  moves debounced at 250ms, flushes once more when the tab closes, and
  re-applies the cursor after a reload from disk - `model.setValue` used to
  drop it back to line 1.
- `Home` keeps the map in a ref (it changes on every keystroke and must not
  re-render), adopts it on workspace restore, and writes it through a single
  `persistWorkspaceState()` helper shared by every save path (debounced, folder
  toggle, tab close, page hide, workspace switch), so a save triggered by one
  of them can no longer drop the others' fields.
- Both sides validate what comes back from disk: an entry without a usable
  cursor, a collapsed or out-of-range selection, a negative scroll offset or an
  empty path is dropped rather than trusted (`normalizeViewState(...)` on the
  frontend, `normalizeEditorState` in Go).

**Slow loads hold a quiet placeholder instead of an empty pane.** No spinner
and no text - a few faint line hints - then the content fades in over 140ms
(`.merv-fade-in`, disabled under `prefers-reduced-motion`).

- Opening a file puts the tab in the strip and selects it *before* the
  `InspectAndReadFile` round-trip. The tab carries `loading` and the editor
  column shows `EditorSkeleton` until the content lands; a failed read rolls the
  placeholder tab back out and restores the previously active file. Placeholder
  tabs are never persisted.
- Restoring a workspace shows the same placeholder instead of flashing the
  "no file open" empty state.
- A folder in the explorer expands the moment it is clicked - chevron turns,
  three faint rows with the indent guides - while `ReadDir` is in flight, and
  the whole explorer shows the same rows while the workspace root is read,
  replacing the old spinner.

**Tests.** `src/editor/viewState.test.ts` (11 tests) pins capture/apply/dedupe
and the JSON validation; `src/test/editor-view-state.test.tsx` (6 tests) drives
the real `Editor` with Monaco stubbed - restore on mount, viewport restored
only once laid out, one report per burst, flush on close, cursor kept across a
disk reload. Go: `TestProjectWorkspaceStateRoundTripsEditorState` and
`TestNormalizeProjectWorkspaceStateDropsUnusableEditorState`. 71 frontend tests,
`go vet` and `go test` all green.

## Update: 2026-12-30 activity bar: colour-only states

Follow-up to the sidebar pass, from a bug report about "that left bar where the
icons are" - its active and hover treatment read as rubbish. The rail drew a
rounded 40px tile behind every icon: a filled pill on hover, a brighter pill
plus a rounded accent nub on the open view. Next to the explorer that looked
like a column of buttons, and the nub floated 5px off the bar's left edge
because the tile was centred inside a 50px column.

`ActivityBar.tsx` now draws chrome instead of controls:

- items are full-width, 44px tall, square (`rounded-none`) and transparent.
  The ui `Button`'s `rounded`, `hover:bg-hover` and `focus-visible:bg-hover`
  are overridden, so nothing fills in on hover or focus;
- state is the icon colour: `text-tertiary` at rest, `text-primary` on hover,
  on keyboard focus and when that view is open;
- the open view gets a 2px `bg-accent` rule flush with the bar's left edge and
  the full item height (`inset-y-0 left-0 w-0.5`) - the VS Code activity-bar
  indicator, square rather than a rounded pill;
- icons are 20px (`size-5`). They were rendering at 14px: the ui Button's
  `[&_svg:not([class*='size-'])]:size-3.5` rule overrode the `size` attribute
  the icons passed in, and only a `size-*` class on the svg escapes it.

Pinned by `src/test/activity-bar.test.tsx` (4 tests): no radius and no fill on
any item, exactly one accent rule and it sits on the open view, 20px icons,
clicks still switch views. 54 tests, all green.

## Update: 2026-12-30 save flicker, outlines and sidebar polish

Follow-up to the UI pass, from a bug report ("the editor flickers on save",
"remove all those outlines", "the sidebar looks stupid"). Nothing here changes
behaviour a user has to learn; it removes visual noise.

**Why the editor flickered on save.** Three separate things moved on every
Ctrl+S, none of them the text itself (a jsdom probe of the real workbench
showed the editor DOM is byte-identical before and after a save - no remount,
no `model.setValue`, no `updateOptions`, no `layout`):

- the tab's unsaved dot was *unmounted* and the close button *mounted* in its
  place, so the tab strip inserted and removed a node on every save. Both now
  live in the same slot and cross-fade with opacity (`EditorTabs.tsx`).
- the status bar's "N unsaved" span sat in the right-hand group, so removing it
  shifted "Ln x, Col y" left by ~60px. The badge moved to the left group and
  the readout is `tabular-nums` (`StatusBar.tsx`).
- Monaco keys marker decorations by marker *identity*: re-publishing an
  identical diagnostic set still destroys and recreates every squiggle, minimap
  mark and overview-ruler lane. `editor/lint/runner.ts` and `editor/lsp/index.ts`
  now publish only when the set actually changed, so a save no longer blinks
  the decoration layer.

**Smoother while typing.** `Home.handleChange` published the whole live-buffer
map ten times a second; it now publishes only when the *set of dirty tabs*
changes, so the status bar, title bar and activity bar stop re-rendering on
every keystroke. `useFileOps.saveByPath` writes only the path that changed
instead of copying every buffer.

**Outlines removed.** The global `:focus-visible { outline: 2px solid … }`
rule is gone, along with every `focus-visible:outline-*` utility in
`components/ui/*`. Keyboard focus is still visible: buttons reuse their hover
background (or a slight brighten for filled variants), text fields tint their
border with `--accent-border`, and menu/list rows keep their `focus:bg-hover`.
The explorer's drag-over ring became a tint.

**Sidebar rebuilt** after reading how Zed's project panel, VS Code's explorer
and Cursor's sidebar do it (indent guides, active-guide chain, reserved accent
gutter, hover-revealed actions): 24px rows on a 16px indent grid with one
continuous 1px indent guide per ancestor aligned under the parent's chevron,
the guide chain of the open file lit brighter, a 2px accent bar on the active
row inside a gutter every row reserves (so the label never shifts when the
selection moves), 8px of air under the workspace root, and git decorations -
changed files get a colour and a one-letter badge, folders inherit the most
important change below them (`GitStatus` is re-read 500ms after a write).

**Tests.** `src/test/editor-save-stability.test.tsx` pins the save path (one
editor instance, no model reset, no option re-apply, no layout, and no DOM
node added or removed in the tab strip) and `src/editor/lint/runner.test.ts`
pins the marker de-duplication. 50 tests, all green.

## Update: 2026-12-30 IDE-completeness pass (audit follow-up)

Acted on `docs/AUDIT_SUGGESTIONS.md` per `guide.md`. All of it is covered by
tests; see the branch report for the full item-by-item list.

- **CI and tests (P0).** Added `.github/workflows/ci.yml` (frontend
  typecheck/test/build, Go `vet`/`test`, windows/macos/ubuntu `wails build`
  matrix with artifacts) and a Vitest + Testing Library harness
  (`pnpm run test`, 47 tests) covering the settings schema, semantic-token
  decoder, capability negotiation, settings merge/debounce, workspace
  persistence, the LSP connection lifecycle and the window palette.
- **`go test ./...` now compiles.** `gradle_security_test.go` used `t.Context()`
  (Go 1.24) while `go.mod` declares 1.23, so the suite did not build with the
  repository's own toolchain. Switched to `context.Background()`.
- **LSP reconnect leak.** The backoff timer in `editor/lsp/connection.ts` was
  never stored, so `dispose()` left it armed: it fired `connect()` ->
  `CreateLSPSession()` and spawned a real language-server process for a
  connection nobody owned. `reconnect()` had the same hole in the other
  direction and could run two connects at once. Timer handle is now stored and
  cleared, `connect()` is single-flight, and `reconnect()`'s promise rejection
  is observed instead of surfacing as an unhandled rejection.
- **Socket cleanup.** `WebSocketTransport` closed the socket on error instead
  of only rejecting.
- **Settings persistence.** Settings moved from webview `localStorage` to a
  Go-owned `settings.json` (`GetSettings`/`SaveSettings`, atomic write,
  unknown keys preserved) with an optional `<root>/.mervcode/settings.json`
  workspace layer merged over it (objects merge, scalars replace, machine-local
  keys such as `defaultShell`/`terminal.*` rejected in the workspace layer).
  Added Export/Import and a workspace-override notice in the Settings panel.
  The old localStorage value is migrated on first run, and writes are debounced
  250 ms with a `pagehide`/unmount flush.
- **Backend robustness.** Added `proc.go` (`runWithTimeout`, `WaitDelay`) and
  converted every toolchain probe, formatter and linter to bounded execution;
  added `configureProcessTree` (process-group kill on Unix, `taskkill /T` on
  Windows) to Gradle, KPM, Android builds, managed Go installs and the C
  single-file build, plus explicit `StopGradle`/`StopKPM`/`StopAndroidBuild` in
  `OnShutdown`; LSP session tokens now expire after 60 s; `StopLSPBridge` joins
  the per-session goroutines with a 5 s bound.
- **Unsaved-changes close guard.** `OnBeforeClose` now holds a close while
  files are dirty, emits `mervcode:close-requested`, and the frontend answers
  with the existing discard flow; a 5 s fallback quits if the webview never
  acknowledges.
- **Window colour.** `frontend/src/lib/palette.json` is now the single source
  for the native window background (pre-paint script injected by a Vite plugin,
  `ThemeContext`, and the `main.go` initial colour).
- **Hygiene.** Untracked `skills/` (1,352 files, 36 MB), removed the unused
  `@monaco-editor/react`, `motion`, `material-symbols` and `react-router-dom`
  dependencies (the app has a single route), and corrected the stale P0.1 claim
  in `docs/ROADMAP/README.md`.

## Update: 2026-12-20 Rust language integration

- Added a first-class `rust` toolchain (host rustup/Cargo, no bundled Rust):
  `rust_toolchain.go` probes/configures `rustc`, `cargo`, `rustup`,
  `rust-analyzer`, `rustfmt`, and Clippy; rustup shims without installed
  components are reported `installed: true, functional: false`.
- Added rust-analyzer LSP wiring (`rust_language.go`) through the existing
  bridge/connection cache, `rustfmt` formatting, and save-triggered
  `cargo clippy` lint diagnostics filtered to the open file.
- Added real Cargo workflows (`rust_project.go`): project inspection, build,
  check, test, run, Clippy, format, clean, dependency add/remove, and
  cancellable streamed runs (`rust:*` events). Project templates: binary, CLI,
  library, workspace, multi-module.
- Added `RustPanel` sidebar UI, Monaco `rust` module/registry wiring, Rust
  terminal profile (`rust:selected`), Wails bindings/models, and
  `docs/LANGUAGES/RUST.md`.
- Debugging: no DAP/CodeLLDB UI integrated; external `rust-gdb`/`rust-lldb` may
  be used from the terminal. Linux host had rust-analyzer component missing, so
  live rust-analyzer runtime was not verified there (backend reports the missing
  component).

## Update: 2026-12-20 repository audit, security fixes, and cleanup

- Fixed KPM `Fetcher.repoUsed` concurrent map race with mutex-protected access.
- Added `KPM/internal/coord` validation at manifest, POM/BOM, lockfile, classpath,
  metadata, cache, and resolver boundaries to reject coordinate path traversal.
- Made KPM cache and metadata writes use unique temp files + rename.
- Hardened `gradle.go` downloads (`HTTPS`-only + redirects + size limits) and
  `unzip` (entry/size limits, traversal/link/non-regular rejection); added tar
  extraction limits in `go_install.go`.
- Fixed `SearchInWorkspace` result cap to stop the whole walk with `filepath.SkipAll`.
- Removed tracked stray artifacts, unused `pending/` drafts (5 files), and the
  unreferenced GPL `external/zed/` tree (4,006 files); stopped ignoring `go.sum`
  and `pnpm-lock.yaml`.
- Added regression tests for KPM concurrency/coordinate validation, Gradle
  HTTPS/archive handling, and search caps. Full report:
  [`AUDIT_REPORT.md`](AUDIT_REPORT.md).

## Update: Java / Kotlin / Gradle / KPM language support

- Re-enabled `java` and `kotlin` toolchains and added the full LSP provider set
  (signature help, completion resolve, declaration/type definition/
  implementation, document highlights, document symbols, code actions + resolve,
  rename + prepareRename, range formatting, folding, semantic tokens, inlay
  hints). Server code actions dispatch through one
  `mervcode.lsp.executeCommand` command.
- New JVM backend: `jdk.go` (discovery/selection, `JVMConfig`, `mergeEnv`),
  `jdtls.go` (bundled Equinox launcher, per-project workspace),
  `kotlin.go` (JetBrains Kotlin LSP over bundled JBR),
  `ktfmt.go`/`ktlint.go`, and `gradle.go` (wrapper-first actions, managed
  install with SHA-256, cancellation, offline, error classification).
- New `JvmPanel` sidebar tab ("Java & Kotlin") exposing JDK, Gradle, and KPM
  controls, with `gradle:output`/`kpm:output` streaming.
- KPM integration: `kpm.go` bindings and `kpm_lsp.go` bridge generation.
  `KPMTasks` now treats a missing `kpm.run` as an empty task list, not an error.
- Real verification: JDTLS handshake (26 capabilities), Kotlin LSP handshake
  (25 capabilities), Gradle 9.9.4 `java-app`/`kotlin-app`/`multi-module`
  builds, and KPM end-to-end compile/test/run. See
  [`LANGUAGES/JAVA_KOTLIN_AUDIT.md`](LANGUAGES/JAVA_KOTLIN_AUDIT.md) and
  `KPM/KPM_TEST_RESULTS.md` (planned, never written).
- New tests: `jvm_tools_test.go`, `jvm_fixtures_test.go`, and the env-gated
  `jvm_lsp_integration_test.go` (`MERVCODE_JVM_LSP_INTEGRATION=1`).

## Audit baseline

- **Date:** 2026-12-10
- **Scope:** entire repository (`go` backend, React/TypeScript frontend, `KPM` module,
  `runtime/`, `external/`, `.github/`, tests, build config).
- **Method:** direct source reading; no behavior inferred from filenames, README
  claims, or interface stubs. Build/test commands were attempted and their real
  outcomes recorded.
- **Non-goals:** no application source was modified; no dependencies were installed;
  `wails dev` was not run; nothing was committed.

## Update: terminal cross-platform (go-pty) and shell detection

- `terminal.go` now uses `github.com/aymanbagabas/go-pty v0.2.2` instead of
  `github.com/UserExistsError/conpty`. On Windows go-pty talks to the
  pseudo-console API; on Unix it uses creack/pty. The `conpty` dependency is
  gone from `go.mod`.
- New `ListTerminalShells` binding returns only installed shells; the system
  default is exposed as the `value: ""` entry with `isDefault: true`.
- Frontend terminal profile updates: shell choices come from the backend
  detection, unavailable shells are not shown, and unknown selections fall
  back to the system default.
- `dev.sh` added at the repo root for Linux dev runs: sets `PATH`,
  `PKG_CONFIG_PATH` (local WebKitGTK dev headers extracted without sudo),
  `GOTOOLCHAIN=local`, and runs `wails dev -tags webkit2_41`.
- Linux Wails builds that link WebKitGTK 4.1 require the `webkit2_41` tag.

## Documentation added

| Path | Contents |
| --- | --- |
| `docs/README.md` | New authoritative index; legacy links preserved. |
| `docs/PROJECT_OVERVIEW.md` | Verified scope, inventory, doc-vs-code discrepancies. |
| `docs/ARCHITECTURE.md` | Process model, startup/shutdown, bindings/events, LSP flow. |
| `docs/BACKEND/` | Bindings/DTOs, file ops/search/git, workspace+p persistence, LSP bridge, toolchains, terminal, ADB. |
| `docs/FRONTEND/` | App shell, editor/Monaco, LSP client, linting, settings/state, components, terminal UI. |
| `docs/ANDROID/` | Real state of Android/ADB support. |
| `docs/PACKAGE_MANAGER/` | KPM overview, architecture, command reference. |
| `docs/FEATURES/` | IMPLEMENTED/PARTIAL/PLANNED/BROKEN/UNVERIFIED matrix. |
| `docs/DEVELOPMENT/` | Build/run, testing, code style. |
| `docs/PLATFORM/` | Windows-only reality, cross-platform gaps, bundled runtime layout. |
| `docs/SECURITY/` | Trust boundaries, process execution, bridge, path handling, supply chain. |
| `docs/ROADMAP/` | Prioritized P0–P4 plan with acceptance criteria. |
| `docs/CHANGELOG.md` | This file. |

## Documentation corrected or reconciled

| Legacy document | Issue found | Resolution |
| --- | --- | --- |
| `docs/ProjectOverview.md` | Describes Java/Kotlin support as working. | Kept; reconciled in `PROJECT_OVERVIEW.md` and `FEATURES/`. |
| `docs/LanguageSupport.md` | Claims Java/Kotlin toolchains; references root-level Kotlin Go files. | Kept; source shows commented-out toolchains and `pending/` drafts. |
| `docs/FeatureMatrix.md` | Overstates implemented features. | Kept; superseded by verified `FEATURES/README.md`. |
| `docs/LSP-Architecture.md` | Historically references direct bindings. | Kept; current path is the WebSocket bridge only. |
| `docs/Tooling.md` | Lists Java/Kotlin tools as active. | Kept; active set is Go + TypeScript family. |
| `docs/SettingsAndTerminal.md` | Terminal described generally. | Kept; terminal is cross-platform via go-pty (see the update above). |
| Root `README.md` | Lists Java and Kotlin as supported language families. | Flagged as a discrepancy; not edited (documentation-only scope). |

## Verified code-state findings

### Build and test

- `go build ./...` **fails** on Linux: `github.com/UserExistsError/conpty` excludes
  all files under build constraints; `main.go` also requires `frontend/dist`, which
  is absent.
- `go test ./...` **fails** for the same reasons plus a Wails module download
  timeout in this environment.
- `KPM go test ./...` **did not complete**: it attempted to download Go 1.25.1.
- Frontend `typecheck`/`lint` were **not run**: `frontend/node_modules` and
  `frontend/dist` are missing.

### Language support

- Go backend toolchains registered: `go`, `typescript`. The `java` and `kotlin`
  entries are entirely commented out in `toolchain.go`.
- `pending/jdtls.go`, `pending/kotlin.go`, `pending/kpm_lsp.go`, `pending/ktfmt.go`,
  `pending/ktlint.go` are `package pending` and fully commented.
- `lsp_bridge.go` still contains commented-out calls to
  `ensureKPMJVMProjectModel`, so even a future JVM toolchain would not get the
  generated Gradle/Eclipse project model without re-enabling that code.
- `kpm_lsp_test.go` is internally inconsistent: the generation call is commented
  out but the test still asserts generated files exist.
- Frontend still registers `java`/`kotlin` Monaco language modules, so those files
  get syntax highlighting and provider registration but no working LSP, format, or
  lint. `ResolveProjectRoot`/`CheckLanguageTools` return "no toolchain configured".

### Terminal

- `terminal.go` now uses go-pty (cross-platform); the root package builds on
  Linux/macOS. Linux Wails builds need WebKitGTK 4.1 dev packages and the
  `-tags webkit2_41` tag (wired up by `dev.sh` on hosts without system
  packages).

### Android

- Only ADB device enumeration and property lookup exist. No Gradle, APK, deploy,
  emulator, or logcat integration.

### KPM

- Standalone Go module (`module kpm`, `go 1.25.1`), not linked into the app.
- Maven-compatible resolver, cache, lockfile, compiler, and task runner are present
  in source with unit tests in seven packages.
- No MervCode integration; generated Gradle files imply an intended JDTLS/Kotlin LS
  interoperability path that is not wired.

### Repository hygiene

- `.gitignore` ignores `go.sum`, `pnpm-lock.yaml`, `KPM`, `runtime/`, `.mervcode/`,
  and `AGENTS.md`, yet these are present/committed. Lockfile ignoring is a
  reproducibility and security concern.
- Stray artifacts present: `merv-code.exe`, `wails-err.log`, `wails-out.log`,
  `w.csv`, `frontend/errors.txt`, `frontend/tsc-errors.txt`, `KPM/kpm`,
  `KPM/kpm.exe`.
- `.github/` contains only stub files (`.ini`, `i.js`, `.js`), no workflows.
- `.mervcode/workspaces.json` contains machine-local Windows paths and persisted
  tab content.
- `external/zed/` (~106 MB) is vendored GPL third-party code, unused at runtime.

## Status vocabulary adopted

| Status | Meaning |
| --- | --- |
| IMPLEMENTED | Reachable end-to-end from the running app. |
| PARTIALLY IMPLEMENTED | Some layers exist; a required layer is missing/disabled/platform-bound. |
| PLANNED | Types/design/interfaces only. |
| BROKEN | Reachable but fails, or cannot build. |
| UNVERIFIED | Present in source but not exercised in this environment. |

## Known documentation gaps (future work)

- No runtime verification on Windows was possible; Java/Kotlin, terminal, and
  packaging remain UNVERIFIED beyond source inspection.
- KPM behavior was not executed against Maven Central.
- No automated docs link/lint check exists.

See [`ROADMAP/README.md`](ROADMAP/README.md) for the engineering plan that would
close these gaps.
