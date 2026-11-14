# Implementation Plan: Project & Environment Management

**Branch**: `002-project-environment-management` | **Date**: 2026-11-15 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/002-project-environment-management/spec.md`

## Summary

Add Project CRUD, directory-based import with non-destructive multi-ecosystem detection,
Environment Profiles with precedence-resolved variables and `.env` import/export, Terminal
Profiles as pure configuration, and a real Settings screen — all on top of Phase 1's existing
stack and host abstraction, with no new runtime dependencies.

## Technical Context

**Language/Version**: unchanged from Phase 1 — TypeScript 5.x on Node.js ≥22.5 (backend),
TypeScript 5.x + React 18 (frontend).

**Primary Dependencies**: unchanged from Phase 1 (Fastify, `node:sqlite`, `pino` backend; React,
Vite, Zustand, Tailwind, Radix, `class-variance-authority` frontend) — **no new runtime
dependency is added in this phase**. Ecosystem detection and `.env` parsing/serializing are
implemented as plain functions over Node's built-in `fs`/`path`, not a third-party library (see
research.md "Detection implementation" and "`.env` parsing").

**Storage**: `node:sqlite`, same database file as Phase 1. Phase 1's single-row
`app_configuration` table is extended with one new nullable column (`default_terminal_profile_id`)
via an additive, backward-compatible migration; five new tables are added: `projects`,
`project_tags`, `environment_profiles`, `environment_variables` (used for both profile variables
and project-default variables via a `scope` column — see data-model.md), and `terminal_profiles`.

**Testing**: unchanged — Vitest (backend + frontend), one Playwright scenario added for the
import-then-manage flow.

**Target Platform**: unchanged — Windows 10+ and Linux desktops, browser frontend against a
loopback-bound backend. This phase surfaces one real constraint of that architecture: see
research.md "Directory selection in a browser-based local app."

**Project Type**: Web application (unchanged); this phase adds modules to the existing
`backend/` and `frontend/` packages, no new packages.

**Performance Goals**: detection over a typical project directory (shallow scan, a handful of
marker files) completes fast enough to feel instant in the import flow — no specific numeric
target beyond "no spinner-worthy delay" for directories of ordinary size; this phase does not scan
`node_modules`/`.git/objects`/build-output directories recursively (see research.md).

**Constraints**: detection MUST NOT execute any package manager, build tool, or shell command
(Constitution V) — markers are read directly from the filesystem. Secret variable values MUST be
masked by default everywhere (Constitution V, FR-013).

**Scale/Scope**: single local developer, an ordinary personal project count (tens, not
thousands) — list/search/filter/sort/group is implemented over the full in-memory result set
rather than a paginated/server-filtered query API (see research.md "Project list API shape").

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Notes |
|---|---|---|
| I. Local-First & Non-Intrusive | PASS | Detection only reads files the developer already pointed at; nothing is executed or modified on disk. Deleting a project requires confirmation (FR-019) before cascading. |
| II. Specification-Driven Development | PASS | This plan builds only what spec.md's FRs/success criteria call for; stack choices reuse Phase 1's rather than re-deciding them. |
| III. Cross-Platform Host Abstraction | PASS | The new "is this shell on PATH" check is added to `ShellDetector` in `backend/src/host/types.ts`, implemented per-platform in the existing `windows/`/`linux/` adapters — no new OS-specific branching outside `host/`. |
| IV. Configurable Over Hardcoded | PASS | Ecosystem detectors are a registered list of independent functions (one per ecosystem), not a single hardcoded if/else chain — adding an 8th ecosystem later is adding one more detector to the list. |
| V. Safety by Default (NON-NEGOTIABLE) | PASS | Detection reads known literal filenames only (no user-supplied sub-paths, so no path-traversal surface within the scanned directory); the scanned directory itself is resolved and validated to exist and be readable before use; secret variables are masked server-side in every response unless a reveal flag is explicitly requested. |
| VI. Reliable Process & Execution Lifecycle | N/A this phase | Still no process execution exists; terminal profiles remain configuration-only (FR-016), explicitly deferred to Phase 3. |
| VII. UX Quality as Acceptance Criterion | PASS | All new screens (project list/detail, import flow, environment editor, terminal profile editor, settings) are built from Phase 1's existing design-system primitives; no new one-off component styles. |

No violations. Complexity Tracking is not needed.

## Project Structure

### Documentation (this feature)

```text
specs/002-project-environment-management/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── projects-api.md
│   ├── environment-api.md
│   └── terminal-profiles-api.md
└── tasks.md
```

### Source Code (repository root)

```text
backend/
├── src/
│   ├── host/                        # extended, not replaced
│   │   └── types.ts                 # + isShellAvailable(shell) on ShellDetector
│   ├── config/
│   │   ├── repository.ts            # + migration adding default_terminal_profile_id
│   │   └── migrations.ts            # small additive-migration runner (new)
│   ├── projects/                    # new
│   │   ├── repository.ts            # projects + project_tags CRUD
│   │   ├── detection/
│   │   │   ├── index.ts             # detectEcosystems(dir) — runs all detectors
│   │   │   ├── java.ts, dotnet.ts, node.ts, python.ts, go.ts, rust.ts, docker.ts
│   │   │   └── git.ts               # .git/HEAD + .git/config parsing (no simple-git yet)
│   │   └── routes.ts                # /api/projects, /api/projects/:id/detect
│   ├── environments/                 # new
│   │   ├── repository.ts            # profiles + variables (profile-scoped and project-default-scoped)
│   │   ├── resolve.ts               # precedence resolution (FR-011/FR-012)
│   │   ├── dotenv.ts                # parse/serialize .env text (own tiny implementation)
│   │   └── routes.ts
│   └── terminal-profiles/            # new
│       ├── repository.ts
│       └── routes.ts
└── tests/
    ├── unit/                        # detection fixtures, dotenv parser, resolve precedence
    └── integration/                 # project/environment/terminal-profile API round-trips

frontend/
├── src/
│   ├── modules/
│   │   ├── projects/                 # replaces the Projects placeholder
│   │   │   ├── ProjectListScreen.tsx, ProjectDetailScreen.tsx, ImportProjectDialog.tsx
│   │   ├── environments/             # replaces the Environments placeholder
│   │   │   └── EnvironmentEditor.tsx (profile list, variable table, resolve preview)
│   │   ├── terminal-profiles/        # lives under Settings, see data-model.md note
│   │   │   └── TerminalProfileEditor.tsx
│   │   └── settings/                 # replaces the Settings placeholder
│   │       └── SettingsScreen.tsx
│   ├── api/                            # + projects.ts, environments.ts, terminalProfiles.ts client functions
│   └── design-system/                  # reused as-is; no new primitives required
└── tests/
    ├── unit/                          # dotenv conflict-resolution UI logic, precedence display
    └── e2e/                            # + import-and-manage.spec.ts
```

**Structure Decision**: extends Phase 1's two-package layout; no new top-level package. Each new
backend capability is its own directory under `backend/src/` (mirroring Phase 1's `config/`
pattern) rather than one large `src/api/` file, since this phase's surface is large enough
(projects, environments, terminal profiles) that a single routes file would stop being navigable.

## Complexity Tracking

*No Constitution Check violations — table intentionally omitted.*

## Post-Design Constitution Re-Check

Re-evaluated after Phase 1 design (data-model.md, contracts/, quickstart.md): no new violations.
The `environment_variables` table's `scope` column (profile vs. project-default) was chosen over
two separate near-identical tables specifically to avoid duplicating the required/secret masking
logic in two places (Constitution II's bias toward consolidation over duplication). Gate: **PASS**.
