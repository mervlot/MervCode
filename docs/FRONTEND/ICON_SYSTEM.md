# Icon System

MervCode's application-interface icons (Activity Bar, navigation, language
badges) are rendered from a single abstraction in
`frontend/src/components/icons/`. File and folder icons are **not** part of this
system and remain unchanged (`frontend/src/editor/iconRegistry.tsx` +
`material-icon-theme`).

## Libraries

| Library | Role | Version | License |
| --- | --- | --- | --- |
| [`@tabler/icons-react`](https://github.com/tabler/tabler-icons) | Interface / navigation icons (outline + genuine filled) | `3.56.0` | MIT |
| [`react-icons`](https://github.com/react-icons/react-icons) (existing) | Technology & brand logos (`simple-icons` + embedded `devicon`) | `5.6.0` (already installed) | MIT |

### Why Tabler

- Official React components, plain SVG rendering, no runtime fetch.
- Genuine outline **and** filled artwork for the concepts MervCode uses.
- Consistent 24×24 grid and stroke weight.
- MIT, actively maintained, tree-shakable ES modules.

### Why not a second brand library

The brief suggested Devicon. Research showed the project already ships
`react-icons`, which bundles both the Devicon set (`react-icons/di`) and the
Simple Icons set (`react-icons/si`) as tree-shakable React components. The
Devicon npm package itself (`devicon@2.18.0`, MIT) ships raw SVG/CSS assets, not
React components, and would require an extra dependency plus a Vite plumbing
step for zero visual gain. Simple Icons/Devicon artwork is therefore consumed
through the already-installed `react-icons` package — no duplicate brand
library, no new dependency, same official artwork.

Licenses verified against the installed packages (`react-icons` MIT, Tabler
MIT) and the npm registry metadata (`devicon` MIT). Simple Icons artwork is
CC0 1.0; Devicon artwork is MIT.

## Installation

The frontend uses **pnpm** (`frontend/pnpm-lock.yaml`).

```sh
pnpm --dir frontend add @tabler/icons-react@^3.56.0
```

No CDN, no runtime network access: all artwork is bundled by Vite.

## Architecture

```text
frontend/src/components/icons/
├── types.ts              IconPair, IconVariant, BrandIcon
├── AppIcon.tsx           AppIcon (Tabler) + TechIcon (brand)
├── navigationIcons.ts    Activity Bar map: outline + optional filled
├── technologyIcons.ts    language/brand map + technologyForLanguage()
├── uiIcons.ts            header/settings chrome icons (outline)
└── index.ts              public exports
```

### `AppIcon`

```tsx
<AppIcon
  icon={navigationIcons.search}
  size={22}
  variant={isActive ? "filled" : "outline"}
  label="Search"        // omit for decorative icons next to text
  className="…"
/>
```

- `size` defaults to 20 px; the call site chooses the context size.
- `variant="filled"` only takes effect when Tabler actually publishes a filled
  variant for that concept. It never synthesises one via CSS.
- With a `label` the icon is exposed as `role="img"` + `aria-label`; without
  one it is `aria-hidden`, so icon-only buttons must carry their own
  `aria-label`.
- `strokeWidth` defaults to `1.75` for outline icons.

### `TechIcon`

```tsx
<TechIcon brand={technologyIcons.typescript} size={12} label="TypeScript" />
```

Renders the official brand shape and applies only the documented brand colour.

## Icon mapping

### Activity Bar (`navigationIcons`)

| Concept | Outline | Filled | Notes |
| --- | --- | --- | --- |
| Explorer | `IconFiles` | `IconFilesFilled` | |
| Search | `IconSearch` | `IconSearchFilled` | |
| Source Control | `IconGitBranch` | — | no filled artwork in Tabler |
| Projects | `IconFolder` | — | the tab that manages the open project |
| Go | `IconBrandGolang` | — | only on a Go project |
| Java & Kotlin | `IconCoffee` | — | on Java, Kotlin **and** Android projects |
| Android | `IconBrandAndroid` | — | on an Android project |
| Settings | `IconSettings` | `IconSettingsFilled` | |

The rail is built from the open project's type (`sideBarTabsFor` in
`vars/sideBarTabs.ts`): four fixed tabs (Explorer, Search, Source Control,
Projects) plus the panels that type lists - Go -> Go, Java/Kotlin -> Java &
Kotlin, Android -> Java & Kotlin + Android, a plain folder -> none. `rust` and
`cpp` artwork exists in the map for the file-tree/language icons but is **not**
on the rail. Run/Debug, Extensions, Testing, Remote Development, Problems,
Output and Debug Console are **not** added — the app has no such functionality.

### Chrome and Settings (`uiIcons`)

| Concept | Icon | Used by |
| --- | --- | --- |
| `menu` | `IconMenu2` | Workbench title bar/show-all commands |
| `close` | `IconX` | Settings search clear |
| `keyboard` | `IconKeyboard` | Settings → Shortcuts |
| `typography` | `IconTypography` | Settings → Text Editor |
| `palette` | `IconPalette` | Settings → Appearance |
| `cursorText` | `IconCursorText` | Settings → Cursor & Selection |
| `bulb` | `IconBulb` | Settings → IntelliSense |
| `sliders` | `IconAdjustmentsHorizontal` | Settings → Editing Behavior |
| `mouse` | `IconMouse` | Settings → Scrolling |
| `advanced` | `IconSettings2` | Settings → Advanced |

The branch indicator reuses `navigationIcons["source-control"]`, and the
Settings page sidebar/search reuse the UI/navigation icons, so
there is one artwork source per concept.

### Technology logos (`technologyIcons`)

`typescript`, `typescriptreact`, `javascript`, `javascriptreact`, `json`,
`html`, `css`, `markdown`, `go`, `python`, `rust`, `java`, `kotlin`,
`dockerfile`, `android`, `shell`, `php`, `ruby`, `swift`, `c`, `cpp`, plus
`git`, `github`, `gitlab`.

`technologyForLanguage(id)` accepts a Monaco language ID **or** a file
extension (`ts`, `tsx`, `kt`, `kts`, `sh`, `md`, `h`, …) and returns the brand
descriptor.

Brand colours are only set where the official mark is monochrome and the value
is documented; black-on-dark marks (Rust, Markdown, JSON, GitHub) inherit
`currentColor`.

## Active / inactive behaviour

- Inactive Activity Bar items: outline artwork, `text-tertiary`.
- Active items: genuine filled artwork where available, `text-primary` plus a 2px
  Ice Blue rule (`bg-ice`) on the open view. Concepts without a filled variant
  keep their outline artwork and rely on colour + rule, per the "do not invent
  filled variants" rule.
- Brand logos are never swapped between outline/filled; their official
  appearance is preserved.

## Sizing

| Context | Size |
| --- | --- |
| Activity Bar | 22 px |
| Status bar language chip | 12 px |
| Toolbar (future use) | 18–20 px |
| Secondary navigation / indicators | 16–18 px |

Sizes are set per call site through the shared `size` prop.

## Adding a new icon

1. Confirm the icon exists in `@tabler/icons-react` (outline **and** filled).
2. Add the import and a pair to `navigationIcons.ts` (only add `filled` if the
   package exports it).
3. Reference it by ID — never hardcode a class name or inline SVG.
4. For a new technology, add an entry to `technologyIcons.ts` and, if needed, an
   alias in `languageAliases`.
5. Run `pnpm --dir frontend run typecheck && pnpm --dir frontend run build`.

## Bundle and performance

Icons are imported explicitly as named modules, so Vite tree-shakes everything
that is not referenced. No dynamic import, no runtime fetch, no SVG parsing
from URLs.

Measured on 2026-12-10 with a throwaway Vite lib build of **exactly** the icons
referenced by `navigationIcons` + `technologyIcons` (React marked external):

| Metric | Value |
| --- | --- |
| Icon subsystem (navigation + tech + UI), minified | 44.75 kB |
| Icon subsystem (navigation + tech + UI), gzip | 16.92 kB |
| Full frontend `index` chunk (all app code + Monaco) | 4,634 kB / 1,160 kB gzip |

The icon system is a small fraction of the existing Monaco-dominated bundle and
adds no render-time cost beyond rendering the SVG components.

## Accessibility

- Icon-only buttons carry `aria-label` and `title`.
- Active Activity Bar items set `aria-current="page"`.
- Icons with adjacent text are `aria-hidden` to avoid duplicate announcements.
- `focusable={false}` prevents the SVG from entering the tab order.

## Constraints to respect

- Do not replace file/folder icons with this system.
- Do not add navigation entries for features that do not exist.
- Do not recolour brand logos arbitrarily.
- Do not switch to a second brand library; extend `technologyIcons.ts`.
