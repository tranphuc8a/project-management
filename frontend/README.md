# Developer Workspace Portal — Frontend (Phases 1–3)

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
npm run test:e2e  # Playwright tests (starts both the backend and frontend dev servers)
```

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

See `../specs/001-foundation-design-system/`, `../specs/002-project-environment-management/` and
`../specs/003-execution-terminal-engine/` for the full specs, plans, and contracts.
