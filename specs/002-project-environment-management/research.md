# Phase 0 Research: Project & Environment Management

## Directory selection in a browser-based local app

- **Decision**: the import flow takes a typed/pasted absolute directory path (validated
  server-side), not a native OS folder-picker dialog.
- **Rationale**: this product's frontend is a browser page talking to a loopback backend (Phase 1
  decision, not revisited here), not an Electron/Tauri desktop shell. A browser cannot hand a web
  page an arbitrary absolute filesystem path to pass to a backend — `showDirectoryPicker()` (where
  supported) returns a sandboxed handle scoped to that browser tab, not a path string the backend
  can `fs.readdir()`. Since the backend runs on the same machine and already has full filesystem
  access, the simplest correct design is: the developer provides the path as text, and the backend
  validates it (exists, is a directory, is readable) and returns a clear error otherwise.
- **Alternatives considered**: a native folder-picker via a future desktop-shell wrapper — out of
  scope until/unless the product adopts one (Constitution III keeps that door open, it does not
  require walking through it now); a browser-side `<input webkitdirectory>` file picker — rejected
  because browsers only expose the relative file list and filenames from such a picker, never the
  absolute OS path the backend needs to store and reopen later.

## Detection implementation

- **Decision**: one small, independent, pure function per ecosystem (Java/Maven, Java/Gradle,
  .NET, Node, Python, Go, Rust, Docker), each reading only well-known literal filenames
  (`pom.xml`, `package.json`, `go.mod`, …) in the target directory and returning a candidate or
  `null`. A thin `detectEcosystems(dir)` runs the full list and collects every non-null result.
- **Rationale**: Constitution IV (configurable over hardcoded) — adding a ninth ecosystem later is
  adding one function to a list, not editing a monolithic conditional. Constitution V forbids
  executing any package manager or build tool to detect anything, so every detector is read-only
  file inspection; for ecosystems with structured manifests this phase cares about (`package.json`)
  `JSON.parse` is sufficient (built into Node); for the others, a substring/marker check (e.g.
  does `build.gradle` contain `org.springframework.boot`) is enough to satisfy FR-006 without
  needing a TOML/YAML parser dependency for `pyproject.toml`/`docker-compose.yml` — full parsing
  of those formats isn't needed since this phase never writes them, only looks for known markers.
- **Alternatives considered**: a single configurable rules-engine (e.g., a declarative JSON ruleset
  describing per-ecosystem markers) — rejected as premature structure for 8 known, stable
  ecosystems with genuinely different detection logic (lockfile-based package-manager detection
  for Node has no equivalent shape in the Go/Rust detectors); a function-per-ecosystem list already
  gives Constitution IV's extensibility without inventing a rule DSL nobody has asked for yet.
- **Scan depth**: detectors check only the top level of the target directory (plus, where the
  product needs it — Java/`.NET`/Docker Compose — one directory deeper for common nested build
  files), and explicitly never descend into `node_modules/`, `.git/objects/`, `target/`, `dist/`,
  `build/`, or `bin/`/`obj/`, both for correctness (those directories contain copies of manifests
  from dependencies, not the project's own) and for performance.

## Git branch/remote detection without `simple-git`

- **Decision**: read `.git/HEAD` (a one-line file, either `ref: refs/heads/<branch>` or a raw
  commit SHA for a detached HEAD) and parse `.git/config` (INI-like text) for the `[remote
  "origin"]` section's `url` value, with small hand-written parsers — no new dependency.
- **Rationale**: `simple-git` was already deliberately reserved for the Phase 4 Repository
  Management phase (Phase 1's research.md), where real Git *operations* (fetch/pull/push/commit)
  are needed. This phase only ever reads two small, stable-format files for *display* purposes;
  pulling in a full Git library two phases early for that would run against Constitution II's
  bias toward the simplest fitting option.
- **Alternatives considered**: shelling out to `git branch --show-current` / `git remote get-url
  origin` — rejected outright: Constitution V requires preferring no execution over shell
  execution where a read of static state suffices, and it does here.

## `.env` parsing and serializing

- **Decision**: a small hand-written parser/serializer (`backend/src/environments/dotenv.ts`):
  parse splits on newlines, skips blank lines and `#`-comment lines, splits each remaining line on
  the first `=`, trims surrounding quotes from the value; serialize writes `KEY=value` lines,
  quoting a value that contains whitespace or a `#`.
- **Rationale**: the feature needs both directions (import **and** export, FR-014), and the
  popular `dotenv` package only parses (loads into `process.env`), it does not serialize back to
  `.env` text — so taking that dependency would only cover half the requirement and still require
  hand-written serialization. Given the format itself is genuinely simple, writing both directions
  ourselves (under 40 lines) avoids a dependency for a well-understood, stable text format.
- **Alternatives considered**: `dotenv` for parsing + hand-written serializer — rejected as an
  inconsistent split (one direction from a library, the other hand-rolled) for no real benefit
  over writing both consistently in one small module.

## Project list API shape

- **Decision**: `GET /api/projects` returns the full set of projects (with tags and favorite
  state); search/filter/sort/group (FR-003) are implemented in the frontend over that in-memory
  list, not as server-side query parameters.
- **Rationale**: this is a local-first, single-user tool whose realistic project count is tens,
  not thousands (plan.md Scale/Scope) — a server-side filter/sort/group query API is exactly the
  kind of premature structure Constitution II warns against building before the scale that needs
  it exists. If project counts ever grow large enough to matter, this is a localized, additive
  change (query params on one endpoint), not a rearchitecture.
- **Alternatives considered**: paginated/query-filtered REST list endpoint — rejected per above
  for this phase's actual scale; revisit only if real usage shows it's needed.

## Settings extension vs. a separate table

- **Decision**: add one nullable column (`default_terminal_profile_id`) to Phase 1's existing
  `app_configuration` singleton table rather than introducing a new `settings` table.
- **Rationale**: spec.md's data model explicitly frames "Application Settings" as *extending* the
  Phase 1 persisted shell configuration, and FR-018 asks for exactly one new concrete preference
  (a default terminal profile) — a second table for one nullable column would be the kind of
  unjustified extra structure Constitution II asks to avoid. A small additive migration (`ALTER
  TABLE ... ADD COLUMN`, guarded by a `PRAGMA table_info` check) keeps existing Phase 1 databases
  working without a destructive schema change.
- **Alternatives considered**: a generic `settings(key, value)` key-value table for future-proofing
  — rejected as speculative extensibility for a single, well-known field; add a proper typed column
  for the next concrete setting when one is actually specified, rather than a schemaless bucket now.
