# KPM Commands

Authoritative source: `KPM/internal/cli/main.go` `printHelp()` and command
implementations. Run `kpm --help` from a built binary to confirm.

## Global flags

| Flag | Effect |
| --- | --- |
| `--offline` | Never hit the network; fail if the cache is incomplete. |
| `--slow` | Space requests further (~1 per 2.5 s) for 429-prone networks. |
| `--verbose`, `-v` | Debug diagnostics. |
| `help`, `-h`, `--help` | Print help. |
| `version` | Print `kpm version: 0.2.0`. |

## Project commands

| Command | Aliases | Behavior |
| --- | --- | --- |
| `init` | `-i`, `--init` | Interactive creation of `kpm.json` (name, group, version, sourceDir, buildDir). Fails if the manifest exists. |
| `add <group:artifact[:version]> [more…]` | `install`, `i` | Adds dependencies, validates resolution on a copy before saving, then re-resolves. |
| `remove <group:artifact>` | `rm` | Removes a dependency and re-resolves. |
| `get` | `-g` | Resolve + download everything in `kpm.json`, using `kpm.lock` when present. |
| `sync` | — | Re-resolve ignoring the lock and rewrite it. |
| `update [group:artifact]` | — | Update one or all dependencies to the latest allowed versions. |
| `build` | — | Resolve + install. Prints the `build` script if defined but does not execute it in 0.2.0. |

> Current, verified command reference:
> [`../KPM/KPM_COMMANDS.md`](../KPM/KPM_COMMANDS.md).

> Note: `add` and `install` are documented separately in the README, but the CLI
> dispatches both to `cmdAdd`; `get`/`sync` are the install-like commands.

## Tasks (`kpm.run`)

| Command | Behavior |
| --- | --- |
| `run <task>` | Run a task from `kpm.run`. |
| `run` | List available tasks. |

`kpm.run` supports:

- Shell command lines.
- Task chaining by name.
- `@builtin` actions: `@compile`, `@jar`, `@run <main-class>`, `@doctor`, `@install`,
  `@update`, `@outdated`, `@sync`, `@why …`.
- Recursion detection and unknown-builtin errors.

## Build commands

| Command | Behavior |
| --- | --- |
| `compile` | Compile `src/main/java` and `src/main/kotlin` into `build/classes`. Mixed projects compile Kotlin first, then Java. |
| `jar` | Package `build/classes` (plus `src/main/resources` if present) into `build/libs/<name>.jar` using the JDK `jar` tool. Does not compile first. |
| `test init` | Install default kotlin-test/JUnit jars. |
| `test` | Verify test jars are installed; prompt if not. |

`@run <main-class>` is available inside tasks, not as a top-level command. It runs a
compiled class with `build/classes` + installed jars on the classpath; it does not
compile first (pair with `@compile`).

## Inspection

| Command | Behavior |
| --- | --- |
| `graph` | Print the resolved dependency tree. |
| `why <group:artifact>` | Explain which path pulled a dependency in. |
| `outdated` | Show dependencies with newer versions available. |
| `doctor` | Verify local cache integrity. |

## Maintenance

| Command | Behavior |
| --- | --- |
| `clean` | Remove `./libs` (installed dependency jars). |
| `cache clean [--all]` | Prune the local artifact cache (default: entries older than 30 days; `--all` clears everything). |

## Example workflow

```sh
kpm init my-project
kpm add org.jetbrains.kotlin:kotlin-stdlib:2.1.21
kpm get
kpm graph
kpm compile
kpm run run
```

## Behavior notes

- Network operations are rate-limited; `--slow` is the escape hatch for 429s.
- `get` prefers the lockfile; `sync` intentionally ignores it.
- `add` validates resolution before persisting the manifest.
- Compilation never downloads; run `kpm get`/`install` first.
- Diagnostics are designed to be actionable (title/detail/fixes).
- Exit codes: `0` success, non-zero on failure.

## Verification status

The CLI behavior above is derived from source and the sample files. It was **not**
executed end-to-end in this audit because that requires downloading a newer Go
toolchain and network access to Maven Central. Treat runtime behavior as
**UNVERIFIED** until exercised.
