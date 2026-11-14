# Phase 0 Research: Foundation & Design System

All items below were decided directly (no outstanding `NEEDS CLARIFICATION` markers in the plan's
Technical Context); this document records the decision, rationale, and rejected alternatives for
each so the trade-off is traceable later, per Constitution II.

## Backend runtime & language

- **Decision**: Node.js 20 LTS + TypeScript.
- **Rationale**: the product's hardest later requirements are native PTY sessions, cross-platform
  process inspection/termination, Git CLI integration, and Docker/SSH integration — Node.js has the
  most mature, actively maintained libraries for all of these (`node-pty`, `ps-list`/`systeminformation`,
  `simple-git`, `ssh2`, `dockerode`) of the stacks under consideration. A single language across
  frontend and backend also means the host-abstraction interfaces and REST/WebSocket DTOs are
  literally shared TypeScript types, not hand-kept-in-sync schemas across two languages.
- **Alternatives considered**:
  - **.NET (C#)**: excellent Windows process APIs and strong typing, but materially weaker
    cross-platform PTY story on Linux and a smaller ecosystem of maintained Git/Docker/SSH
    client libraries than Node's; would also split the stack into two languages.
  - **Go**: strong cross-platform process/networking primitives and single-binary distribution,
    but PTY and terminal-emulation libraries are less mature than `node-pty`, and the team would
    still need a separate TypeScript frontend, again splitting the stack.
  - Node.js was chosen as the best fit for *this* product's specific cross-platform PTY/process/
    Git/Docker/SSH surface, not out of familiarity (Constitution II requires this trade-off be
    stated explicitly).

## HTTP/WebSocket framework

- **Decision**: Fastify + `@fastify/websocket`.
- **Rationale**: low overhead, first-class TypeScript types, a plugin model that maps cleanly onto
  the module-per-feature structure this product will grow into (one Fastify plugin per later
  module: projects, executions, processes, …), and native WebSocket support without a second
  dependency for realtime.
- **Alternatives considered**: Express (larger ecosystem but weaker native TypeScript/WebSocket
  story, would need a separate `ws` integration); raw Node `http`+`ws` (more control, but reinvents
  routing/validation this product will need repeatedly across 15 modules).

## Persistence

- **Decision**: SQLite via Node's built-in `node:sqlite` (`DatabaseSync`), not `better-sqlite3`.
- **Rationale**: embedded, zero-ops, single-file database matching "local-first" (Constitution I);
  synchronous API avoids a class of async-ordering bugs for simple config reads/writes; this is
  also the database the full product brief calls out as its default. `better-sqlite3` was the
  original choice in plan.md, but installing it on this Windows development machine required a
  native addon rebuild via node-gyp, which in turn required Visual Studio Build Tools' C++
  workload — a heavyweight, semi-privileged system install this tool should not force on every
  user just to persist a config file. `node:sqlite` is stable enough for this use on Node ≥22.5 and
  needs no native build toolchain at all, so the backend's minimum Node version moved from "20 LTS"
  to "≥22.5" (updated in plan.md Technical Context) in exchange for removing that install
  dependency entirely.
- **Alternatives considered**: a flat JSON config file (simpler for Phase 1 alone, but the brief's
  later phases need relational querying — execution history, process↔port associations — that a
  flat file does not scale to; starting on SQLite now avoids a migration later); `better-sqlite3`
  (rejected per above — reconsider for a later phase only if `node:sqlite`'s feature set proves
  insufficient, e.g. for advanced extensions).

## Frontend framework & state

- **Decision**: React 18 + Vite; Zustand for shell/connection state.
- **Rationale**: React + TypeScript is the brief's explicitly preferred direction; Vite gives fast
  dev-server start, which matters for an app whose own success criterion is fast cold start. Zustand
  is intentionally the smallest state tool that fits Phase 1's actual state (a handful of shell
  preferences and a connection-status enum) — Constitution II's bias against premature structure
  argues against adopting Redux-scale tooling for state this small.
- **Alternatives considered**: Redux Toolkit (more ceremony than Phase 1's state needs; can be
  introduced later per-module if a module's state genuinely warrants it); React Context alone
  (works, but re-render characteristics are worse once multiple independent pieces of shell state
  update at different frequencies, e.g. connection heartbeat vs. sidebar toggle).

## Design system implementation

- **Decision**: Tailwind CSS utility layer + Radix UI primitives + `class-variance-authority` for
  typed variants.
- **Rationale**: Tailwind lets the design tokens (color, spacing, type scale) be defined once as
  theme config and consumed everywhere, directly satisfying Constitution VII's "no divergent
  components for the same purpose." Radix supplies accessible interaction behavior (focus trapping,
  keyboard nav) for dialogs/menus/tooltips that the product will need repeatedly, instead of
  reimplementing accessibility per module. `class-variance-authority` gives each component (Button,
  Input, Badge, …) a typed, finite set of variants instead of ad hoc string concatenation.
- **Alternatives considered**: a full component library (e.g., MUI, Ant Design) — rejected because
  their visual opinions are harder to make look like "a professional developer tool" per the brief's
  explicit anti-goals ("generic CRUD dashboard appearance"); a from-scratch CSS system — rejected as
  reinventing what Tailwind + Radix already solve well.

## Testing tooling

- **Decision**: Vitest for unit/integration (both packages); one Playwright smoke test for the
  cold-start scenario.
- **Rationale**: Vitest shares config/mental-model with the Vite frontend and runs equally well
  against the Node backend, avoiding two different unit-test runners. A single Playwright smoke
  test is enough to prove the harness works for Phase 1; a full E2E suite is premature before any
  real feature module exists to test end-to-end.
- **Alternatives considered**: Jest (mature, but Vitest's native Vite/ESM support removes
  transform-config overhead for this stack); skipping Playwright entirely for Phase 1 (rejected —
  SC-001/SC-005 are explicitly about real browser-observable behavior, which a unit test cannot
  verify).

## Host abstraction skeleton scope for Phase 1

- **Decision**: Define the full interface set now (`ProcessHost`, `FsHost`, `ShellDetector`,
  `PtyHost`, `PortHost`) with Windows + Linux adapters, but only wire `FsHost` (config file location)
  and `ShellDetector` (status-bar platform display) into real behavior this phase. `ProcessHost`,
  `PtyHost`, and `PortHost` adapters exist as typed stubs that throw `NotImplementedInPhase` until
  their owning phase (3, 3, 5 respectively) implements them.
- **Rationale**: Constitution III requires OS-specific behavior to sit behind common interfaces from
  the start; defining the interfaces now — even unused — prevents later phases from each inventing
  their own ad hoc platform-detection code before the abstraction exists.
- **Alternatives considered**: deferring the whole host-abstraction layer to Phase 3 — rejected
  because Phase 1 already needs *some* platform-aware behavior (config directory resolution, status
  bar platform label), and doing that ad hoc now would just have to be refactored into the
  abstraction layer later.
