# Developer Workspace Portal — Frontend (Phase 1 + Phase 2)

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

See `../specs/001-foundation-design-system/` and `../specs/002-project-environment-management/`
for the full specs, plans, and contracts.
