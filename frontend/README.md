# Developer Workspace Portal — Frontend (Phases 1–4)

React 18 + TypeScript + Vite. Proxies `/api` and `/ws` to the backend on `127.0.0.1:4317`.

## Setup

```bash
npm install
```

## Run

```bash
npm run dev     # start the backend first (see ../backend/README.md)
```

## Test

```bash
npm test          # Vitest unit tests
npm run test:e2e  # Playwright tests
```

The Playwright tests start their **own** backend (port 4327) and frontend (port 5183) with a
separate data folder (`%TEMP%/dwp-e2e-data`), so they never touch your running dev servers, your
projects, or your saved settings, and those never change what the tests see. Vite's ports come
from `DWP_FRONTEND_PORT` / `DWP_BACKEND_PORT` (defaults 5173 / 4317).

## What's here

### Phase 1 — Foundation & Design System

- `src/design-system/` — design tokens (Tailwind theme) + Button/Input/Badge/Dialog/Table
  primitives, the single consistent component set every later module reuses (Constitution VII).
- `src/shell/` — AppShell, Sidebar, Header, BottomPanel, StatusBar.
- `src/modules/manifest.ts` — the 11 sidebar destinations; each renders `PlaceholderScreen` until
  its own implementation phase replaces it (Phase 2 replaced Projects, Environments, Settings).
- `src/state/` — Zustand stores for shell preferences (persisted via the backend) and WebSocket
  connection state.

### Phase 2 — Project & Environment Management

- `src/modules/projects/` — `ProjectListScreen` (search/filter/sort/group/favorite),
  `ProjectDetailScreen` (full CRUD + re-detect + delete confirmation), `ImportProjectDialog`
  (directory-path import with multi-ecosystem candidate selection — a typed path, not a native
  folder picker, since this is a browser page, not a desktop shell).
- `src/modules/environments/` — `EnvironmentEditor`: profile management, a variable table with
  required/secret flags, `.env` import conflict resolution, and the effective-configuration
  (precedence) preview.
- `src/modules/terminal-profiles/` — `TerminalProfileEditor`, embedded in the Settings screen
  (terminal profiles have no dedicated sidebar destination of their own — see
  `specs/002-project-environment-management/plan.md`).
- `src/modules/settings/` — `SettingsScreen`, replacing the Phase 1 placeholder.

### Phase 3 — Execution & Terminal Engine

- `src/modules/executions/` — `ActionsPanel` (on the project detail page: define, run, cancel,
  re-run actions, with history and live output), `ExecutionCenterScreen` (all running, queued and
  recent executions across projects), and `OutputViewer`. Actions marked "requires confirmation"
  ask before both Run and Re-run.
- `OutputViewer` renders execution output with xterm.js, the same engine as the terminals, so ANSI
  colors render correctly. Search (substring or regex) and the stdout/stderr filter run in the
  browser over the retained 5000 lines, the same cap the backend keeps.
- `src/modules/terminals/` — terminal tabs backed by real shells (PTY). They appear in the bottom
  panel and on the Terminals page; both views show the same sessions. Open sessions survive a page
  refresh: the tab list is kept in `sessionStorage` and each tab reattaches to its running shell.
- `src/state/executions.ts` — live execution state and output from the WebSocket. Output is applied
  in 50ms batches so a chatty process cannot flood React with one update per line. After every
  (re)connect the store re-reads recent executions, so state changes missed while disconnected are
  recovered.
- `src/state/terminalSessions.ts` — owns one xterm instance per session, independent of which view
  shows it. When a reattach replays old output, xterm's automatic replies to terminal queries are
  suppressed so they are not typed into the live shell.
- `src/api/http.ts` — the shared fetch helpers; `ApiError` carries the HTTP status and body (e.g.
  the conflicting execution id on a `409`).

The Vite proxy forwards `/ws` with `changeOrigin: true`, so the backend's Host check sees its own
address (see `../backend/README.md` → Security).

### Phase 4 — Process, Port & Git Management

- `src/modules/processes/` — `ProcessesScreen`: everything the portal started as a tree (PID,
  parent, command line, owner, live CPU/memory, uptime), a separate Orphaned group, and
  Stop/Kill/Restart with confirmations that say how many processes go with it.
- `src/modules/ports/` — `PortsScreen` (holders, owners, expected-by, Open, Stop, a separate
  authorization to terminate a process the portal did not start, "Check a port"), and
  `PortConflictDialog`, shown by every start path (Run, Re-run, Restart) when an expected port is
  taken.
- `src/state/monitor.ts` — live process and port snapshots. Screens subscribe while mounted; the
  store counts subscribers per topic, so the backend samples only while something is shown, and
  renews the subscription after a reconnect.
- `src/modules/repositories/` — `RepositoriesScreen` (every project's repository at a glance,
  Clone with live progress, then import) and `RepositoryScreen` (Fetch/Pull/Push, in-progress
  banner with Continue/Abort, and Changes · History · Branches · Stashes · Remotes).
  `repository-context.tsx` is the one place that runs Git actions: a `428` becomes a dialog listing
  exactly what would be lost, then a retry with `confirm`; outcomes are reported as done, Git's own
  failure output, or conflicts.
- `src/lib/graph-lanes.ts` — the branch graph's lane layout, pure and unit-tested; it continues
  across history pages.
- `src/design-system/table.tsx` and `dialog.tsx` — a caller's `className` now adds to the base
  styles instead of replacing them (cells with their own class had lost their padding and
  borders).

See `../specs/001-foundation-design-system/`, `../specs/002-project-environment-management/`,
`../specs/003-execution-terminal-engine/` and `../specs/004-process-port-git/` for the full specs,
plans, and contracts.
