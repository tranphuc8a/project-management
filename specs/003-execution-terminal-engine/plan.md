# Implementation Plan: Execution & Terminal Engine

**Branch**: `003-execution-terminal-engine` | **Date**: 2026-11-15 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/003-execution-terminal-engine/spec.md`

## Summary

Add a real process-execution engine (Actions → Executions, backed by `child_process`, with the
full state machine, safe tree termination, a concurrency queue, retry, and persisted history) and
a real interactive terminal (PTY sessions via `node-pty`, rendered with `xterm.js`, multiple tabs,
shared between the IDE-style bottom panel and a full Terminal Workspace screen). This is the
highest-risk phase so far — it is the first to actually execute commands and open real shell
sessions — so safety (Constitution V) and state-machine correctness (Constitution VI) are the
primary design drivers, not feature breadth.

## Technical Context

**Language/Version**: unchanged — TypeScript 5.x on Node.js ≥22.5 (backend), TypeScript 5.x +
React 18 (frontend).

**Primary Dependencies**: new dependencies, each verified on this Windows/Node 24 machine
*before* committing to it (research.md):
- Backend: `node-pty` (real PTY sessions, FR-016–FR-020; verified spawning a real PowerShell PTY);
  `cross-spawn` (Windows-only spawn path — Node 24 refuses to launch `.cmd`/`.bat` shims such as
  `npm` without a shell, verified ENOENT/EINVAL; `cross-spawn` resolves and escapes them safely,
  verified with an injection probe). Linux uses plain `child_process.spawn`.
- Frontend: `@xterm/xterm`, `@xterm/addon-fit` (pane-resize), `@xterm/addon-search` (regex search
  with highlighting) — one rendering engine for both execution output and interactive terminals.

**Storage**: `node:sqlite`, same database file. New tables: `actions`, `executions`,
`execution_output`; one additive column on `app_configuration`
(`max_concurrent_executions`). Terminal sessions are **not** persisted at all (see
data-model.md) — they are live, in-memory, ephemeral, consistent with spec.md's Terminal Session
entity having "its own lifecycle" independent of the persisted Action/Execution history.

**Testing**: Vitest (backend + frontend) for everything that can run as a real, short-lived
process without flakiness (e.g. a `node -e` or platform `echo`/`timeout` command as the test's
"real command" instead of mocking `child_process`, so termination/exit-code behavior is tested
against reality, not a stub). One added Playwright scenario drives a real action trigger and a
real terminal tab end-to-end.

**Target Platform**: unchanged — Windows 10+ and Linux desktops. Both `ProcessHost.terminate`
(tree-kill) and `PtyHost` get real Windows and Linux implementations in this phase (Phase 1 left
both as typed stubs).

**Performance Goals**: first output line visible within the same order of time the real command
itself takes to produce it (SC-001) — i.e. the engine must stream incrementally, not buffer until
exit. Scrollback stays responsive under continuous output via the ring-buffer cap (SC-007).

**Constraints**: every spawned command uses an argv array, never `shell: true` or a concatenated
shell string (Constitution V, FR-024). Cancellation only ever targets a PID this engine itself
recorded from its own `spawn` call — never an arbitrary or unmanaged PID (Constitution I).

**Scale/Scope**: single local developer; a handful of concurrent executions (configurable limit,
default small, e.g. 4) and a handful of terminal tabs — not a multi-tenant or high-concurrency
server workload.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Notes |
|---|---|---|
| I. Local-First & Non-Intrusive | PASS | `ProcessHost.terminate`/`PtyHost` only ever act on PIDs this engine itself spawned and tracks in its own in-memory map; nothing in this phase can target a PID it did not start. Destructive action triggers respect FR-021's confirmation flag. |
| II. Specification-Driven Development | PASS | node-pty's native-dependency risk was investigated *before* committing to it in this plan (research.md), not discovered mid-implementation the way better-sqlite3's issue was in Phase 1 — applying that lesson forward. |
| III. Cross-Platform Host Abstraction | PASS | `ProcessHost` and `PtyHost` (Phase 1 stubs) are implemented for real now, per-platform, in `host/windows/` and `host/linux/`; no OS-specific branching appears outside `host/`. |
| IV. Configurable Over Hardcoded | PASS | All 14 named action categories are the same configurable `{command, args, ...}` shape (FR-002) — no category gets special-cased engine logic. |
| V. Safety by Default (NON-NEGOTIABLE) | PASS (justified shell use) | The engine only ever accepts an argv array, never a shell string. The one unavoidable shell use — `cmd.exe` for `.cmd`/`.bat` targets on Windows, which Node 24 refuses to launch otherwise — is explicitly justified in research.md and confined to `cross-spawn`'s tested argument escaping (injection probe verified). Termination uses `taskkill /T /F` (Windows) or a process-group signal (Linux) via explicit argv. An action with its confirmation flag set is never triggered without it. |
| VI. Reliable Process & Execution Lifecycle | PASS | Full 8-state machine (FR-004); Action/Execution/Process-Handle/Terminal-Session kept distinct (FR-005, data-model.md); live process handles are never persisted, only terminal history is (FR-010); a backend restart reconciles any `starting`/`running` row to `failed` on startup (FR-012) rather than assuming continuity. |
| VII. UX Quality as Acceptance Criterion | PASS | Terminal tabs and the Execution Center reuse Phase 1's design-system primitives; every new screen defines loading/empty/error states for its own data. |

No violations. Complexity Tracking is not needed.

## Project Structure

### Documentation (this feature)

```text
specs/003-execution-terminal-engine/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── actions-executions-api.md
│   └── websocket-events.md
└── tasks.md
```

### Source Code (repository root)

```text
backend/
├── src/
│   ├── host/
│   │   ├── types.ts                  # ProcessHost/PtyHost get real method signatures now
│   │   ├── windows/index.ts          # + real ProcessHost (taskkill /T /F), real PtyHost (node-pty)
│   │   └── linux/index.ts           # + real ProcessHost (process groups, SIGTERM→SIGKILL), real PtyHost
│   ├── actions/                       # new
│   │   ├── repository.ts             # Action CRUD
│   │   └── routes.ts
│   └── executions/                    # new
│       ├── repository.ts             # Execution + execution_output persistence, ring-buffer trim
│       ├── engine.ts                 # queue, concurrency, start/cancel/timeout/retry, pre/post-actions
│       ├── reconcile.ts              # startup reconciliation (FR-012)
│       └── routes.ts                 # trigger/cancel/rerun/history REST endpoints
│   ├── terminals/                     # new — kept apart from executions/ (FR-005: a terminal
│   │   │                             #   session is a different concept from an execution)
│   │   ├── sessions.ts               # in-memory PTY session registry, independent of any one
│   │   │                             #   WS connection — reconnect grace period + output-tail
│   │   │                             #   replay (FR-025), never persisted to SQLite
│   │   └── ws-handlers.ts            # terminal.open/input/resize/close + disconnect handling
│   └── ws/
│       └── hub.ts                    # connection registry, broadcast, per-connection send,
│                                     #   typed client-message dispatch (extends gateway.ts)
└── tests/
    ├── unit/                        # engine state-machine, ring-buffer trim, reconcile-on-startup
    └── integration/                 # real short-lived process round-trips, cancel confirms process gone

frontend/
├── src/
│   ├── modules/
│   │   ├── executions/                # new — replaces the Executions placeholder
│   │   │   ├── ExecutionCenterScreen.tsx
│   │   │   └── ActionsPanel.tsx       # embedded in ProjectDetailScreen: configure/trigger actions
│   │   └── terminals/                  # new — replaces the Terminals placeholder
│   │       ├── TerminalWorkspace.tsx   # full-page view
│   │       └── TerminalTabs.tsx        # shared tab-strip component, also mounted in BottomPanel
│   ├── state/
│   │   └── terminalSessions.ts         # Zustand store owning PTY sessions' WS connection + buffers,
│   │                                   #   shared by BottomPanel and TerminalWorkspace so a session
│   │                                   #   started in one place keeps running when viewed in the other
│   └── api/                             # + actions.ts, executions.ts client functions
└── tests/
    ├── unit/                           # execution state rendering, ring-buffer-capped output list
    └── e2e/                             # + run-and-cancel-action.spec.ts
```

**Structure Decision**: extends the existing two-package layout; `actions/` and `executions/` are
separate backend modules (an Action is reusable configuration, an Execution is a specific run —
keeping them in separate directories mirrors that conceptual split, consistent with Phase 2's
`environments/` vs the entities it manages). The terminal tab-strip is one shared component/store
rather than two independent implementations, so a session is the same session whether viewed from
the bottom panel or the full-page workspace (spec.md FR-018's "independent tabs" is about tabs
from each other, not about the bottom panel vs. the full page being different sessions).

## Complexity Tracking

*No Constitution Check violations — table intentionally omitted.*

## Post-Design Constitution Re-Check

Re-evaluated after Phase 1 design (data-model.md, contracts/, quickstart.md): no new violations.
The duplicate-in-progress policy (research.md) was resolved as "reject with a clear conflict"
rather than silent queuing specifically because Constitution I/VI both favor visible, predictable
process behavior over implicit convenience. Gate: **PASS**.
