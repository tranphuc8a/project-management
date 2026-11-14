# Tasks: Foundation & Design System

**Input**: spec.md, plan.md, research.md, data-model.md, contracts/rest-api.md,
contracts/websocket-events.md, quickstart.md (all in this directory)

**Tests**: included — spec.md's success criteria (SC-001, SC-003, SC-005) are real-
browser/restart-observable claims, so quickstart.md's automated coverage section requires them;
tasks below include the unit/integration/E2E tests it calls for.

## Phase 1: Setup

- [x] T001 Create `backend/` and `frontend/` top-level package structure per plan.md Project
      Structure (`backend/package.json`, `backend/tsconfig.json`, `frontend/package.json`,
      `frontend/tsconfig.json`)
- [x] T002 [P] Add backend dependencies (fastify, @fastify/websocket, better-sqlite3, pino,
      typescript, vitest, @types/node) to `backend/package.json`
- [x] T003 [P] Add frontend dependencies (react, react-dom, vite, zustand, tailwindcss,
      @radix-ui/react-dialog, @radix-ui/react-dropdown-menu, @radix-ui/react-tooltip,
      class-variance-authority, typescript, vitest, @playwright/test) to `frontend/package.json`
- [x] T004 [P] Configure Tailwind CSS theme (color, spacing, typography, radius, elevation tokens)
      in `frontend/tailwind.config.ts` per research.md "Design system implementation"
- [x] T005 [P] Configure Vitest in `backend/vitest.config.ts` and `frontend/vitest.config.ts`
- [x] T006 [P] Configure Playwright for the single cold-start smoke test in
      `frontend/playwright.config.ts`

**Checkpoint**: both packages install and have a working test runner, no app code yet.

## Phase 2: Foundational (blocking prerequisites for all user stories)

- [x] T007 Define host abstraction interfaces `ProcessHost`, `FsHost`, `ShellDetector`,
      `PtyHost`, `PortHost` in `backend/src/host/types.ts` per Constitution III and plan.md
      Project Structure
- [x] T008 [P] Implement Windows adapters for `FsHost` and `ShellDetector` in
      `backend/src/host/windows/index.ts`; implement `ProcessHost`/`PtyHost`/`PortHost` as typed
      stubs that throw `NotImplementedInPhase` (per research.md "Host abstraction skeleton scope")
- [x] T009 [P] Implement Linux adapters for `FsHost` and `ShellDetector` in
      `backend/src/host/linux/index.ts`; implement `ProcessHost`/`PtyHost`/`PortHost` as typed
      stubs that throw `NotImplementedInPhase`
- [x] T010 Implement config-directory resolution in `FsHost` returning
      `%APPDATA%/dev-workspace-portal` on Windows and `~/.config/dev-workspace-portal` on Linux
      (plan.md Storage decision)
- [x] T011 Implement `ApplicationConfiguration` SQLite repository in
      `backend/src/config/repository.ts`: singleton row `id=1`; `sidebar_collapsed` INTEGER
      (0/1) NOT NULL DEFAULT `0`; `bottom_panel_size` INTEGER NOT NULL DEFAULT `240` with CHECK
      `bottom_panel_size >= 0`; `updated_at` TEXT (ISO-8601) NOT NULL set on every write; create
      the default row on first read if the table is empty; on a missing/unreadable/corrupt DB
      file, fall back to in-memory defaults for that request and attempt to rewrite a valid
      default row instead of throwing (data-model.md Recovery behavior)
- [x] T012 Implement Fastify bootstrap in `backend/src/server.ts`: bind `127.0.0.1` only,
      register `@fastify/websocket`, register `pino` logger, read listen port from config/env
- [x] T013 [P] Implement design-token-backed primitives (Button, Input, Dialog, Table, Badge)
      with `class-variance-authority` variants in `frontend/src/design-system/`
- [x] T014 [P] Implement REST + WebSocket client with reconnect logic (exponential backoff
      starting 1s, capped at 10s, per contracts/websocket-events.md Reconnection contract) in
      `frontend/src/api/client.ts`
- [x] T015 [P] Implement Zustand stores `shellPreferences` and `connectionState`
      (`connecting | connected | reconnecting | disconnected`) in `frontend/src/state/`

**Checkpoint**: host abstraction, persistence, server bootstrap, design primitives, API client,
and state stores all exist. No user-visible shell yet — user story phases build on this.

## Phase 3: User Story 1 - Launch into a working shell every time (P1) 🎯 MVP

**Goal**: cold start and every subsequent restart reach a fully rendered shell within 5 seconds,
with a visible connecting/connected/reconnecting/disconnected status.

**Independent Test**: start from a clean machine state and again after several restarts; in every
case the shell renders fully with no unhandled error (spec.md US1).

- [x] T016 [US1] Implement `GET /api/config` route in `backend/src/api/config.ts`: returns the
      current config, creating the default row first on true first run (FR-009), per
      contracts/rest-api.md
- [x] T017 [US1] Implement `GET /api/system/info` route in `backend/src/api/system.ts` using
      `ShellDetector` from T008/T009, returning `{ platform: "windows"|"linux", appVersion }`,
      per contracts/rest-api.md
- [x] T018 [US1] Implement WebSocket `server.hello` event (sent immediately on connection accept)
      and native ping frames every 15 seconds in `backend/src/ws/gateway.ts`, per
      contracts/websocket-events.md
- [x] T019 [P] [US1] Implement `AppShell` layout (Sidebar/Header/BottomPanel/StatusBar containers)
      in `frontend/src/shell/AppShell.tsx`
- [x] T020 [P] [US1] Implement `StatusBar` component consuming the `connectionState` store,
      rendering connecting/connected/reconnecting/disconnected, in
      `frontend/src/shell/StatusBar.tsx`
- [x] T021 [US1] Wire frontend bootstrap in `frontend/src/main.tsx`: connect the WebSocket client,
      fetch `GET /api/config` and `GET /api/system/info`, render `AppShell`
- [x] T022 [US1] Implement reconnection state transitions in `frontend/src/state/connectionState.ts`:
      `connecting → connected` only on `server.hello` receipt (not raw socket `open`); on liveness
      timeout (30s without a server ping) transition to `reconnecting`; return to `connected` on a
      fresh `server.hello` after reconnect
- [x] T023 [US1] Backend integration test in `backend/tests/integration/config.test.ts`:
      `GET /api/config` against an empty database creates and returns the default row
- [x] T024 [US1] Backend integration test in `backend/tests/integration/ws.test.ts`: a connecting
      WebSocket client receives `server.hello` immediately after connection accept
- [x] T025 [US1] Playwright smoke test in `frontend/tests/e2e/cold-start.spec.ts`: cold start
      (fresh config directory) renders the full shell within 5 seconds (SC-001)

**Checkpoint**: User Story 1 is independently testable and deliverable — the shell starts
reliably and shows live connection status. This is the suggested MVP cut.

## Phase 4: User Story 2 - One consistent visual language across the whole shell (P2)

**Goal**: every sidebar destination and every shell region shares one design system; no broken
or visually divergent destinations.

**Independent Test**: visit every sidebar destination and every shell region; confirm identical
design tokens/component patterns, no broken route (spec.md US2).

- [x] T026 [US2] Define the module manifest (11 entries — Overview, Projects, Workspaces,
      Executions, Terminals, Processes, Ports, Repositories, Environments, Workflows, Settings —
      each `{ id, label, icon, route }`) in `frontend/src/modules/manifest.ts` per data-model.md
      ModulePlaceholder
- [x] T027 [P] [US2] Implement shared `PlaceholderScreen` component (labeled "not yet
      implemented" empty state, built from T013's design-system primitives) in
      `frontend/src/modules/PlaceholderScreen.tsx`
- [x] T028 [US2] Implement `Sidebar` component rendering the manifest from T026 with a
      collapse/expand toggle, in `frontend/src/shell/Sidebar.tsx`
- [x] T029 [US2] Wire routing so each of the 11 manifest routes renders `PlaceholderScreen`,
      in `frontend/src/main.tsx` (router configuration)
- [x] T030 [P] [US2] Implement `Header` component (workspace indicator, search entry point,
      command palette entry point, notifications entry point, settings entry point) as
      design-system-consistent placeholders, in `frontend/src/shell/Header.tsx`
- [x] T031 [US2] Apply consistent hover/focus/active/disabled states to Sidebar items, Header
      icons, and BottomPanel controls strictly via T013's primitives/variants — no one-off
      per-component styling
- [x] T032 [US2] Frontend unit test in `frontend/tests/unit/manifest.test.ts`: all 11 manifest
      entries render `PlaceholderScreen` with no broken route

**Checkpoint**: User Story 2 is independently testable — every destination is reachable and
visually consistent. Builds on US1's `AppShell` container from T019.

## Phase 5: User Story 3 - Preferences survive a restart (P3)

**Goal**: a sidebar-collapsed or bottom-panel-size change persists through a full application
restart.

**Independent Test**: change a shell preference, fully quit and relaunch both processes, confirm
the preference value is unchanged (spec.md US3).

- [x] T033 [US3] Implement `PUT /api/config` route in `backend/src/api/config.ts`: accepts
      partial `{ sidebarCollapsed?, bottomPanelSize? }`; rejects a negative `bottomPanelSize`
      with `400` and leaves the stored row unchanged (data-model.md validation rule); returns the
      full updated config on success, per contracts/rest-api.md
- [x] T034 [US3] Implement `BottomPanel` resize/collapse interaction in
      `frontend/src/shell/BottomPanel.tsx`, calling `PUT /api/config` on change
- [x] T035 [US3] Wire the Sidebar collapse toggle (from T028) to call `PUT /api/config` with
      `sidebarCollapsed`
- [x] T036 [US3] On frontend bootstrap (`frontend/src/main.tsx`), apply the persisted
      `sidebarCollapsed`/`bottomPanelSize` from `GET /api/config` to the initial shell render
      before first paint flashes default values
- [x] T037 [US3] Backend unit test in `backend/tests/unit/config-repository.test.ts`: repository
      rejects a negative `bottom_panel_size`; returns defaults when the row is missing; recreates
      a valid default row after a simulated corrupted-file read
- [x] T038 [US3] Backend integration test in `backend/tests/integration/config.test.ts`: `PUT`
      then `GET /api/config` round-trips `sidebarCollapsed` and `bottomPanelSize` across a freshly
      constructed repository instance (simulating a backend restart), run for 5 consecutive
      cycles per SC-003's acceptance threshold

**Checkpoint**: User Story 3 is independently testable — preferences survive a restart. Depends
on US1's `BottomPanel` container (T019) and US2's `Sidebar` component (T028) existing to attach
the persisted interactions to.

## Phase 6: Polish & Cross-Cutting Concerns

- [x] T039 [P] Implement narrow-viewport responsive behavior (sidebar collapses/overlays below a
      minimum width rather than breaking layout) per spec.md Edge Cases, in
      `frontend/src/shell/AppShell.tsx`
- [x] T040 [P] Write `backend/README.md` and `frontend/README.md` setup/run instructions matching
      quickstart.md
- [x] T041 Execute quickstart.md validation scenarios 1–6 on both Windows and Linux; record
      results and any platform-specific limitation per the constitution's Definition of Done
- [x] T042 [P] Add consistent `dev`/`build`/`test`/`lint` npm scripts to `backend/package.json`
      and `frontend/package.json`

## Dependencies & Execution Order

- **Phase 1 (Setup)** has no dependencies; T002–T006 run in parallel after T001.
- **Phase 2 (Foundational)** depends on Phase 1 and blocks every user story phase. T008/T009
  (platform adapters), T013, T014, T015 run in parallel after T007; T010 depends on T008/T009;
  T011 depends on T010; T012 depends on T011.
- **User Story 1 (Phase 3)** depends only on Phase 2. This is the MVP: a working, reliably
  starting shell with live connection status.
- **User Story 2 (Phase 4)** depends on Phase 2 and on US1's `AppShell` container (T019) to
  mount the Sidebar/Header into. Independent of US3.
- **User Story 3 (Phase 5)** depends on Phase 2, on US1's `BottomPanel` container (T019), and on
  US2's `Sidebar` component (T028) — it wires persistence onto interactive elements those stories
  create. This sequencing (not full parallelism across all three stories) is intentional: Phase 1
  is building one shared shell, not three independent features, so later stories legitimately
  extend earlier ones' components rather than duplicating them (Constitution IV).
- **Polish (Phase 6)** depends on all user story phases being complete.

## Parallel Execution Examples

- Within Phase 1: T002, T003, T004, T005, T006 together after T001.
- Within Phase 2: T008 and T009 together after T007; T013, T014, T015 together any time after
  T007 (they don't depend on the host/config work).
- Within Phase 3: T019 and T020 together once T015 (state stores) exists; T023 and T024 together
  once T016/T018 exist.
- Within Phase 4: T027 and T030 together once T013 exists.
- Within Phase 6: T039, T040, T042 together.

## Implementation Strategy

**MVP first**: complete Phase 1 → Phase 2 → Phase 3 (User Story 1) and stop there to validate
that the core promise — "this starts reliably and shows me it's alive" — holds, before investing
in the full design-system polish (US2) and persistence (US3). Phase 3 alone already satisfies
SC-001 and SC-005.

**Incremental delivery**: ship US1 → US2 → US3 in order; each checkpoint above is a working,
independently demonstrable increment, culminating in all of spec.md's success criteria (SC-001
through SC-006) being met by the end of Phase 5.
