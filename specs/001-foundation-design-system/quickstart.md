# Phase 1 Quickstart & Validation Guide

## Prerequisites

- Node.js 20 LTS, npm.
- Windows or Linux (this phase is verified on both; see plan.md Target Platform).

## Setup

```bash
cd backend && npm install
cd ../frontend && npm install
```

## Run

```bash
# terminal 1
cd backend && npm run dev    # starts Fastify on 127.0.0.1:<port>, creates SQLite db on first run

# terminal 2
cd frontend && npm run dev   # starts Vite dev server, proxies /api and /ws to the backend
```

Open the Vite dev server URL in a browser.

## Validation scenarios

Each maps directly to a Success Criterion in `spec.md`; see `contracts/` for the exact
request/response and event shapes exercised.

1. **Cold start (SC-001, US1 Scenario 1)**: delete the SQLite db file (or use a fresh profile
   directory), start backend then frontend, confirm the shell (sidebar, header, bottom panel,
   status bar) is fully rendered within 5 seconds and `GET /api/config` returns the default row.
2. **Restart persistence (SC-003, US3)**: in the running app, collapse the sidebar and resize the
   bottom panel (each triggers `PUT /api/config` per `contracts/rest-api.md`), fully stop both
   processes, restart both, confirm `GET /api/config` and the rendered shell reflect the same
   values. Repeat for 5 consecutive restart cycles per SC-003's acceptance threshold.
3. **Placeholder navigation (SC-002, US2 Scenario 1)**: click each of the 11 sidebar destinations;
   confirm each renders the shared "not yet implemented" placeholder component (same design tokens,
   no broken route, no blank screen).
4. **Connection loss/restore (SC-005, US1 Scenario 3 / Edge Cases)**: with the frontend open, stop
   the backend process; confirm the status bar shows a reconnecting/disconnected state within a few
   seconds per `contracts/websocket-events.md`'s liveness timing. Restart the backend; confirm the
   status bar returns to "connected" within 5 seconds with no manual page reload.
5. **Corrupted config recovery (Edge Cases)**: stop the backend, truncate/corrupt the SQLite file,
   restart the backend; confirm it starts successfully (does not crash) and serves default
   configuration per `data-model.md`'s recovery behavior.
6. **Visual consistency (SC-006, US2 Scenario 2)**: tab/hover/click through every interactive shell
   element; confirm hover/focus/active/disabled states are visually consistent with the design
   token set (manual review against `frontend/src/design-system/`).

## Automated coverage

- Backend unit tests (Vitest): `app_configuration` repository default-row creation, validation
  (`bottomPanelSize` rejection on negative input), corrupted-file fallback.
- Backend integration tests (Vitest): `GET`/`PUT /api/config` against a real temp SQLite file;
  WebSocket `server.hello` delivered on connect.
- Frontend unit tests (Vitest): connection-state store transitions (`connecting → connected →
  reconnecting → connected`), module manifest renders all 11 placeholders.
- One Playwright smoke test: scenario 1 (cold start) end-to-end in a real browser, since SC-001 is
  a real-browser-observable timing claim a unit test cannot verify.

Full test-to-requirement mapping is produced in `tasks.md` by `/speckit-tasks`, not duplicated here.

## Validation Results (2026-11-15)

- **Windows 10**: fully verified. All 19 automated tests pass (7 backend, 12 frontend, including
  the Playwright cold-start smoke test). Scenarios 1–4 were additionally driven manually in a real
  browser: cold start rendered the full shell with a "Connected" status and correct `windows`
  platform label; all 11 sidebar destinations navigated to their labeled placeholders; a sidebar
  collapse/expand change round-tripped through `PUT`/`GET /api/config` and survived a full page
  reload in both directions; killing the backend process flipped the status bar to
  "Reconnecting…", and restarting it returned the status bar to "Connected" automatically with no
  manual reload (SC-005, FR-010). Scenario 5 (corrupted-file recovery) is covered by
  `backend/tests/unit/config-repository.test.ts`, not re-driven manually. Scenario 6 (visual
  consistency) was spot-checked via the rendered shell's accessibility tree and component source
  review, not a dedicated manual pass over every hover/focus/active state.
- **Linux**: **not verified in this session** — no Linux environment was available. The backend's
  `node:sqlite`, Fastify, and the `linux` host adapter (`backend/src/host/linux/index.ts`) are
  written against the same cross-platform APIs exercised and proven on Windows, and `better-sqlite3`
  was deliberately avoided specifically to remove a platform-specific native-build risk (see
  research.md), but this is a documented limitation, not a tested guarantee, per the constitution's
  Definition of Done ("cross-platform behavior is either verified or its limitations are explicitly
  documented").
- **macOS**: out of scope for this phase per spec.md Assumptions.
