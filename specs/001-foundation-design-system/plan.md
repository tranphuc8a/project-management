# Implementation Plan: Foundation & Design System

**Branch**: `001-foundation-design-system` | **Date**: 2026-11-14 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/001-foundation-design-system/spec.md`

## Summary

Stand up the Developer Workspace Portal's application shell (sidebar, header, resizable bottom
panel, status bar), a single consistent design-token system, a Node.js/TypeScript backend with a
REST + WebSocket handshake, SQLite-backed persistent configuration, and a cross-platform host
abstraction skeleton (Windows + Linux adapters) — with no real feature module behind it yet. This
is the foundation every later phase (Projects, Execution Engine, Terminal, Processes, Ports, Git,
Workspaces, Workflows, Dashboard, …) builds on.

## Technical Context

**Language/Version**: TypeScript 5.x on Node.js ≥22.5 for the backend (revised during
implementation from the initially planned 20 LTS — see research.md "Persistence"); TypeScript 5.x
+ React 18 for the frontend. One language across the stack by design (Constitution II/III — a
single language keeps the host-abstraction contracts and DTOs shared without a translation layer).

**Primary Dependencies**:
- Backend: Fastify (HTTP/REST), `@fastify/websocket` (WebSocket transport), `node:sqlite`
  (built-in, synchronous, embedded SQLite — no separate DB process and no native-addon build
  toolchain required, revised from `better-sqlite3` during implementation; see research.md), `pino`
  (structured logging).
- Frontend: React 18, Vite (dev server + build), Zustand (small, local UI state — no Redux-scale
  tooling needed for shell preferences and connection state), Tailwind CSS (utility layer for the
  design tokens), Radix UI primitives (accessible unstyled behavior for dialogs/menus/tooltips that
  Tailwind then themes), `class-variance-authority` (typed component variants, avoids ad hoc
  className branching per Constitution VII's "no divergent components for the same purpose").
- Reserved, not yet wired: `node-pty` and `xterm.js` (Terminal phase), `simple-git` (Repository
  phase), `ssh2` (remote terminal phase). Listed now only so Phase 1's dependency versions and
  design tokens (terminal theme tokens) are compatible when those phases land — no code in this
  phase depends on them.

**Storage**: SQLite file at a per-OS user-config directory (`%APPDATA%/dev-workspace-portal/app.db`
on Windows, `~/.config/dev-workspace-portal/app.db` on Linux), accessed only through the backend.
Phase 1 persists exactly one table: application shell configuration.

**Testing**: Vitest for unit and integration tests on both backend and frontend (one runner across
the TS stack, per Constitution II's bias against duplicated tooling). Playwright is reserved for
later E2E phases; Phase 1 includes one Playwright smoke test (cold start → shell renders) to prove
the harness works end-to-end, not a full E2E suite.

**Target Platform**: Windows 10+ and Linux (x64) desktops, delivered as a local web app (browser
pointed at a `localhost`-bound backend). The host abstraction layer is written so a macOS adapter or
a future desktop-shell wrapper (e.g., Tauri) can be added later without touching call sites
(Constitution III).

**Project Type**: Web application (separate `backend/` and `frontend/` packages), run locally.

**Performance Goals**: Cold-start shell render < 5s (SC-001); WebSocket disconnect/reconnect
reflected in the UI within 5s of the backend becoming available again (SC-005).

**Constraints**: Backend binds to `127.0.0.1` only and never requires administrator/root privileges
(Constitution I, V). Fully functional with no outbound network access — this phase has no external
integrations.

**Scale/Scope**: Single local developer, single backend instance, 11 sidebar placeholder
destinations, one persisted configuration entity. Not multi-user, not remote.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Notes |
|---|---|---|
| I. Local-First & Non-Intrusive | PASS | Backend binds to `127.0.0.1`; no process management exists yet in this phase, so nothing to terminate silently. |
| II. Specification-Driven Development | PASS | This plan follows constitution → specify → plan; tech choices and trade-offs are documented here rather than assumed. |
| III. Cross-Platform Host Abstraction | PASS | `backend/src/host/` defines the common interfaces now (process exec/inspect/terminate, PTY, port inspection, filesystem, shell detection, external app launch) with Windows + Linux adapters, even though Phase 1 only exercises filesystem (for config storage) and shell detection (to report platform in the status bar). |
| IV. Configurable Over Hardcoded | PASS | The 11 sidebar destinations are driven by a single module manifest array, not 11 hardcoded routes/components; adding a 12th destination later is a manifest entry, not a new file per layer. |
| V. Safety by Default (NON-NEGOTIABLE) | PASS (not yet exercised) | No command execution or filesystem access outside the app's own config directory happens in this phase, so argv-vs-shell and path-traversal rules have nothing to violate yet; the host abstraction stubs are written to the same interface the later, exercised phases must satisfy. |
| VI. Reliable Process & Execution Lifecycle | N/A this phase | No execution engine exists yet (that is Phase 3 / its own later spec); explicitly out of scope per spec.md Assumptions. |
| VII. UX Quality as Acceptance Criterion | PASS | Design tokens and component variants are established before any screen; every shell element's loading/empty/connecting/error state is in FR-004/FR-008/FR-010. |

No violations. Complexity Tracking table is not needed.

## Project Structure

### Documentation (this feature)

```text
specs/001-foundation-design-system/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/           # Phase 1 output
│   ├── rest-api.md
│   └── websocket-events.md
└── tasks.md             # Phase 2 output (/speckit-tasks — not created here)
```

### Source Code (repository root)

```text
backend/
├── src/
│   ├── config/            # ApplicationConfiguration model + SQLite repository
│   ├── host/               # Cross-platform host abstraction (Constitution III)
│   │   ├── types.ts        # Common interfaces: ProcessHost, FsHost, ShellDetector, PortHost (stub), PtyHost (stub)
│   │   ├── windows/        # Windows adapters
│   │   └── linux/          # Linux adapters
│   ├── api/                # REST routes (config get/put)
│   ├── ws/                 # WebSocket gateway (connection/heartbeat events)
│   └── server.ts           # Fastify bootstrap, binds 127.0.0.1
└── tests/
    ├── unit/
    └── integration/

frontend/
├── src/
│   ├── design-system/      # tokens.css, primitives (Button, Input, Dialog, Table, Badge), theming
│   ├── shell/               # Sidebar, Header, BottomPanel, StatusBar, AppShell layout
│   ├── modules/              # Module manifest + one generic "PlaceholderScreen" renderer
│   ├── state/                 # Zustand stores: shellPreferences, connectionState
│   ├── api/                    # REST client + WebSocket client with reconnect logic
│   └── main.tsx
└── tests/
    ├── unit/
    └── e2e/                     # single Playwright cold-start smoke test
```

**Structure Decision**: Option 2 (web application) — separate `backend/` and `frontend/` packages
at the repo root, no third "shared" package. Phase 1's only cross-boundary contract is the small
REST/WebSocket surface documented in `contracts/`; introducing a shared package now for two small
DTOs would be premature structure (Constitution II bias toward the simplest fitting option) and can
be added later if the contract surface grows enough to justify it.

## Complexity Tracking

*No Constitution Check violations — table intentionally omitted.*

## Post-Design Constitution Re-Check

Re-evaluated after Phase 1 design (data-model.md, contracts/, quickstart.md): no new violations
introduced. The REST/WebSocket contracts stay loopback-only and unauthenticated only because the
scope is a single local user (Constitution V's authZ requirement is explicitly scoped to *network*
exposure, which does not exist in this phase); the data model remains a plain singleton with no
execution/process state, so Principle VI stays N/A as planned. Gate: **PASS**.
